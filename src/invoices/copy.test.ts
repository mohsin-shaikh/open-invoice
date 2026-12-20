import { describe, expect, test } from "vitest"
import { blankInvoice, lineAmount, totals, type Invoice } from "./invoice"
import { copyInvoice } from "./copy"

const source: Invoice = blankInvoice({
  id: "source",
  number: "INV-0042",
  clientId: "client-1",
  currency: "EUR",
  status: "sent",
  fromName: "Studio",
  fromEmail: "hi@studio.example",
  toName: "Globex",
  toEmail: "ap@globex.example",
  toAddress: "1 Main St",
  items: [
    { id: "a", description: "Design", quantity: 2, rate: 100 },
    { id: "b", description: "Build", quantity: 1, rate: 500 },
  ],
  taxRate: 0.2,
  discount: 20,
  notes: "Net 30",
  issueDate: "2026-01-10",
  dueDate: "2026-02-09",
})

const today = new Date(2026, 11, 20)

describe("copyInvoice", () => {
  test("copies the content into a new draft dated today", () => {
    const copy = copyInvoice(source, ["INV-0001", "INV-0042"], today)

    expect(copy.id).not.toBe(source.id)
    expect(copy.number).toBe("INV-0043")
    expect(copy.status).toBe("draft")
    expect(copy.issueDate).toBe("2026-12-20")
    expect(copy.dueDate).toBe("2027-01-19")
    expect(copy.clientId).toBe("client-1")
    expect(copy.toName).toBe("Globex")
    expect(copy.currency).toBe("EUR")
    expect(copy.taxRate).toBe(0.2)
    expect(copy.discount).toBe(20)
    expect(copy.notes).toBe("Net 30")
    expect(copy.items.map((item) => [item.description, item.quantity, item.rate])).toEqual([
      ["Design", 2, 100],
      ["Build", 1, 500],
    ])
    expect(copy.items.map((item) => item.id)).not.toEqual(source.items.map((item) => item.id))
    expect(totals(copy)).toEqual(totals(source))
  })

  test("copies leave the source untouched", () => {
    copyInvoice(source, ["INV-0042"])
    expect(source.items[0].description).toBe("Design")
    expect(source.number).toBe("INV-0042")
  })

  test("takes the next number when the list is empty", () => {
    expect(copyInvoice(source, []).number).toBe("INV-0001")
  })

  test("keeps item money independent of the source", () => {
    const copy = copyInvoice(source, ["INV-0042"])
    copy.items[0].quantity = 5
    expect(lineAmount(copy.items[0])).toBe(500)
    expect(lineAmount(source.items[0])).toBe(200)
  })
})