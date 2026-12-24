// Everything that moves money, changes stock, issues a document or can't be undone waits for the
// person, and refusing it leaves the books as they were.

import { screen } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { ONLINE_TOOLS } from "@open-invoice/shared"
import { today } from "../../core/read"
import { getDocument, issueDocument, listDocuments, newCreditNote, saveDraft } from "../../db/repos/documents"
import { saveItem } from "../../db/repos/items"
import { recordPayment } from "../../db/repos/payments"
import { listParties, saveParty } from "../../db/repos/parties"
import { listPayments } from "../../db/repos/payments"
import { newPurchaseOrder } from "../../db/repos/purchases"
import { newQuote } from "../../db/repos/quotes"
import { issueReceipt, newReceipt } from "../../db/repos/sales"
import { setModule } from "../../db/repos/settings"
import { recordTables, rows } from "../../db/query"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, leave, bridge, call } from "../../test/online"
import type { PlanStep } from "../plan"

afterEach(leave)

const line = () => ({ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100" })

/** A book with one of everything that can be issued, paid, received, counted or voided. */
async function seed() {
  await seedBooks({ clients: [{ name: "Initech" }], issued: [{ client: "Initech" }], drafts: [{ client: "Initech" }] })
  return changeBooks((db) => {
    setModule(db, "quotes", true)
    setModule(db, "stock", true)
    const client = listParties(db, { role: "client" })[0].id
    const supplier = saveParty(db, { name: "Paper Co", is_supplier: true })
    const item = saveItem(db, { name: "Widget", type: "product", tracks_stock: true })
    const save = (draft: Parameters<typeof saveDraft>[1]) =>
      saveDraft(db, { ...draft, id: crypto.randomUUID() }) as unknown as string
    const quote = save({ ...newQuote(db, { party_id: client, today: today() }), lines: [line()] })
    issueDocument(db, quote)
    const receipt = save({ ...newReceipt(db, { party_id: client, today: today() }), lines: [line()] })
    issueReceipt(db, receipt, { method: null, reference: "" })
    save({ ...newReceipt(db, { party_id: client, today: today() }), lines: [line()] })
    const order = save({
      ...newPurchaseOrder(db, { party_id: supplier, today: today() }),
      lines: [{ ...line(), item_id: item, name: "Widget", quantity: "4" }],
    })
    issueDocument(db, order)
    const invoice = listDocuments(db, { type: "invoice" }).find((found) => found.number === "INV-0001")!.id
    const credit = save(newCreditNote(db, { document_id: invoice, today: today() }))
    issueDocument(db, credit)
    return { invoice, quote, receipt, order, item, credit, client, number: (id: string) => getDocument(db, id)!.number }
  })
}

// Every table of records, so nothing can change unseen.
const books = () => readBooks((db) => JSON.stringify(recordTables(db).map((table) => rows(db, `SELECT * FROM ${table} ORDER BY id`))))

const press = (ref: string, args?: string[]): PlanStep => ({ ref, action: "press", ...(args ? { args } : {}) })
const set = (ref: string, value: string): PlanStep => ({ ref, action: "setValue", args: [value] })

/** Runs the steps as any agent would, and refuses the question they end in. */
async function refuse(steps: PlanStep[], words: string | RegExp) {
  const before = await books()
  const agent = await bridge()
  let result: Awaited<ReturnType<typeof agent.act>> | undefined
  for (const [index, step] of steps.entries()) {
    const last = index === steps.length - 1
    await waitForRef(step.ref.split(" > ").at(-1)!)
    const acting = agent.act({ steps: [step] })
    if (last) expect(await answer("Don't allow")).toMatch(words)
    result = await acting
    if (!last) expect(result.ok, JSON.stringify(result)).toBe(true)
  }
  expect(result!.ok).toBe(false)
  expect(await books()).toBe(before)
}

async function waitForRef(ref: string) {
  const agent = await bridge()
  await expect
    .poll(() => (agent.snapshot() as { label?: string; offPage?: boolean }[]).some((entry) => !entry.offPage && entry.label === ref), { timeout: 4000 })
    .toBe(true)
}

describe("refused, the books don't change", () => {
  test("mark paid from the list", async () => {
    await seed()
    await renderBooks("/invoices")
    await refuse([press("Actions for INV-0001", ["Mark paid"])], "Records a payment of")
  })

  test("mark paid on the invoice", async () => {
    const { invoice } = await unpaid()
    await renderBooks(`/invoices/${invoice}`)
    await refuse([press("Mark paid")], "Records a payment of 100.00 USD on INV-0001")
  })

  test("record a payment on the invoice", async () => {
    const { invoice } = await unpaid()
    await renderBooks(`/invoices/${invoice}`)
    await refuse([set("Amount", "40"), press("Payments > Record payment")], "Records a payment of 40 USD on INV-0001")
  })

  test("record a payment from the payments page", async () => {
    const { invoice } = await unpaid()
    await renderBooks(`/payments/new?invoice=${invoice}`)
    await refuse([press("Record payment")], "Records a payment of 100.00 USD from Initech")
    expect(await readBooks((db) => listPayments(db))).toEqual([])
  })

  test("apply credit", async () => {
    await seedBooks({ clients: [{ name: "Initech" }], issued: [{ client: "Initech" }, { client: "Initech" }] })
    const credit = await changeBooks((db) => {
      const invoice = listDocuments(db, { type: "invoice" }).find((found) => found.number === "INV-0001")!.id
      const id = saveDraft(db, { ...newCreditNote(db, { document_id: invoice, today: today() }), id: crypto.randomUUID() }) as unknown as string
      issueDocument(db, id)
      return id
    })
    await renderBooks(`/credit-notes/${credit}`)
    await refuse([press("Apply"), press("Apply credit", ["Apply credit"])], /Applies \$100\.00 of credit from credit note .+ to INV-000/)
  })

  test("receive a delivery", async () => {
    const { order } = await seed()
    await renderBooks(`/purchase-orders/${order}`)
    await refuse([press("Receive…"), press("Receive PO-0001", ["Receive"])], "Receives 4 Widget into stock on")
  })

  test("a stock count, on the count page", async () => {
    await seed()
    await renderBooks("/stock/count")
    await refuse([set("Counted, Widget", "7"), press("Save count")], "Sets the stock of Widget to 7")
  })

  test("a stock count, on the item", async () => {
    const { item } = await seed()
    await renderBooks(`/stock/${item}`)
    await refuse([press("Count"), set("What's there", "7"), press("Save")], "Sets the stock of Widget to 7")
  })

  test("a stock adjustment", async () => {
    const { item } = await seed()
    await renderBooks(`/stock/${item}`)
    await refuse(
      [press("Adjust"), set("How many", "3"), set("Why", "Found them"), press("Save")],
      "Adds 3 of Widget to stock",
    )
  })
})

/** A tool's call over books ready for it, and what the app should ask. */
type Asked = [tool: string, name: string, ready: () => Promise<Record<string, unknown>>, question: RegExp]

/** A document_action on the seeded document of that kind. */
const onSeeded =
  (kind: string, action: string, which?: "quote" | "receipt" | "order" | "credit") => async () => {
    const ids = await seed()
    const number = which && (await readBooks((db) => getDocument(db, ids[which])!.number!))
    return { kind, action, ...(number ? { number } : { client: "Initech" }) }
  }

const given = (ready: () => Promise<unknown>, args: Record<string, unknown>) => async () => {
  await ready()
  return args
}

/** Two invoices, and a credit note against the first, whose credit is unused. */
async function credited() {
  await seedBooks({ clients: [{ name: "Initech" }], issued: [{ client: "Initech" }, { client: "Initech" }] })
  await changeBooks((db) => {
    const invoice = listDocuments(db, { type: "invoice" }).find((found) => found.number === "INV-0001")!.id
    const id = saveDraft(db, { ...newCreditNote(db, { document_id: invoice, today: today() }), id: crypto.randomUUID() })
    issueDocument(db, id as unknown as string)
  })
}

async function paid() {
  const { invoice } = await unpaid()
  await changeBooks((db) =>
    recordPayment(db, { document_id: invoice, amount: 4000, paid_on: today(), method: "Check", reference: "" }),
  )
}

/** A product with its stock tracked. */
async function stocked() {
  await seedBooks()
  await changeBooks((db) => {
    setModule(db, "stock", true)
    saveItem(db, { name: "Widget", type: "product", tracks_stock: true })
  })
}

async function stock() {
  await seedBooks()
  await changeBooks((db) => setModule(db, "stock", true))
}

async function onOrder() {
  const { order } = await seed()
  return { number: await readBooks((db) => getDocument(db, order)!.number!) }
}

const ASKS: Asked[] = [
  ["mark_paid", "mark paid", given(unpaid, { number: "INV-0001" }), /Records a payment/],
  ["delete_invoice", "void by number", given(unpaid, { number: "INV-0001" }), /Voids/],
  ["delete_draft", "delete a client's draft", given(unpaid, { client: "Initech" }), /Deletes this draft/],
  ["record_payment", "record a payment", given(unpaid, { invoice: "INV-0001", amount: 40 }), /Records a payment of 40 USD/],
  ["refund_payment", "refund credit", given(credited, { client: "Initech" }), /Records a refund/],
  ["reverse_payment", "reverse a payment", given(paid, { invoice: "INV-0001" }), /Reverses a payment/],
  ["apply_credit", "apply credit", given(credited, { client: "Initech", invoice: "INV-0002" }), /Applies .+ of credit/],
  ["adjust_stock", "count stock", given(stocked, { item: "Widget", action: "count", quantity: 7 }), /Sets the stock of Widget to 7/],
  ["adjust_stock", "add stock", given(stocked, { item: "Widget", action: "add", quantity: 3, note: "found" }), /Adds 3 of Widget/],
  ["receive_order", "receive a delivery", onOrder, /Receives 4 Widget/],
  ["add_item", "add an item with a starting count", given(stock, { name: "Screw", on_hand: 2 }), /Sets the stock of Screw to 2/],
  ["update_item", "stop tracking stock", given(stocked, { item: "Widget", track_stock: false }), /Stops keeping track of the stock of Widget/],
  ["archive_tax", "archive a tax", given(() => seedBooks(), { name: "GST" }), /Removes the tax GST 18%/],
  ["document_action", "issue an invoice", onSeeded("invoice", "issue"), /./],
  ["document_action", "take a sales receipt's payment", onSeeded("sales_receipt", "issue"), /./],
  ["document_action", "void an invoice", given(unpaid, { kind: "invoice", action: "void", number: "INV-0001" }), /Voids/],
  ["document_action", "void a quote", onSeeded("quote", "void", "quote"), /Voids/],
  ["document_action", "void a sales receipt", onSeeded("sales_receipt", "void", "receipt"), /Voids/],
  ["document_action", "void a purchase order", onSeeded("purchase_order", "void", "order"), /Voids/],
  ["document_action", "void a credit note", onSeeded("credit_note", "void", "credit"), /Voids/],
  ["document_action", "delete a draft", onSeeded("invoice", "delete"), /Deletes this draft/],
  ["document_action", "accept a quote", onSeeded("quote", "accept", "quote"), /accepted/],
  ["document_action", "decline a quote", onSeeded("quote", "decline", "quote"), /./],
  ["document_action", "turn a quote into an invoice", onSeeded("quote", "invoice", "quote"), /./],
]

// These change nothing that can't be changed back: they look, fill in drafts, or keep records
// that can be edited, archived or restored. A new tool has to go here or in ASKS.
const NEED_NOT_ASK = [
  "create_invoice", "add_line_item", "set_tax", "set_currency", "set_due_date", "set_discount",
  "set_notes", "pick_client", "save_invoice", "open_invoice", "find_invoice", "add_client",
  "update_client", "delete_client", "go_to_page", "open_record", "create_document",
  "set_document_details", "edit_line", "remove_line", "create_recurring", "recurring_action",
  "add_contact", "update_contact", "archive_contact", "archive_item", "start_timer", "stop_timer",
  "add_time", "add_project", "add_expense", "bill_work", "open_report", "open_statement",
  "export_csv", "set_business_details", "add_tax",
]

test("every tool either asks, or is named as not needing to", () => {
  const asks = new Set(ASKS.map(([tool]) => tool))
  expect(NEED_NOT_ASK.filter((tool) => asks.has(tool))).toEqual([])
  expect([...asks, ...NEED_NOT_ASK].sort()).toEqual(ONLINE_TOOLS.map((tool) => tool.name).sort())
})

describe("a tool the person refuses changes nothing", () => {
  test.each(ASKS)("%s: %s", async (tool, _name, ready, question) => {
    const args = await ready()
    await renderBooks("/invoices")
    const before = await books()
    const pending = ask(tool.replaceAll("_", " "), call(tool, args))
    expect(await answer("Don't allow")).toMatch(question)
    const result = await pending
    expect(result.status).toBe("failed")
    expect(result.message).toMatch(/You didn't allow /)
    expect(await books()).toBe(before)
    // Nothing is left over the page to shut the person out.
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })
})

/** One invoice with nothing against it, and one draft. */
async function unpaid() {
  await seedBooks({ clients: [{ name: "Initech" }], issued: [{ client: "Initech" }], drafts: [{ client: "Initech" }] })
  return { invoice: await readBooks((db) => listDocuments(db, { type: "invoice" }).find((found) => found.number)!.id) }
}
