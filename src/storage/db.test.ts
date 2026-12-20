import initSqlJs, { type SqlJsStatic } from "sql.js"
import { beforeAll, describe, expect, test } from "vitest"
import { blankClient } from "../clients/client"
import {
  allPayments,
  deleteClient,
  deleteInvoice,
  deletePayment,
  getInvoice,
  invoicePayments,
  listClients,
  listInvoices,
  openInvoiceDb,
  putClient,
  putInvoice,
  putPayment,
} from "./db"
import { blankInvoice, blankPayment, nextNumber, type Invoice } from "../invoices/invoice"

let SQL: SqlJsStatic
beforeAll(async () => {
  SQL = await initSqlJs()
})

const sample = (): Invoice =>
  blankInvoice({
    number: "INV-0007",
    issueDate: null,
    toName: "Globex",
    notes: "Net 30",
    taxRate: 0.1,
    discount: null,
    items: [
      { id: "a", description: "Design", quantity: 3, rate: 120 },
      { id: "b", description: "Hosting", quantity: null, rate: 9.5 },
    ],
  })

describe("invoice database", () => {
  test("saves an invoice and reads it back the same", () => {
    const db = openInvoiceDb(SQL)
    const invoice = sample()
    putInvoice(db, invoice)
    expect(getInvoice(db, invoice.id)).toEqual(invoice)
  })

  test("survives being written to a file and opened again", () => {
    const db = openInvoiceDb(SQL)
    const invoice = sample()
    putInvoice(db, invoice)
    const reopened = openInvoiceDb(SQL, db.export())
    expect(getInvoice(reopened, invoice.id)).toEqual(invoice)
  })

  test("keeps an invoice's status", () => {
    const db = openInvoiceDb(SQL)
    const invoice = blankInvoice({ number: "INV-0009", status: "paid" })
    putInvoice(db, invoice)
    expect(getInvoice(db, invoice.id)?.status).toBe("paid")
  })

  test("updating replaces the line items and keeps the list order", () => {
    const db = openInvoiceDb(SQL)
    const first = sample()
    const second = blankInvoice({ number: "INV-0008" })
    putInvoice(db, first)
    putInvoice(db, second)
    putInvoice(db, { ...first, toName: "Initech", items: [first.items[1]] })

    expect(listInvoices(db)).toEqual([
      { id: second.id, number: "INV-0008", toName: "" },
      { id: first.id, number: "INV-0007", toName: "Initech" },
    ])
    expect(getInvoice(db, first.id)?.items).toEqual([first.items[1]])
  })

  test("deleting removes the invoice and its line items", () => {
    const db = openInvoiceDb(SQL)
    const invoice = sample()
    putInvoice(db, invoice)
    deleteInvoice(db, invoice.id)
    expect(listInvoices(db)).toEqual([])
    expect(db.exec("SELECT count(*) FROM line_items")[0].values[0][0]).toBe(0)
  })

  test("records, lists and removes payments per invoice", () => {
    const db = openInvoiceDb(SQL)
    const first = sample()
    const second: Invoice = {
      ...sample(),
      id: crypto.randomUUID(),
      items: [{ id: crypto.randomUUID(), description: "Other", quantity: 1, rate: 10 }],
    }
    putInvoice(db, first)
    putInvoice(db, second)
    putPayment(db, first.id, blankPayment({ amount: 100, note: "Deposit" }))
    putPayment(db, first.id, blankPayment({ amount: 260, paidOn: "2026-12-01" }))
    putPayment(db, second.id, blankPayment({ amount: 50 }))

    const payments = invoicePayments(db, first.id)
    // Ordered by paid_on, then insertion: the older-dated payment comes first.
    expect(payments.map(({ amount, note }) => ({ amount, note }))).toEqual([
      { amount: 260, note: "" },
      { amount: 100, note: "Deposit" },
    ])
    expect(invoicePayments(db, second.id)).toHaveLength(1)

    const all = allPayments(db)
    expect(all.get(first.id)).toHaveLength(2)
    expect(all.get(second.id)).toHaveLength(1)

    deletePayment(db, payments[0].id)
    expect(invoicePayments(db, first.id)).toHaveLength(1)
  })

  test("deleting an invoice also deletes its payments", () => {
    const db = openInvoiceDb(SQL)
    const invoice = sample()
    putInvoice(db, invoice)
    putPayment(db, invoice.id, blankPayment({ amount: 10 }))
    deleteInvoice(db, invoice.id)
    expect(allPayments(db).size).toBe(0)
  })

  test("an older file upgrades with an empty payments table", () => {
    const old = new SQL.Database()
    old.exec(version1)
    oldInvoice(old, "a", "Globex", "")
    const db = openInvoiceDb(SQL, old.export())
    expect(allPayments(db).size).toBe(0)
    putPayment(db, "a", blankPayment({ amount: 25 }))
    expect(invoicePayments(db, "a")).toHaveLength(1)
  })

  test("refuses files that aren't invoice databases", () => {
    expect(() => openInvoiceDb(SQL, new TextEncoder().encode("not a database at all"))).toThrow(
      "isn't a SQLite database",
    )

    const other = new SQL.Database()
    other.exec("CREATE TABLE songs (title TEXT)")
    expect(() => openInvoiceDb(SQL, other.export())).toThrow("belongs to another app")

    const newer = new SQL.Database()
    newer.exec("PRAGMA user_version = 99")
    expect(() => openInvoiceDb(SQL, newer.export())).toThrow("newer version")
  })
})

const version1 = `
  CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT NOT NULL, issue_date TEXT, due_date TEXT,
    currency TEXT NOT NULL, from_name TEXT NOT NULL, from_email TEXT NOT NULL,
    from_address TEXT NOT NULL, to_name TEXT NOT NULL, to_email TEXT NOT NULL,
    to_address TEXT NOT NULL, tax_rate REAL, discount REAL, notes TEXT NOT NULL,
    updated_at TEXT NOT NULL);
  CREATE TABLE line_items (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, position INTEGER NOT NULL,
    description TEXT NOT NULL, quantity REAL, rate REAL);
  PRAGMA user_version = 1;
`

function oldInvoice(
  db: InstanceType<SqlJsStatic["Database"]>,
  id: string,
  name: string,
  email: string,
) {
  db.run(
    "INSERT INTO invoices VALUES (?, ?, NULL, NULL, 'USD', '', '', '', ?, ?, '', 0, 0, '', '')",
    [id, id, name, email],
  )
}

describe("clients", () => {
  test("upgrading an older file turns each client name into a client", () => {
    const old = new SQL.Database()
    old.exec(version1)
    oldInvoice(old, "a", "Globex", "old@globex.test")
    oldInvoice(old, "b", "Initech", "")
    oldInvoice(old, "c", " globex ", "new@globex.test")
    oldInvoice(old, "d", "", "")

    const db = openInvoiceDb(SQL, old.export())
    const clients = listClients(db)
    expect(clients.map(({ name, email, invoiceCount }) => ({ name, email, invoiceCount }))).toEqual(
      [
        { name: "Globex", email: "new@globex.test", invoiceCount: 2 },
        { name: "Initech", email: "", invoiceCount: 1 },
      ],
    )
    expect(getInvoice(db, "c")?.clientId).toBe(clients[0].id)
    expect(getInvoice(db, "c")?.toName).toBe(" globex ")
    expect(getInvoice(db, "d")?.clientId).toBeNull()
    expect(getInvoice(db, "a")?.status).toBe("draft")
  })

  test("deleting a client keeps its invoices and their billing details", () => {
    const db = openInvoiceDb(SQL)
    const client = blankClient({ name: "Globex", email: "ap@globex.test" })
    putClient(db, client)
    const invoice = blankInvoice({ clientId: client.id, toName: "Globex" })
    putInvoice(db, invoice)
    expect(listClients(db)[0].invoiceCount).toBe(1)

    putClient(db, { ...client, name: "Globex Corp" })
    expect(getInvoice(db, invoice.id)?.toName).toBe("Globex")

    deleteClient(db, client.id)
    expect(listClients(db)).toEqual([])
    expect(getInvoice(db, invoice.id)).toMatchObject({ clientId: null, toName: "Globex" })
  })

  test("an invoice billed by name counts for the saved client with that name", () => {
    const db = openInvoiceDb(SQL)
    const client = blankClient({ name: "Sahil" })
    putClient(db, client)
    // Typed into "Client name" (as the assistant does), not picked from "Saved client".
    const typed = blankInvoice({ toName: " sahil " })
    putInvoice(db, typed)
    expect(getInvoice(db, typed.id)?.clientId).toBe(client.id)
    expect(listClients(db)[0].invoiceCount).toBe(1)
  })

  test("a client added after its invoices, and a file opened again, link up too", () => {
    const db = openInvoiceDb(SQL)
    const invoice = blankInvoice({ toName: "Acme" })
    putInvoice(db, invoice)
    expect(getInvoice(db, invoice.id)?.clientId).toBeNull()
    const client = blankClient({ name: "Acme" })
    putClient(db, client)
    expect(getInvoice(db, invoice.id)?.clientId).toBe(client.id)

    // A file saved before this fix, with the link missing.
    db.run("UPDATE invoices SET client_id = NULL")
    const reopened = openInvoiceDb(SQL, db.export())
    expect(listClients(reopened)[0].invoiceCount).toBe(1)
  })

  test("two saved clients with the same name leave a typed invoice unlinked", () => {
    const db = openInvoiceDb(SQL)
    putClient(db, blankClient({ name: "Acme" }))
    putClient(db, blankClient({ name: "ACME" }))
    const invoice = blankInvoice({ toName: "acme" })
    putInvoice(db, invoice)
    expect(getInvoice(db, invoice.id)?.clientId).toBeNull()
  })
})

describe("nextNumber", () => {
  test("counts up from the highest number and keeps its prefix and width", () => {
    expect(nextNumber([])).toBe("INV-0001")
    expect(nextNumber(["INV-0009", "INV-0002"])).toBe("INV-0010")
    expect(nextNumber(["2026/041"])).toBe("2026/042")
    expect(nextNumber(["Draft", "INV-0003"])).toBe("INV-0004")
  })
})
