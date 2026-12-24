import { describe, expect, test } from "vitest"
import {
  balanceDue,
  blankInvoice,
  blankPayment,
  paidAmount,
  settled,
  totals,
} from "./invoice"

const invoice = blankInvoice({
  number: "INV-0010",
  status: "sent",
  items: [{ id: "a", description: "Work", quantity: 1, rate: 1000 }],
})

const payment = (amount: number) => blankPayment({ amount })

describe("payments", () => {
  test("balance due is the total minus payments, floored at zero", () => {
    expect(balanceDue(invoice)).toBe(1000)
    expect(balanceDue(invoice, [payment(400)])).toBe(600)
    expect(balanceDue(invoice, [payment(400), payment(600)])).toBe(0)
    expect(balanceDue(invoice, [payment(5000)])).toBe(0)
    expect(paidAmount([payment(400), payment(250)])).toBe(650)
  })

  test("drafts are never treated as paid", () => {
    const draft = { ...invoice, status: "draft" as const }
    expect(balanceDue(draft, [payment(1000)])).toBe(1000)
    expect(settled(draft, [payment(1000)])).toBe(false)
  })

  test("full payments settle a sent invoice; partial ones do not", () => {
    expect(settled(invoice, [])).toBe(false)
    expect(settled(invoice, [payment(400)])).toBe(false)
    expect(settled(invoice, [payment(1000)])).toBe(true)
  })

  test("the paid status still counts as settled on its own", () => {
    expect(settled({ ...invoice, status: "paid" })).toBe(true)
  })

  test("totals are unaffected by payments", () => {
    expect(totals(invoice).total).toBe(1000)
  })

  test("paying the rounded total shown settles an invoice with a fraction of a cent", () => {
    const thirds = { ...invoice, taxRate: 0, discount: 0, items: [{ ...invoice.items[0], quantity: 1, rate: 33.333 }] }
    const payments = [blankPayment({ amount: 33.33 })]
    expect(balanceDue(thirds, payments)).toBe(0)
    expect(settled(thirds, payments)).toBe(true)
  })
})
