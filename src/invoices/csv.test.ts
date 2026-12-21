import { describe, expect, test } from "vitest"
import { blankInvoice } from "./invoice"
import { csvCell, csvRow, invoicesCsv } from "./csv"

describe("csv", () => {
  test("quotes cells that contain commas, quotes or line breaks", () => {
    expect(csvCell("plain")).toBe("plain")
    expect(csvCell("Smith, Jones")).toBe('"Smith, Jones"')
    expect(csvCell('The "big" one')).toBe('"The ""big"" one"')
    expect(csvCell("two\nlines")).toBe('"two\nlines"')
    expect(csvCell(null)).toBe("")
    expect(csvRow([1, "a,b", null])).toBe('1,"a,b",')
  })

  test("writes one row per invoice with header and totals", () => {
    const invoice = blankInvoice({
      number: 'INV-0001, "reissue"',
      status: "sent",
      toName: "Acme, Inc.",
      toEmail: "ap@acme.example",
      currency: "EUR",
      issueDate: "2026-12-01",
      dueDate: "2026-12-31",
      items: [
        { id: "a", description: "Design work", quantity: 2, rate: 100 },
        { id: "b", description: "Hosting", quantity: 1, rate: 50 },
      ],
      taxRate: 0.2,
      discount: 10,
      notes: "Pay by transfer",
    })
    const rows = invoicesCsv([invoice]).replace(/^\uFEFF/, "").split("\r\n")

    expect(rows[0]).toBe(
      "Number,Status,Client name,Client email,Currency,Issue date,Due date,Items,Subtotal,Discount,Tax rate,Tax,Total,Paid,Balance due,Notes",
    )
    expect(rows[1]).toBe(
      '"INV-0001, ""reissue""",sent,"Acme, Inc.",ap@acme.example,EUR,2026-12-01,2026-12-31,' +
        "Design work; Hosting,250,10,0.2,48,288,0,288,Pay by transfer",
    )
    expect(rows).toHaveLength(2)
  })

  test("leaves missing dates and empty items blank", () => {
    const rows = invoicesCsv([
      blankInvoice({ items: [], issueDate: null, dueDate: null }),
    ])
      .replace(/^\uFEFF/, "")
      .split("\r\n")
    expect(rows[1]).toBe("INV-0001,draft,,,USD,,,,0,0,0,0,0,0,0,")
  })
})