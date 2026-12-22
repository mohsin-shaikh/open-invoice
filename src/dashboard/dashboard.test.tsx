import { screen, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { blankInvoice, balanceDue, type Invoice } from "../invoices/invoice"
import { renderApp, seedWith } from "../test/app"
import { aging, monthlyTotals, niceMax, overdue, summary, topClients, upcomingDue } from "./stats"

const today = new Date(2026, 11, 20)
const agent = createAgent()

const invoice = (start: Partial<Invoice>, amount: number) =>
  blankInvoice({
    items: [{ id: crypto.randomUUID(), description: "Work", quantity: 1, rate: amount }],
    ...start,
  })

describe("dashboard figures", () => {
  const invoices = [
    invoice(
      { issueDate: "2026-12-02", dueDate: "2027-01-01", toName: "Globex", clientId: "g" },
      300,
    ),
    invoice({ issueDate: "2026-12-15", dueDate: "2026-12-10", toName: "Initech" }, 100),
    invoice(
      { issueDate: "2026-03-01", dueDate: "2026-12-28", toName: "globex corp", clientId: "g" },
      50,
    ),
    invoice({ issueDate: "2025-12-31", dueDate: null, toName: "Initech" }, 1000),
    invoice({ issueDate: null, dueDate: null, toName: "" }, 7),
  ]

  test("totals the last 12 months by issue date", () => {
    const months = monthlyTotals(invoices, today)
    expect(months).toHaveLength(12)
    expect(months[0].key).toBe("2026-01")
    expect(months[11]).toMatchObject({ key: "2026-12", total: 400, count: 2 })
    expect(months[2]).toMatchObject({ key: "2026-03", total: 50, count: 1 })
    expect(months.reduce((sum, month) => sum + month.total, 0)).toBe(450)
  })

  test("sums this month, this year and all time", () => {
    expect(summary(invoices, today)).toEqual({
      count: 5,
      total: 1457,
      year: 450,
      month: 400,
      average: 1457 / 5,
    })
  })

  test("ranks clients by amount, grouping linked invoices", () => {
    expect(topClients(invoices).map(({ name, total, count }) => [name, total, count])).toEqual([
      ["Initech", 1100, 2],
      ["Globex", 350, 2],
    ])
  })

  test("lists due dates from today on, soonest first", () => {
    expect(
      upcomingDue(
        invoices.map((entry) => ({ ...entry, status: "sent" as const })),
        today,
      ).map((entry) => entry.dueDate),
    ).toEqual(["2026-12-28", "2027-01-01"])
  })

  test("leaves paid invoices out of coming due", () => {
    const paid = invoice(
      { issueDate: "2026-12-02", dueDate: "2026-12-21", toName: "Globex", status: "paid" },
      300,
    )
    const rest = invoices.map((entry) => ({ ...entry, status: "sent" as const }))
    expect(upcomingDue([paid, ...rest], today).map((entry) => entry.dueDate)).toEqual([
      "2026-12-28",
      "2027-01-01",
    ])
  })

  test("leaves partly paid invoices in coming due for what is left", () => {
    const partial = invoice(
      { issueDate: "2026-12-02", dueDate: "2026-12-28", toName: "Globex", status: "sent" },
      300,
    )
    const payments = [{ id: "p1", paidOn: "2026-12-10", amount: 100, method: "card", note: "" }]
    const due = upcomingDue([partial], today, 5, (id) => (id === partial.id ? payments : []))
    expect(due).toHaveLength(1)
    expect(balanceDue(partial, payments)).toBe(200)
  })

  test("counts unpaid invoices past due with their total", () => {
    const lateInvoice = invoice(
      { issueDate: "2026-11-01", dueDate: "2026-12-01", toName: "Late Pay", status: "sent" },
      120,
    )
    const dueToday = invoice({ issueDate: "2026-12-01", dueDate: "2026-12-20" }, 10)
    expect(overdue([lateInvoice, dueToday], today)).toEqual({ count: 1, total: 120 })
    expect(overdue([dueToday], today)).toEqual({ count: 0, total: 0 })
  })

  test("rounds the axis up to a clean number", () => {
    expect([niceMax(0), niceMax(450), niceMax(1100), niceMax(2600)]).toEqual([1, 500, 2000, 5000])
  })

  test("ages unpaid balances into due-date buckets", () => {
    const sent = (number: string, dueDate: string | null, amount: number, payments: number[] = []) => ({
      invoice: invoice({ number, issueDate: "2026-11-01", dueDate, status: "sent" }, amount),
      payments: payments.map((paid, index) => ({
        id: `${number}-p${index}`,
        paidOn: "2026-12-01",
        amount: paid,
        method: "bank_transfer",
        note: "",
      })),
    })
    const list = [
      sent("A", "2027-01-01", 100), // not due yet
      sent("B", "2026-12-15", 200), // 5 days late
      sent("C", "2026-11-15", 300), // 35 days late
      sent("D", "2026-10-01", 400, [100]), // 80 days late, 300 left
      sent("E", "2026-01-01", 500), // way over 90
      sent("F", null, 600), // no due date
      { invoice: invoice({ number: "G", dueDate: "2020-01-01", status: "paid" }, 999), payments: [] },
    ]
    const buckets = aging(
      list.map((entry) => entry.invoice),
      today,
      (id) => list.find((entry) => entry.invoice.id === id)?.payments ?? [],
    )
    const by = Object.fromEntries(buckets.map((bucket) => [bucket.key, bucket]))
    expect(by.current).toMatchObject({ count: 1, total: 100 })
    expect(by.days_1_30).toMatchObject({ count: 1, total: 200 })
    expect(by.days_31_60).toMatchObject({ count: 1, total: 300 })
    expect(by.days_61_90).toMatchObject({ count: 1, total: 300 })
    expect(by.over_90).toMatchObject({ count: 1, total: 500 })
    expect(by.undated).toMatchObject({ count: 1, total: 600 })
    expect(buckets.reduce((sum, bucket) => sum + bucket.total, 0)).toBe(2000)
  })

  test("settled and draft invoices never appear in the aging report", () => {
    const settledInvoice = invoice({ status: "sent" }, 100)
    const draft = invoice({ status: "draft", dueDate: "2020-01-01" }, 100)
    const buckets = aging(
      [settledInvoice, draft],
      today,
      (id) => (id === settledInvoice.id ? [{ id: "p", paidOn: "2026-12-01", amount: 100, method: "card", note: "" }] : []),
    )
    expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(0)
  })
})

describe("dashboard page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: today })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test("is the home page, with an empty state before any invoice", async () => {
    await renderApp("/")
    expect(screen.getByRole("heading", { name: "Dashboard" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBe(
      "page",
    )
    expect(
      screen.getByText("No invoices yet. Your figures show up here once you create one."),
    ).toBeTruthy()
  })

  test("shows the figures for the most used currency, and switches currency", async () => {
    await seedWith({
      invoices: [
        invoice({ number: "INV-0001", issueDate: "2026-12-02", currency: "USD", toName: "Globex" }, 300),
        invoice({ number: "INV-0002", issueDate: "2026-11-02", currency: "USD", toName: "Initech" }, 100),
        invoice({ number: "INV-0003", issueDate: "2026-12-05", currency: "EUR", toName: "Hooli" }, 80),
      ],
    })
    const { user } = await renderApp("/")

    const hero = screen.getByRole("region", { name: "Invoiced in 2026" })
    expect(hero.textContent).toContain("$400.00")
    expect(
      screen.getByText("Figures count only USD invoices. 1 other currency is in this file."),
    ).toBeTruthy()
    const topCard = screen.getByRole("heading", { name: "Top clients" }).closest("section")!
    const top = within(within(topCard).getByRole("list"))
      .getAllByRole("listitem")
      .map((item) => item.textContent)
    expect(top).toEqual(["Globex$300.00", "Initech$100.00"])
    expect(screen.getByRole("img", { name: "Dec 2026: $300.00, 1 invoice" })).toBeTruthy()

    const result = await agent.act({
      steps: [{ ref: "Currency", action: "setValue", args: ["Euro (EUR)"] }],
    })
    expect(result.ok, result.error?.message).toBe(true)
    expect(screen.getByRole("region", { name: "Invoiced in 2026" }).textContent).toContain("€80.00")

    await user.click(screen.getByRole("button", { name: "Show table" }))
    const table = screen.getByRole("table", { name: "Invoiced per month in EUR" })
    const rows = within(table).getAllByRole("row")
    expect(rows).toHaveLength(13)
    expect(rows[12].textContent).toBe("Dec 20261€80.00")
  })

  test("lists recent invoices and what's coming due", async () => {
    await seedWith({
      invoices: [
        invoice(
          { number: "INV-0001", issueDate: "2026-12-01", dueDate: "2026-12-10", status: "sent" },
          10,
        ),
        invoice(
          { number: "INV-0002", issueDate: "2026-12-02", dueDate: "2027-01-05", status: "sent" },
          20,
        ),
      ],
    })
    await renderApp("/")

    const recent = screen.getByRole("table", { name: "Recent invoices" })
    expect(within(recent).getAllByRole("row")).toHaveLength(3)
    const due = screen.getByRole("table", { name: "Coming due" })
    expect(
      within(due)
        .getAllByRole("row")
        .slice(1)
        .map((row) => (row as HTMLTableRowElement).cells[0].textContent),
    ).toEqual(["INV-0002"])
    expect(within(due).getByRole("link", { name: "Open INV-0002" })).toBeTruthy()
  })

  test("shows an overdue banner above the tables when invoices are late", async () => {
    await seedWith({
      invoices: [
        invoice({
          number: "INV-0010",
          issueDate: "2026-10-01",
          dueDate: "2026-10-31",
          status: "sent",
          toName: "Late Pay",
        }, 120),
        invoice({
          number: "INV-0011",
          issueDate: "2026-12-02",
          dueDate: "2027-01-05",
          status: "sent",
        }, 20),
      ],
    })
    await renderApp("/")

    const banner = screen.getByRole("region", { name: "Overdue invoices" })
    expect(banner.textContent).toContain("1 unpaid invoice past due, totaling $120.00")

    const due = screen.getByRole("table", { name: "Coming due" })
    expect(within(due).getAllByRole("row")).toHaveLength(2)
    const recent = screen.getByRole("table", { name: "Recent invoices" })
    expect(within(recent).getAllByRole("row").map((row) => row.textContent).join("")).toContain("INV-0010")
  })

  test("shows the aging report on the dashboard", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: today })
    await seedWith({
      invoices: [
        invoice(
          { number: "INV-0020", issueDate: "2026-09-01", dueDate: "2026-10-01", status: "sent" },
          250,
        ),
        invoice(
          { number: "INV-0021", issueDate: "2026-12-01", dueDate: "2027-01-01", status: "sent" },
          150,
        ),
      ],
    })
    try {
      await renderApp("/")
      const card = screen.getByRole("region", { name: "Aging report" })
      // Oct 1 is 80 days before Dec 20: one invoice in 61–90, one not due yet.
      expect(card.textContent).toContain("$250.00")
      expect(card.textContent).toContain("$150.00")
      expect(card.textContent).toContain("61–90 days late · 1 invoice")
      expect(card.textContent).toContain("Outstanding $400.00")
    } finally {
      vi.useRealTimers()
    }
  })

  test("orders recent invoices by issue date, newest first, not by insertion", async () => {
    await seedWith({
      invoices: [
        invoice({ number: "INV-0001", issueDate: "2026-12-01", dueDate: "2026-12-10" }, 10),
        invoice({ number: "INV-0002", issueDate: "2026-10-01", dueDate: "2026-10-31" }, 20),
        invoice({ number: "INV-0003", issueDate: "2026-12-20", dueDate: "2027-01-15" }, 30),
        invoice({ number: "INV-0004", issueDate: null, dueDate: null }, 40),
      ],
    })
    await renderApp("/")

    const recent = screen.getByRole("table", { name: "Recent invoices" })
    const numbers = within(recent)
      .getAllByRole("row")
      .slice(1)
      .map((row) => (row as HTMLTableRowElement).cells[0].textContent)
    expect(numbers).toEqual(["INV-0003", "INV-0001", "INV-0002", "INV-0004"])
  })
})
