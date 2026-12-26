import { calculateTotals, PAPER_READY, readSentInvoice, type PublicInvoiceAnswer } from "@open-invoice/shared"
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InvoicePage } from "./InvoicePage.tsx"

const TOKEN = "a".repeat(43)
const PATH = `/api/v1/public/invoices/${TOKEN}`

function invoice() {
  const lines = [{ id: "a", kind: "item" as const, quantity: "2", unitPrice: "180", discount: null, tax: null }]
  const totals = calculateTotals({ currency: "USD", exempt: false, discount: null, lines })
  const read = readSentInvoice({
    version: 1,
    books_id: "3f2b8c1e-1111-4222-8333-944445555666",
    document_id: "3f2b8c1e-aaaa-4bbb-8ccc-9ddddeeeefff",
    type: "invoice",
    currency: "USD",
    number: "INV-1",
    issue_date: "2026-03-01",
    due_date: "2026-03-31",
    expires_on: null,
    po_number: null,
    discount_type: null,
    discount_value: null,
    is_exempt: false,
    subtotal: totals.subtotal,
    discount_total: 0,
    shipping_total: 0,
    taxable_total: totals.taxableTotal,
    exempt_total: totals.exemptTotal,
    nontaxable_total: totals.nontaxableTotal,
    tax_total: 0,
    total: totals.total,
    notes: null,
    terms: null,
    organization_snapshot: {
      name: "Acme",
      legal_name: null,
      email: null,
      phone: null,
      website: null,
      tax_id: null,
      tax_country: null,
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      postal_code: null,
      country_code: null,
      accent_color: null,
      layout: "classic",
      paper_size: "letter",
    },
    party_snapshot: {
      name: "Initech",
      email: null,
      phone: null,
      tax_id: null,
      contact: null,
      billing_address: null,
      shipping_address: null,
      exemptions: [],
    },
    logo: null,
    lines: [
      {
        id: "a",
        kind: "item",
        name: "Design",
        description: null,
        quantity: "2",
        unit_label: null,
        unit_price: "180",
        discount_type: null,
        discount_value: null,
        tax_group_id: null,
        tax_name: null,
        amount: totals.total,
        discount_amount: 0,
        document_discount_amount: 0,
        net_amount: totals.total,
        tax_amount: 0,
        taxes: [],
      },
    ],
  })
  if (!read.ok) throw new Error(JSON.stringify(read))
  const { books_id: _books, ...shown } = read.invoice
  return shown
}

const answer = (changes: Partial<PublicInvoiceAnswer> = {}): PublicInvoiceAnswer => ({
  invoice: invoice(),
  status: "open",
  settled_outside: 0,
  due: 36000,
  payment_link: "https://paypal.me/acme",
  report_to: null,
  ...changes,
})

let fetched: ReturnType<typeof vi.fn<typeof fetch>>
let visibility: DocumentVisibilityState

const answering = (body: unknown, status = 200) => fetched.mockImplementation(async () => Response.json(body, { status }))
const viewed = () => fetched.mock.calls.filter(([url]) => String(url).endsWith("/viewed"))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const show = (next: DocumentVisibilityState) =>
  act(async () => {
    visibility = next
    document.dispatchEvent(new Event("visibilitychange"))
  })

async function open(path = `/i/${TOKEN}`) {
  history.replaceState(null, "", path)
  const view = render(<InvoicePage />)
  await pass(0)
  return view
}

const status = () => screen.getByRole("status").textContent
const heading = () => screen.getByRole("heading", { level: 1 }).textContent

beforeEach(() => {
  vi.useFakeTimers()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
  fetched = vi.fn<typeof fetch>()
  vi.stubGlobal("fetch", fetched)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("an open invoice", () => {
  it("says what's due above the paper, and the paper agrees", async () => {
    answering(answer({ settled_outside: 1000, due: 35000 }))
    await open()
    expect(heading()).toBe("Invoice INV-1 from Acme")
    expect(document.title).toBe("Invoice INV-1 from Acme")
    expect(status()).toBe("$350.00 due")
    expect(screen.getByRole("main")).toBeTruthy()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    const paper = screen.getByRole("article").textContent
    expect(paper).toContain("Paid or credited−$10.00")
    expect(paper).toContain("Balance due$350.00")
    const pay = screen.getByRole("link", { name: "Pay with PayPal" })
    expect(pay.getAttribute("href")).toBe("https://paypal.me/acme")
    expect(pay.getAttribute("target")).toBe("_blank")
    expect(pay.getAttribute("rel")).toBe("noopener noreferrer")
    expect(document.body.textContent).toContain("If it asks, enter the amount, $350.00, and the invoice number, INV-1.")
    expect(fetched).toHaveBeenCalledWith(PATH, expect.objectContaining({ credentials: "omit" }))
  })

  it("has no Pay button without a link, or with one that isn't a payment provider's", async () => {
    for (const payment_link of [null, "javascript:alert(1)", "https://evil.example/pay"]) {
      answering(answer({ payment_link }))
      await open()
      expect(status()).toBe("$360.00 due")
      expect(screen.queryByRole("link")).toBeNull()
      cleanup()
    }
  })

  it("says when nothing is due, and offers no payment", async () => {
    answering(answer({ settled_outside: 36000, due: 0 }))
    await open()
    expect(status()).toBe("Nothing is due on this invoice.")
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.getByRole("article").textContent).toContain("Balance due$0.00")
  })

  it("says it's void, on the paper too, with no payment", async () => {
    answering(answer({ status: "void" }))
    await open()
    expect(status()).toContain("void")
    expect(screen.queryByRole("link")).toBeNull()
    const paper = screen.getByRole("article").textContent
    expect(paper).toContain("This invoice has been cancelled.")
    expect(paper).not.toContain("Balance due")
  })
})

describe("what can't be shown", () => {
  it("asks nothing for an address that holds no token", async () => {
    for (const path of ["/i/short", "/invoice.html", `/i/${TOKEN}x`]) {
      await open(path)
      expect(heading()).toBe("Invoice not available")
      expect(status()).toBe("This invoice isn't available. Ask the business that sent it for a new link.")
      cleanup()
    }
    expect(fetched).not.toHaveBeenCalled()
  })

  it("says the invoice isn't available on a 404", async () => {
    answering({ error: "not_found" }, 404)
    await open()
    expect(heading()).toBe("Invoice not available")
    await pass(5000)
    expect(viewed()).toEqual([])
  })

  it("says the server can't be reached for a failure or an answer it can't read, and tries again", async () => {
    const bad = [
      {},
      { ...answer(), invoice: { ...invoice(), total: 1 } },
      { ...answer(), due: -1 },
      { ...answer(), status: "paid" },
      "<!doctype html>",
    ]
    for (const body of bad) {
      answering(body)
      await open()
      expect(status()).toContain("can't be reached")
      cleanup()
    }
    fetched.mockRejectedValue(new TypeError("offline"))
    await open()
    expect(status()).toContain("can't be reached")
    answering(answer())
    await act(async () => screen.getByRole("button", { name: "Try again" }).click())
    expect(status()).toBe("$360.00 due")
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))
  })

  it("shows nothing while a load is quick, and says it's loading when it isn't", async () => {
    fetched.mockImplementation(() => new Promise(() => {}))
    await open()
    expect(status()).toBe("")
    await pass(400)
    expect(status()).toBe("Loading the invoice…")
  })
})

describe("viewed", () => {
  it("is sent once, after two seconds on screen in all", async () => {
    answering(answer())
    await open()
    await pass(1500)
    await show("hidden")
    await pass(10_000)
    expect(viewed()).toEqual([])
    await show("visible")
    await pass(499)
    expect(viewed()).toEqual([])
    await pass(1)
    expect(viewed()).toEqual([[`${PATH}/viewed`, { method: "POST", credentials: "omit", keepalive: true }]])
    await show("hidden")
    await show("visible")
    await pass(10_000)
    expect(viewed()).toHaveLength(1)
    expect(localStorage.length + sessionStorage.length).toBe(0)
  })

  it("isn't sent for a page never seen, or with #preview, and a failure shows nothing", async () => {
    answering(answer())
    visibility = "hidden"
    await open()
    await pass(10_000)
    cleanup()
    visibility = "visible"
    await open(`/i/${TOKEN}#preview`)
    await pass(10_000)
    expect(viewed()).toEqual([])
    cleanup()
    await open()
    fetched.mockRejectedValue(new TypeError("offline"))
    await pass(2000)
    expect(viewed()).toHaveLength(1)
    expect(status()).toBe("$360.00 due")
  })
})

describe("printing to a PDF", () => {
  const paper = () => document.querySelector(PAPER_READY)

  it("is marked as drawn only once the invoice is there and its logo decoded", async () => {
    let decoded!: () => void
    HTMLImageElement.prototype.decode = () => new Promise<void>((resolve) => (decoded = resolve))
    answering(answer({ invoice: { ...invoice(), logo: "data:image/png;base64,iVBORw0KGgo=" } }))
    await open()
    expect(screen.getByRole("article")).toBeTruthy()
    expect(paper()).toBeNull()
    await act(async () => decoded())
    expect(paper()).not.toBeNull()
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode")
  })

  it("is never marked for a void invoice, or one that can't be shown", async () => {
    for (const [body, code] of [
      [answer({ status: "void" }), 200],
      [{ error: "not_found" }, 404],
      [{}, 500],
    ] as const) {
      answering(body, code)
      await open()
      expect(paper()).toBeNull()
      cleanup()
    }
  })
})

describe("reporting", () => {
  it("has a link only when the server takes reports, with the invoice's address in it", async () => {
    answering(answer())
    await open(`/i/${TOKEN}#preview`)
    expect(screen.queryByRole("link", { name: "Report this invoice" })).toBeNull()
    cleanup()
    answering(answer({ report_to: "abuse@example.com" }))
    await open(`/i/${TOKEN}#preview`)
    const href = screen.getByRole("link", { name: "Report this invoice" }).getAttribute("href")!
    expect(href).toMatch(/^mailto:abuse@example\.com\?subject=/)
    expect(decodeURIComponent(href)).toContain(`${location.origin}/i/${TOKEN}`)
    expect(href).not.toContain("preview")
  })

  it("takes an answer from a server that doesn't say", async () => {
    const { report_to: _report, ...older } = answer()
    answering(older)
    await open()
    expect(status()).toBe("$360.00 due")
  })
})
