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
  listRecurring,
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
    expect(db.exec("SELECT count(*) FROM invoice_items")[0].values[0][0]).toBe(0)
  })

  test("records, lists and removes payments per invoice", () => {
    const db = openInvoiceDb(SQL)
    const first = sample()
    const second: Invoice = {
      ...sample(),
      id: crypto.randomUUID(),
      number: "INV-0008",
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

type Db = ReturnType<typeof openInvoiceDb>

function all(db: Db, sql: string) {
  const [result] = db.exec(sql)
  return (result?.values ?? []).map((values) =>
    Object.fromEntries(values.map((value, index) => [result.columns[index], value])),
  )
}

const item = (quantity: number | null, rate: number | null) => ({
  id: crypto.randomUUID(),
  description: "Work",
  quantity,
  rate,
})

describe("billing schema", () => {
  // A file as the version before the billing schema wrote it.
  function version5() {
    const old = new SQL.Database()
    old.exec(version1)
    old.exec(`
      CREATE TABLE clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
        address TEXT NOT NULL, created_at TEXT NOT NULL);
      ALTER TABLE invoices ADD COLUMN client_id TEXT REFERENCES clients (id);
      ALTER TABLE invoices ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';
      CREATE TABLE payments (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices (id),
        paid_on TEXT NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL, note TEXT NOT NULL);
      CREATE TABLE recurring (id TEXT PRIMARY KEY, template TEXT NOT NULL, interval TEXT NOT NULL,
        interval_count INTEGER NOT NULL DEFAULT 1, next_date TEXT, last_generated TEXT,
        created_at TEXT NOT NULL);
      CREATE INDEX line_items_by_invoice ON line_items (invoice_id, position);
      CREATE INDEX invoices_by_client ON invoices (client_id);
      CREATE INDEX payments_by_invoice ON payments (invoice_id, paid_on);
      INSERT INTO clients VALUES ('c', 'Globex', 'ap@globex.test', '1 Main St', '2026-01-01');
      INSERT INTO invoices VALUES ('one', 'INV-0001', '2026-01-02', '2999-01-01', 'USD', 'Me',
        'me@me.test', 'Home', 'Globex Ltd', 'old@globex.test', 'Old St', 0.0825, 10.5, 'Thanks',
        '2026-01-03T00:00:00Z', 'c', 'sent');
      INSERT INTO invoices VALUES ('two', 'INV-0002', NULL, NULL, 'JPY', 'Me', '', '', '', '', '',
        NULL, NULL, '', '2026-01-04T00:00:00Z', NULL, 'paid');
      INSERT INTO line_items VALUES ('b', 'one', 1, 'Hosting', NULL, 9.12345);
      INSERT INTO line_items VALUES ('a', 'one', 0, 'Design', 1.5, 100.1);
      INSERT INTO line_items VALUES ('d', 'two', 0, 'Flight', 1, 5000);
      INSERT INTO payments VALUES ('p', 'one', '2026-01-05', 50.25, 'cash', 'Deposit');
      INSERT INTO recurring VALUES ('r', '{"number":"INV-0001"}', 'weekly', 2, '2027-01-01', NULL, '');
      PRAGMA user_version = 5;
    `)
    return old
  }

  test("a version 5 file keeps all of its data", () => {
    const db = openInvoiceDb(SQL, version5().export())
    expect(getInvoice(db, "one")).toEqual({
      id: "one",
      clientId: "c",
      number: "INV-0001",
      issueDate: "2026-01-02",
      dueDate: "2999-01-01",
      currency: "USD",
      status: "sent",
      fromName: "Me",
      fromEmail: "me@me.test",
      fromAddress: "Home",
      toName: "Globex Ltd",
      toEmail: "old@globex.test",
      toAddress: "Old St",
      items: [
        { id: "a", description: "Design", quantity: 1.5, rate: 100.1 },
        { id: "b", description: "Hosting", quantity: null, rate: 9.12345 },
      ],
      taxRate: 0.0825,
      discount: 10.5,
      notes: "Thanks",
    })
    expect(getInvoice(db, "two")).toMatchObject({ status: "paid", taxRate: null, discount: null })
    expect(listInvoices(db).map(({ id }) => id)).toEqual(["two", "one"])
    expect(listClients(db)).toEqual([
      { id: "c", name: "Globex", email: "ap@globex.test", address: "1 Main St", invoiceCount: 1 },
    ])
    expect(invoicePayments(db, "one")).toEqual([
      { id: "p", paidOn: "2026-01-05", amount: 50.25, method: "cash", note: "Deposit" },
    ])
    expect(listRecurring(db)).toMatchObject([{ id: "r", interval: "weekly", intervalCount: 2 }])

    // 150.15 - 10.50 = 139.65, plus 8.25% (11.52) = 151.17, less 50.25 paid.
    expect(
      all(
        db,
        `SELECT subtotal, discount_total, tax_total, grand_total, amount_paid, balance_due, status
         FROM invoices ORDER BY rowid`,
      ),
    ).toEqual([
      {
        subtotal: 15015,
        discount_total: 1050,
        tax_total: 1152,
        grand_total: 15117,
        amount_paid: 5025,
        balance_due: 10092,
        status: "partially_paid",
      },
      {
        subtotal: 5000,
        discount_total: 0,
        tax_total: 0,
        grand_total: 5000,
        amount_paid: 0,
        balance_due: 0,
        status: "paid",
      },
    ])
    expect(all(db, "SELECT name FROM sqlite_master WHERE name LIKE 'old%'")).toEqual([])
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([])
    expect(all(db, "PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }])

    const again = openInvoiceDb(SQL, db.export())
    expect(getInvoice(again, "one")).toEqual(getInvoice(db, "one"))
  })

  test("an older file with a repeated invoice number opens, and can still be edited", () => {
    const old = version5()
    old.exec("UPDATE invoices SET number = 'INV-0001'")
    const db = openInvoiceDb(SQL, old.export())
    const two = getInvoice(db, "two")!
    putInvoice(db, { ...two, notes: "Edited" })
    expect(getInvoice(db, "two")).toMatchObject({ number: "INV-0001", notes: "Edited" })
  })

  test("refuses a new or renamed invoice with a number that's taken", () => {
    const db = openInvoiceDb(SQL)
    const first = blankInvoice({ number: "INV-0001" })
    const second = blankInvoice({ number: "INV-0002" })
    putInvoice(db, first)
    putInvoice(db, second)
    expect(() => putInvoice(db, blankInvoice({ number: "INV-0001 " }))).toThrow("already used")
    expect(() => putInvoice(db, { ...second, number: "INV-0001" })).toThrow("already used")
    expect(getInvoice(db, second.id)).toEqual(second)
    expect(listInvoices(db)).toHaveLength(2)
  })

  test("the status follows payments, the due date and marking it paid", () => {
    const db = openInvoiceDb(SQL)
    const invoice = blankInvoice({ status: "sent", dueDate: "2999-01-01", items: [item(1, 100)] })
    const row = () => all(db, "SELECT status, amount_paid, balance_due FROM invoices")[0]
    putInvoice(db, { ...invoice, status: "draft" })
    expect(row()).toEqual({ status: "draft", amount_paid: 0, balance_due: 10000 })
    putInvoice(db, invoice)
    expect(row()).toEqual({ status: "sent", amount_paid: 0, balance_due: 10000 })

    const deposit = blankPayment({ amount: 40 })
    const rest = blankPayment({ amount: 60 })
    putPayment(db, invoice.id, deposit)
    expect(row()).toEqual({ status: "partially_paid", amount_paid: 4000, balance_due: 6000 })
    putPayment(db, invoice.id, rest)
    expect(row()).toEqual({ status: "paid", amount_paid: 10000, balance_due: 0 })
    // Paid by its payments isn't the same as marked paid: removing one reopens the invoice.
    expect(getInvoice(db, invoice.id)?.status).toBe("sent")
    deletePayment(db, rest.id)
    expect(row()).toEqual({ status: "partially_paid", amount_paid: 4000, balance_due: 6000 })

    putInvoice(db, { ...invoice, dueDate: "2020-01-01" })
    expect(row().status).toBe("overdue")
    putInvoice(db, { ...invoice, status: "paid" })
    expect(row()).toEqual({ status: "paid", amount_paid: 4000, balance_due: 0 })
  })

  test("an invoice whose due date passed since the last save is overdue on opening", () => {
    const db = openInvoiceDb(SQL)
    putInvoice(db, blankInvoice({ status: "sent", items: [item(1, 100)] }))
    db.run("UPDATE invoices SET due_date = '2020-01-01'")
    expect(all(db, "SELECT status FROM invoices")).toEqual([{ status: "sent" }])
    const reopened = openInvoiceDb(SQL, db.export())
    expect(all(reopened, "SELECT status FROM invoices")).toEqual([{ status: "overdue" }])
  })

  test("the lines' tax adds up to the invoice's tax", () => {
    const db = openInvoiceDb(SQL)
    putInvoice(
      db,
      blankInvoice({ taxRate: 0.1, items: [item(1, 0.35), item(1, 0.35), item(1, 0.35)] }),
    )
    const [sums] = all(
      db,
      "SELECT sum(tax_amount) AS tax, sum(line_total) AS total FROM invoice_items",
    )
    const [invoice] = all(db, "SELECT tax_total AS tax, grand_total AS total FROM invoices")
    expect(sums).toEqual(invoice)
  })

  test("changing the currency keeps the payment amounts people entered", () => {
    const db = openInvoiceDb(SQL)
    const invoice = blankInvoice({ status: "sent", items: [item(1, 1000)] })
    putInvoice(db, invoice)
    putPayment(db, invoice.id, blankPayment({ amount: 400 }))
    putInvoice(db, { ...invoice, currency: "JPY" })
    expect(invoicePayments(db, invoice.id)[0].amount).toBe(400)
    expect(all(db, "SELECT amount, currency FROM payments")).toEqual([
      { amount: 400, currency: "JPY" },
    ])
  })

  test("records what happened to an invoice, and forgets it with the invoice", () => {
    const db = openInvoiceDb(SQL)
    const invoice = blankInvoice({ items: [item(1, 100)] })
    const payment = blankPayment({ amount: 10 })
    putInvoice(db, invoice)
    putInvoice(db, { ...invoice, notes: "Hi" })
    putInvoice(db, { ...invoice, status: "sent" })
    putPayment(db, invoice.id, payment)
    deletePayment(db, payment.id)
    const events = all(db, "SELECT event_type, metadata FROM invoice_events ORDER BY rowid")
    expect(events.map(({ event_type }) => event_type)).toEqual([
      "created",
      "updated",
      "status_changed",
      "payment_added",
      "payment_removed",
    ])
    expect(JSON.parse(String(events[2].metadata))).toEqual({ from: "draft", to: "sent" })
    expect(all(db, "SELECT sent_at FROM invoices")[0].sent_at).toBeTruthy()
    deleteInvoice(db, invoice.id)
    expect(all(db, "SELECT * FROM invoice_events")).toEqual([])
  })

  test("the organization follows the newest invoice", () => {
    const db = openInvoiceDb(SQL)
    putInvoice(db, blankInvoice({ number: "ACME-0041", fromName: "Acme", currency: "EUR" }))
    expect(
      all(
        db,
        "SELECT name, default_currency, invoice_prefix, next_invoice_no FROM organizations",
      ),
    ).toEqual([
      { name: "Acme", default_currency: "EUR", invoice_prefix: "ACME-", next_invoice_no: 42 },
    ])
  })
})
