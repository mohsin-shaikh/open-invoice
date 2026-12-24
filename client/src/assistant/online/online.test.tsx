import { screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test, vi } from "vitest"
import { today } from "../../core/read"
import { getDocument, issueDocument, listDocuments, saveDraft } from "../../db/repos/documents"
import { saveItem } from "../../db/repos/items"
import { listParties, saveParty } from "../../db/repos/parties"
import { newPurchaseOrder } from "../../db/repos/purchases"
import { newQuote } from "../../db/repos/quotes"
import { issueReceipt, newReceipt } from "../../db/repos/sales"
import { saveSequence, listSequences, setModule } from "../../db/repos/settings"
import { changeBooks, readBooks, renderBooks, savedClients, savedInvoices, seedBooks } from "../../test/books"
import { answer, ask, leave, call } from "../../test/online"

afterEach(leave)

const initech = { clients: [{ name: "Initech", email: "ap@initech.com" }] }
const line = () => ({ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100" })

const documents = (type: "invoice" | "quote" | "credit_note" | "sales_receipt" | "purchase_order") =>
  readBooks((db) => listDocuments(db, { type }).map(({ id }) => getDocument(db, id)!))

const only = async (type: Parameters<typeof documents>[0]) => {
  const found = await documents(type)
  expect(found).toHaveLength(1)
  return found[0]
}

type Kind = "quote" | "sales_receipt" | "purchase_order"

/** Books with quotes and stock on, and a document of one kind, issued or not. */
async function seedOther(kind: Kind, { issued = true } = {}) {
  await seedBooks(initech)
  return changeBooks((db) => {
    setModule(db, "quotes", true)
    setModule(db, "stock", true)
    const client = listParties(db, { role: "client" })[0].id
    const supplier = saveParty(db, { name: "Paper Co", is_supplier: true })
    const blank =
      kind === "quote"
        ? newQuote(db, { party_id: client, today: today() })
        : kind === "sales_receipt"
          ? newReceipt(db, { party_id: client, today: today() })
          : newPurchaseOrder(db, { party_id: supplier, today: today() })
    const id = saveDraft(db, { ...blank, id: crypto.randomUUID(), lines: [line()] }) as unknown as string
    if (issued) {
      if (kind === "sales_receipt") issueReceipt(db, id, { method: null, reference: "" })
      else issueDocument(db, id)
    }
    return { id, number: getDocument(db, id)!.number! }
  })
}

const done = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
  return result
}

/** Runs a command that the app asks about, and allows it. */
const allowed = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const pending = ask(command, ...calls)
  await answer("Allow")
  const result = await pending
  expect(result.status, result.message).toBe("done")
  return result
}

const at = (path: RegExp) => waitFor(() => expect(window.location.pathname).toMatch(path))

describe("go_to_page", () => {
  test.each([
    ["credit_notes", "/credit-notes"],
    ["quotes", "/quotes"],
    ["recurring", "/recurring"],
    ["sales_receipts", "/sales-receipts"],
    ["purchase_orders", "/purchase-orders"],
    ["suppliers", "/suppliers"],
    ["stock", "/stock"],
    ["count_stock", "/stock/count"],
    ["time", "/time"],
    ["projects", "/time/projects"],
    ["expenses", "/expenses"],
    ["bill_work", "/bill"],
    ["invoice_settings", "/settings/invoices"],
    ["tax_settings", "/settings/taxes"],
  ])("%s", async (page, path) => {
    await seedBooks()
    await changeBooks((db) => {
      for (const id of ["quotes", "recurring", "stock", "time", "expenses"] as const) setModule(db, id, true)
    })
    await renderBooks("/clients")
    await done(`open ${page}`, call("go_to_page", { page }))
    await at(new RegExp(`^${path}$`))
  })

  test.each(["quotes", "recurring", "purchase_orders", "projects", "expenses", "bill_work"])(
    "%s with its module off says which to switch on",
    async (page) => {
      await renderBooks("/invoices")
      const result = await ask(`open ${page}`, call("go_to_page", { page }))
      expect(result).toMatchObject({ status: "said", done: [] })
      expect(result.message).toMatch(/is switched off\. Switch it on in Settings → Modules/)
      expect(window.location.pathname).toBe("/invoices")
    },
  )

  test("says when the page is already open", async () => {
    await renderBooks("/credit-notes")
    const result = await ask("open credit notes", call("go_to_page", { page: "credit_notes" }))
    expect(result).toMatchObject({ status: "said", message: "I couldn't do that: you're already there." })
  })
})

describe("open_record", () => {
  test("opens an invoice by its number, and by its client", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/clients")
    await done("open invoice 1", call("open_record", { kind: "invoice", number: "1" }))
    await at(/^\/invoices\/.+/)
    await done("open clients", call("go_to_page", { page: "clients" }))
    await done("open initech's invoice", call("open_record", { kind: "invoice", name: "initech" }))
    await at(/^\/invoices\/.+/)
  })

  test("opens a client, a supplier and an item", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "stock", true)
      saveParty(db, { name: "Paper Co", is_supplier: true })
      saveItem(db, { name: "Widget", type: "product" })
    })
    await renderBooks("/invoices")
    await done("open initech", call("open_record", { kind: "client", name: "Initech" }))
    await at(/^\/clients\/.+/)
    await done("open paper co", call("open_record", { kind: "supplier", name: "paper" }))
    await at(/^\/suppliers\/.+/)
    await done("open widget", call("open_record", { kind: "item", name: "widget" }))
    await at(/^\/items\/.+\/edit$/)
  })

  test("never picks between two, or makes up a missing one", async () => {
    await seedBooks({ clients: [{ name: "Acme Corp" }, { name: "Acme Ltd" }] })
    await renderBooks("/invoices")
    const two = await ask("open acme", call("open_record", { kind: "client", name: "Acme" }))
    expect(two.status).toBe("failed")
    expect(two.message).toContain("More than one client matches “Acme”: Acme Corp, Acme Ltd")
    const none = await ask("open globex", call("open_record", { kind: "client", name: "Globex" }))
    expect(none.message).toBe("I couldn't find a client for “Globex”.")
    const invoice = await ask("open INV-9", call("open_record", { kind: "invoice", number: "INV-0009" }))
    expect(invoice.message).toBe("I couldn't find an invoice for “INV-0009”.")
    expect(window.location.pathname).not.toMatch(/^\/(clients|invoices)\/.+/)
  })

  test("an exact name wins over a longer one", async () => {
    await seedBooks({ clients: [{ name: "Acme" }, { name: "Acme Ltd" }] })
    await renderBooks("/invoices")
    await done("open acme", call("open_record", { kind: "client", name: "acme" }))
    await screen.findByRole("heading", { level: 1, name: "Acme" })
  })
})

describe("create_document", () => {
  test.each([
    ["quote", "quote", "Initech"],
    ["sales_receipt", "sales_receipt", "Initech"],
    ["purchase_order", "purchase_order", "Paper Co"],
  ] as const)("%s", async (kind, type, party) => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "quotes", true)
      setModule(db, "stock", true)
      saveParty(db, { name: "Paper Co", is_supplier: true })
    })
    await renderBooks("/clients")
    await done(`new ${kind}`, call("create_document", { kind, client: party, description: "Design", quantity: 3, rate: 120 }))
    await waitFor(async () => expect(await documents(type)).toHaveLength(1))
    expect(await only(type)).toMatchObject({ party_name: party, status: "draft" })
    expect((await only(type)).lines).toMatchObject([{ name: "Design", quantity: "3", unit_price: "120" }])
  })

  test("credit_note", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/clients")
    await done("credit INV-0001", call("create_document", { kind: "credit_note", number: "INV-0001" }))
    // It's saved as a draft, and that draft is what's open.
    await at(/^\/credit-notes\/(?!new)[^/]+$/)
    expect((await only("credit_note")).lines.map(({ name }) => name)).toEqual(["Work"])
  })

  test("a quote with quotes off says so", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    const result = await ask("quote Initech", call("create_document", { kind: "quote", client: "Initech" }))
    expect(result).toMatchObject({ status: "said", done: [] })
    expect(result.message).toContain("Quotes is switched off")
  })
})

describe("two of the same kind in one command", () => {
  test("adds both clients", async () => {
    await renderBooks("/clients")
    await done("add clients Hooli and Globex", call("add_client", { name: "Hooli" }), call("add_client", { name: "Globex" }))
    await waitFor(async () =>
      expect((await savedClients()).map((client) => client.name).sort()).toEqual(["Globex", "Hooli"]),
    )
  })

  test("makes both invoices, but the very same call once", async () => {
    await seedBooks({ clients: [{ name: "Initech" }, { name: "Globex" }] })
    await renderBooks("/invoices")
    const initechInvoice = call("create_invoice", { client: "Initech" })
    await done("invoice Initech and Globex", initechInvoice, initechInvoice, call("create_invoice", { client: "Globex" }))
    await waitFor(async () =>
      expect((await savedInvoices()).map((invoice) => invoice.party_name).sort()).toEqual(["Globex", "Initech"]),
    )
  })
})

describe("the invoice tools the on-device model also has", () => {
  test("use a number with its own prefix exactly as said", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      const sequence = listSequences(db).find((found) => found.document_type === "invoice")!
      saveSequence(db, { ...sequence, prefix: "ACME-" })
      const blank = { type: "invoice" as const, party_id: listParties(db)[0].id, currency: "USD", issue_date: today() }
      const id = saveDraft(db, { ...blank, id: crypto.randomUUID(), lines: [line()] }) as unknown as string
      issueDocument(db, id)
    })
    await renderBooks("/clients")
    await allowed("mark ACME-0001 paid", call("mark_paid", { number: "ACME-0001" }))
    await waitFor(async () => expect((await savedInvoices())[0].state).toBe("paid"))
    const again = await ask("mark 1 paid", call("mark_paid", { number: "1" }))
    expect(again.message).toContain("ACME-0001 has nothing owed on it: it's paid.")
  })

  test("delete_draft stops when a client has two drafts", async () => {
    await seedBooks({ ...initech, drafts: [{ client: "Initech" }, { client: "Initech" }] })
    await renderBooks("/invoices")
    const result = await ask("delete the draft for Initech", call("delete_draft", { client: "Initech" }))
    expect(result.status).toBe("failed")
    expect(result.message).toContain("More than one draft invoice matches “Initech”")
    expect(await savedInvoices()).toHaveLength(2)
  })

  test("a missing number stops the plan", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const result = await ask("delete INV-0007", call("delete_invoice", { number: "INV-0007" }))
    expect(result.message).toBe("I couldn't find an invoice for “INV-0007”.")
    expect((await savedInvoices())[0].status).toBe("issued")
  })

  test("only one delete or void fits in a plan", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }], drafts: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const result = await ask(
      "void INV-0001 and delete the draft",
      call("delete_invoice", { number: "INV-0001" }),
      call("document_action", { kind: "invoice", action: "delete", client: "Initech" }),
    )
    expect(result).toMatchObject({ status: "failed", reason: "A plan can delete one thing at most.", done: [] })
  })
})

describe("document_action", () => {
  test("issues a client's draft invoice", async () => {
    await seedBooks({ ...initech, drafts: [{ client: "Initech" }] })
    await renderBooks("/clients")
    await allowed("issue Initech's draft", call("document_action", { kind: "invoice", action: "issue", client: "Initech" }))
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ status: "issued", number: "INV-0001" }))
  })

  test("copies, and fills in the copy", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await done(
      "copy INV-0001, add hosting at 50 and note thanks",
      call("document_action", { kind: "invoice", action: "copy", number: "INV-0001" }),
      call("add_line_item", { description: "Hosting", quantity: 1, rate: 50 }),
      call("set_notes", { notes: "Thanks" }),
    )
    await waitFor(async () => {
      const copy = (await savedInvoices()).find((invoice) => invoice.status === "draft")!
      expect(copy.lines.map((found) => found.name)).toEqual(["Work", "Hosting"])
      expect(copy.notes).toBe("Thanks")
    })
  })

  test("prints last", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await done(
      "print INV-0001 and add a client Hooli",
      call("document_action", { kind: "invoice", action: "print", number: "INV-0001" }),
      call("add_client", { name: "Hooli" }),
    )
    await at(/\/print$/)
    await waitFor(() => expect(print).toHaveBeenCalled())
    expect(await savedClients()).toHaveLength(2)
    print.mockRestore()
  })

  test("opens the reminder for the person to send", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await done("remind Initech", call("document_action", { kind: "invoice", action: "remind", client: "Initech" }))
    await screen.findByRole("dialog", { name: "Payment reminder" })
  })

  test("voids an invoice", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await allowed("void INV-0001", call("document_action", { kind: "invoice", action: "void", number: "INV-0001" }))
    await waitFor(async () => expect((await savedInvoices())[0].status).toBe("void"))
  })

  test("deletes a draft", async () => {
    await seedBooks({ ...initech, drafts: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await allowed("delete Initech's draft", call("document_action", { kind: "invoice", action: "delete", client: "Initech" }))
    await waitFor(async () => expect(await savedInvoices()).toEqual([]))
  })

  test("says when the state doesn't allow it", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const result = await ask("delete INV-0001", call("document_action", { kind: "invoice", action: "delete", number: "INV-0001" }))
    expect(result.message).toContain("Invoice INV-0001 can't be deleted: it's sent.")
    expect((await savedInvoices())[0].status).toBe("issued")
  })

  test("credits an invoice and opens make recurring", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await changeBooks((db) => setModule(db, "recurring", true))
    await renderBooks("/invoices")
    await done("make INV-0001 recurring", call("document_action", { kind: "invoice", action: "make_recurring", number: "INV-0001" }))
    await at(/^\/recurring\/new/)
    await done("credit INV-0001", call("document_action", { kind: "invoice", action: "credit", number: "INV-0001" }))
    await at(/^\/credit-notes\/(?!new)[^/]+$/)
  })

  test("a kind that can't do it says so", async () => {
    await renderBooks("/invoices")
    const result = await ask("accept it", call("document_action", { kind: "invoice", action: "accept" }))
    expect(result).toMatchObject({ status: "said", message: "I couldn't do that: a invoice can't be accepted." })
  })

  test.each([
    ["accept", "accepted"],
    ["decline", "declined"],
    ["void", "void"],
  ])("%s on a quote", async (action, status) => {
    const { number } = await seedOther("quote")
    await renderBooks("/invoices")
    await allowed(`${action} ${number}`, call("document_action", { kind: "quote", action, number }))
    await waitFor(async () => expect((await only("quote")).status).toBe(status))
  })

  test("turns a quote into an invoice", async () => {
    const { number } = await seedOther("quote")
    await renderBooks("/invoices")
    await allowed(`invoice ${number}`, call("document_action", { kind: "quote", action: "invoice", number }))
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ status: "draft", party_name: "Initech" }))
    await at(/^\/invoices\/[^/]+$/)
  })

  test("takes payment on a sales receipt", async () => {
    await seedOther("sales_receipt", { issued: false })
    await renderBooks("/invoices")
    const pending = ask("take payment", call("document_action", { kind: "sales_receipt", action: "issue", client: "Initech" }))
    expect(await answer("Allow")).toContain("Takes a payment of $100.00")
    expect((await pending).status).toBe("done")
    await waitFor(async () => expect((await only("sales_receipt")).status).toBe("issued"))
  })

  test("orders a purchase order", async () => {
    await seedOther("purchase_order", { issued: false })
    await renderBooks("/invoices")
    await allowed("order it", call("document_action", { kind: "purchase_order", action: "issue", client: "Paper Co" }))
    await waitFor(async () => expect((await only("purchase_order")).status).toBe("issued"))
  })

  test("acts on the document that's open", async () => {
    await seedBooks({ ...initech, drafts: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await done("open the draft", call("open_record", { kind: "invoice", name: "Initech" }))
    await allowed("issue this", call("document_action", { kind: "invoice", action: "issue" }))
    await waitFor(async () => expect((await savedInvoices())[0].status).toBe("issued"))
  })

  test("a quote with quotes off says so", async () => {
    await renderBooks("/invoices")
    const result = await ask("void Q-1", call("document_action", { kind: "quote", action: "void", number: "Q-0001" }))
    expect(result.message).toContain("Quotes is switched off")
  })
})

describe("changing the open draft", () => {
  const seedDraft = async () => {
    await seedBooks({ ...initech, drafts: [{ client: "Initech" }] })
    await changeBooks((db) => {
      const draft = getDocument(db, listDocuments(db)[0].id)!
      saveDraft(db, {
        type: "invoice",
        id: draft.id,
        party_id: draft.party_id,
        currency: "USD",
        issue_date: draft.issue_date!,
        lines: [line(), { ...line(), name: "Hosting" }, { ...line(), name: "Domain" }],
      })
    })
    await renderBooks("/invoices")
    await done("open the draft", call("open_record", { kind: "invoice", name: "Initech" }))
  }
  const draft = async () => (await savedInvoices())[0]

  test("set_document_details", async () => {
    await seedDraft()
    await done(
      "set the details",
      call("set_document_details", {
        issue_date: "2026-11-02",
        due_date: "2026-11-20",
        terms: "Net 18",
        po_number: "PO-77",
        shipping: 12,
      }),
    )
    await waitFor(async () =>
      expect(await draft()).toMatchObject({ issue_date: "2026-11-02", due_date: "2026-11-20", terms: "Net 18", po_number: "PO-77" }),
    )
    await waitFor(async () => expect((await draft()).lines.at(-1)).toMatchObject({ kind: "shipping", unit_price: "12" }))
  })

  test("a bad date changes nothing", async () => {
    await renderBooks("/invoices/new")
    const result = await ask("due soon", call("set_document_details", { due_date: "2026-02-30" }))
    expect(result).toMatchObject({ status: "said", done: [] })
  })

  test("edit_line by name and by number", async () => {
    await seedDraft()
    await done(
      "make hosting 3 at 20 and rename line 1",
      call("edit_line", { item: "hosting", quantity: 3, rate: 20 }),
      call("edit_line", { line: 1, new_name: "Design", description: "Logo" }),
    )
    await waitFor(async () =>
      expect((await draft()).lines).toMatchObject([
        { name: "Design", description: "Logo" },
        { name: "Hosting", quantity: "3", unit_price: "20" },
        { name: "Domain" },
      ]),
    )
  })

  test("remove_line, counting lines as they were", async () => {
    await seedDraft()
    await done("remove lines 1 and 2", call("remove_line", { line: 1 }), call("remove_line", { line: 2 }))
    await waitFor(async () => expect((await draft()).lines.map((found) => found.name)).toEqual(["Domain"]))
  })

  test("a line that isn't there, or that could be two, stops it", async () => {
    await seedDraft()
    const none = await ask("remove the logo", call("remove_line", { item: "logo" }))
    expect(none.message).toContain("There's no line “logo”.")
    const which = await ask("change the price", call("edit_line", { rate: 5 }))
    expect(which.message).toContain("Say which line.")
    expect((await draft()).lines).toHaveLength(3)
  })

  test("an issued document can't be changed", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    await done("open INV-0001", call("open_record", { kind: "invoice", number: "INV-0001" }))
    const result = await ask("remove the line", call("remove_line", { line: 1 }))
    expect(result.message).toContain("Only drafts can be changed.")
  })
})
