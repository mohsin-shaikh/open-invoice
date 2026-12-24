import { describe, expect, test } from "vitest"
import { calculateTotals, MoneyError, type DocumentInput, type LineInput, type Tax } from "./index.ts"

const sales: Tax = {
  id: "sales",
  name: "Sales tax",
  parts: [
    { id: "state", name: "State", rate: "6.25" },
    { id: "county", name: "County", rate: "1" },
    { id: "city", name: "City", rate: "1.5" },
  ],
}

const single = (rate: string, id = "t"): Tax => ({
  id,
  name: "Tax",
  parts: [{ id: `${id}-part`, name: "Tax", rate }],
})

function line(id: string, quantity: string, unitPrice: string, rest: Partial<LineInput> = {}) {
  return { id, kind: "item", quantity, unitPrice, discount: null, tax: null, ...rest } as LineInput
}

function doc(lines: LineInput[], rest: Partial<DocumentInput> = {}): DocumentInput {
  return { currency: "USD", lines, discount: null, exempt: false, ...rest }
}

const mixed = doc(
  [
    line("a", "3", "19.99", { discount: { type: "percent", value: "10" }, tax: sales }),
    line("b", "1.5", "40"),
    line("s", "1", "12.50", { kind: "shipping", tax: sales }),
  ],
  { discount: { type: "fixed", value: "10.00" } }
)

describe("calculateTotals", () => {
  test("discounts, shipping and a three-part tax", () => {
    const part = (partId: string, taxable: number, amount: number) => ({
      taxId: "sales",
      partId,
      taxable,
      exempt: 0,
      amount,
    })
    expect(calculateTotals(mixed)).toEqual({
      subtotal: 11397,
      discountTotal: 1000,
      shippingTotal: 1250,
      taxableTotal: 6173,
      exemptTotal: 0,
      nontaxableTotal: 5474,
      taxTotal: 540,
      total: 12187,
      lines: [
        {
          id: "a",
          amount: 5997,
          discount: 600,
          documentDiscount: 474,
          net: 4923,
          tax: 430,
          taxParts: [part("state", 4923, 308), part("county", 4923, 49), part("city", 4923, 73)],
        },
        {
          id: "b",
          amount: 6000,
          discount: 0,
          documentDiscount: 526,
          net: 5474,
          tax: 0,
          taxParts: [],
        },
        {
          id: "s",
          amount: 1250,
          discount: 0,
          documentDiscount: 0,
          net: 1250,
          tax: 110,
          taxParts: [part("state", 1250, 78), part("county", 1250, 13), part("city", 1250, 19)],
        },
      ],
      taxes: [
        {
          id: "sales",
          name: "Sales tax",
          taxable: 6173,
          exempt: 0,
          amount: 540,
          parts: [
            { id: "state", name: "State", rate: "6.25", amount: 386 },
            { id: "county", name: "County", rate: "1", amount: 62 },
            { id: "city", name: "City", rate: "1.5", amount: 92 },
          ],
        },
      ],
    })
  })

  test("an exempt document charges no tax but keeps the breakdown", () => {
    const totals = calculateTotals({ ...mixed, exempt: true })
    expect(totals).toMatchObject({
      taxableTotal: 0,
      exemptTotal: 6173,
      nontaxableTotal: 5474,
      taxTotal: 0,
      total: 11647,
    })
    expect(totals.taxes).toEqual([
      {
        id: "sales",
        name: "Sales tax",
        taxable: 0,
        exempt: 6173,
        amount: 0,
        parts: [
          { id: "state", name: "State", rate: "6.25", amount: 0 },
          { id: "county", name: "County", rate: "1", amount: 0 },
          { id: "city", name: "City", rate: "1.5", amount: 0 },
        ],
      },
    ])
    const parts = (exempt: number) =>
      ["state", "county", "city"].map((partId) => ({
        taxId: "sales",
        partId,
        taxable: 0,
        exempt,
        amount: 0,
      }))
    expect(totals.lines.map((l) => [l.tax, l.taxParts])).toEqual([
      [0, parts(4923)],
      [0, []],
      [0, parts(1250)],
    ])
  })

  test("the same tax on several lines is rounded once", () => {
    const tax = single("5")
    const totals = calculateTotals(
      doc(["a", "b", "c"].map((id) => line(id, "1", "0.10", { tax })))
    )
    expect(totals.taxTotal).toBe(2)
    expect(totals.lines.map((l) => l.tax)).toEqual([1, 1, 0])
  })

  test("a currency with no decimals", () => {
    const totals = calculateTotals(
      doc([line("a", "3", "333.5", { tax: single("10") })], { currency: "JPY" })
    )
    expect(totals).toMatchObject({ subtotal: 1001, taxTotal: 100, total: 1101 })
  })

  test("a currency with three decimals", () => {
    const totals = calculateTotals(
      doc([line("a", "2", "1.2345", { tax: single("5") })], {
        currency: "KWD",
        discount: { type: "percent", value: "50" },
      })
    )
    expect(totals).toMatchObject({
      subtotal: 2469,
      discountTotal: 1235,
      taxableTotal: 1234,
      taxTotal: 62,
      total: 1296,
    })
  })

  test("zero totals, with discounts capped at nothing", () => {
    const fixed = { type: "fixed", value: "5" } as const
    const totals = calculateTotals(
      doc(
        [
          line("a", "0", "10", { discount: fixed, tax: sales }),
          line("b", "4", "0", { tax: sales }),
        ],
        { discount: fixed }
      )
    )
    expect(totals).toMatchObject({ subtotal: 0, discountTotal: 0, taxTotal: 0, total: 0 })
    expect(totals.taxes[0].parts.map((p) => p.amount)).toEqual([0, 0, 0])
    expect(calculateTotals(doc([]))).toMatchObject({ total: 0, lines: [], taxes: [] })
  })

  test("fixed discounts stop at what they apply to, and never reach shipping", () => {
    const totals = calculateTotals(
      doc(
        [
          line("a", "1", "3", { discount: { type: "fixed", value: "10" } }),
          line("b", "1", "7"),
          line("s", "1", "4", { kind: "shipping" }),
        ],
        { discount: { type: "fixed", value: "100" } }
      )
    )
    expect(totals).toMatchObject({
      subtotal: 700,
      discountTotal: 700,
      shippingTotal: 400,
      total: 400,
    })
    expect(totals.lines.map((l) => l.discount)).toEqual([300, 0, 0])
  })

  test("a zero rate is still taxable", () => {
    const totals = calculateTotals(doc([line("a", "1", "5", { tax: single("0") })]))
    expect(totals).toMatchObject({ taxableTotal: 500, nontaxableTotal: 0, taxTotal: 0 })
  })

  const fieldError = (field: string) => expect.objectContaining({ name: "MoneyError", field })

  test.each([
    ["lines[0].quantity", doc([line("a", "", "1")])],
    ["lines[0].quantity", doc([line("a", undefined as unknown as string, "1")])],
    ["lines[1].unitPrice", doc([line("a", "1", "1"), line("b", "1", " ")])],
    ["lines[0].unitPrice", doc([line("a", "1", "-2")])],
    [
      "lines[0].discount.value",
      doc([line("a", "1", "1", { discount: { type: "percent", value: "100.01" } })]),
    ],
    ["discount.value", doc([], { discount: { type: "fixed", value: "x" } })],
    ["lines[0].tax.parts[0].rate", doc([line("a", "1", "1", { tax: single("") })])],
    ["lines[0].tax.parts", doc([line("a", "1", "1", { tax: { ...sales, parts: [] } })])],
    ["currency", doc([], { currency: "" })],
    ["lines[0].amount", doc([line("a", "1", "90071992547409.92")])],
    [
      "subtotal",
      doc([line("a", "1", "90071992547409.91"), line("b", "1", "90071992547409.91")]),
    ],
    ["total", doc([line("a", "1", "90071992547409.91", { tax: single("1") })])],
  ])("throws on bad %s", (field, input) => {
    expect(() => calculateTotals(input)).toThrow(MoneyError)
    expect(() => calculateTotals(input)).toThrow(fieldError(field))
  })

  test("one tax ID can't have two definitions", () => {
    const two = (other: Tax) =>
      doc([line("a", "1", "1", { tax: single("8.5") }), line("b", "1", "1", { tax: other })])
    expect(() => calculateTotals(two(single("8.6")))).toThrow(fieldError("lines[1].tax"))
    expect(() => calculateTotals(two({ ...single("8.5"), name: "Other" }))).toThrow(MoneyError)
    expect(calculateTotals(two(single("8.50"))).taxes).toHaveLength(1)
  })
})
