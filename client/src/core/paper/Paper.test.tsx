import { COUNTRY_PACKS, countryPack, type CountryPack } from "@open-invoice/shared"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, onTestFinished, test } from "vitest"
import { business, client, documentOf, fixtures } from "./fixtures.ts"
import { Paper } from "./Paper.tsx"
import { PaperSheet } from "./PaperSheet.tsx"
import type { PaperLayout, PaperProps } from "./types.ts"

function show(props: PaperProps) {
  const view = render(<Paper {...props} />)
  const paper = view.container.querySelector("article")!
  return { ...view, paper, text: paper.textContent! }
}

const term = (label: string | RegExp) => screen.queryByText(label, { selector: "dt" })
const value = (label: string | RegExp) => term(label)?.nextElementSibling?.textContent

describe("content", () => {
  test("shows the business, the client, the facts and the lines", () => {
    const { paper, text } = show(fixtures.short)
    expect(screen.getByRole("article", { name: "Invoice INV-0042" })).toBe(paper)
    expect(screen.getByRole("heading", { level: 2, name: "Invoice" })).toBeTruthy()
    expect(screen.getByRole("img", { name: "Harbor & Pine Studio" })).toBeTruthy()
    for (const expected of ["418 Alder Street", "Portland, OR 97204", "EIN 12-3456789", "harborpine.example"]) {
      expect(text).toContain(expected)
    }
    expect(screen.getByRole("heading", { name: "Bill to" })).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Ship to" })).toBeTruthy()
    expect(text).toContain("Attn: Dana Reyes")
    expect(value("Invoice number")).toBe("INV-0042")
    expect(value("Issued")).toBe("Dec 1, 2026")
    expect(value("Due")).toBe("Dec 31, 2026")
    expect(value("PO number")).toBe("PO-7781")
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent)
    expect(headers).toEqual(["Description", "Qty", "Unit price", "Amount"])
    const row = screen.getByRole("row", { name: /Brand design/ })
    expect(row.textContent).toBe("Brand design12 hours$140.00$1,680.00")
    expect(value("Sales tax (8.25%)")).toBe("$138.60")
    expect(value("Total (USD)")).toBe("$1,836.60")
    expect(value("Balance due")).toBe("$1,836.60")
    expect(text).toContain("Thank you for your business.")
    expect(screen.getByRole("heading", { name: "Terms" })).toBeTruthy()
  })

  test("marks untaxed lines only when taxed and untaxed are mixed", () => {
    const mixed = show(fixtures.short)
    expect(screen.getByRole("row", { name: /Domain registration/ }).textContent).toContain("Not taxed")
    expect(screen.getByRole("row", { name: /Brand design/ }).textContent).not.toContain("Not taxed")
    mixed.unmount()
    expect(show(fixtures.partlyPaid).text).not.toMatch(/not tax/i)
  })

  test("leaves out what is empty", () => {
    const bare = documentOf({
      due: null,
      business: { name: "Solo" },
      client: { ...client, name: "Ann", email: null, phone: null, contact: null, billing_address: null, shipping_address: null },
      lines: [{ name: "Work", price: "10" }],
    })
    const { paper, text } = show({ document: bare })
    for (const label of ["Due", "PO number", "Valid until", "Discount", "Amount paid", "Credits", "Shipping"]) {
      expect(term(label)).toBeNull()
    }
    for (const name of ["Ship to", "Notes", "Terms", "Tax exempt", "From"]) {
      expect(screen.queryByRole("heading", { name })).toBeNull()
    }
    expect(screen.queryByRole("img")).toBeNull()
    expect(screen.getAllByRole("columnheader")).toHaveLength(4)
    expect(text).not.toMatch(/EIN|Attn|undefined|null|NaN|Void|taxed/)
    for (const element of paper.querySelectorAll("p, dt, dd, h3")) {
      expect(element.textContent!.trim()).not.toBe("")
    }
  })

  test.each(["classic", "modern"] as const)(
    "names the seller in the sender block beside a logo: %s",
    (layout) => {
      const document = documentOf({
        lines: [{ name: "Work", price: "1" }],
        business: { ...business, name: "Acme" },
        look: { layout },
      })
      const { unmount } = show({ document, logo: fixtures.short.logo })
      const sender = screen.getByRole("heading", { name: "From" }).parentElement!
      const first = sender.querySelector("p")!
      expect(first.textContent).toBe("Acme")
      expect(first.className).toBe("nx-paper-strong")
      expect(screen.getByRole("img", { name: "Acme" })).toBeTruthy()
      unmount()

      show({ document })
      expect(screen.getAllByText("Acme")).toHaveLength(1)
    },
  )

  test("a logo with nothing else still names the seller", () => {
    const document = documentOf({ business: { name: "Solo" }, lines: [{ name: "Work", price: "1" }] })
    show({ document, logo: fixtures.short.logo })
    expect(screen.getByRole("heading", { name: "From" }).parentElement!.textContent).toBe("FromSolo")
  })

  test.each([
    { state: "TX" },
    { country_code: "GB" },
    { state: "TX", country_code: "US" },
  ])("leaves out an address that is only %j", (address) => {
    const document = documentOf({
      business: { name: "Solo", ...address },
      lines: [{ name: "Work", price: "1" }],
    })
    show({ document })
    expect(screen.queryByRole("heading", { name: "From" })).toBeNull()
  })

  test("shows ship to only when it differs", () => {
    const same = { ...client, shipping_address: client.billing_address }
    show({ document: documentOf({ client: same, lines: [{ name: "Work", price: "1" }] }) })
    expect(screen.queryByRole("heading", { name: "Ship to" })).toBeNull()
  })

  test("shows each tax with its parts when there is more than one", () => {
    const { text } = show(fixtures.threePartTax)
    expect(value("Austin sales tax")).toBe("$293.03")
    expect(value("Texas (6.25%)")).toBe("$221.99")
    expect(value("Travis County (1%)")).toBe("$35.52")
    expect(value("City of Austin (1%)")).toBe("$35.52")
    expect(value("Freight")).toBe("$85.00")
    expect(text).not.toContain("Sales tax (8.25%)")
  })

  test("shows discounts and shipping, with amounts that add up", () => {
    show(fixtures.discounts)
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent)
    expect(headers).toContain("Discount")
    expect(screen.getByRole("row", { name: /Workshop/ }).textContent).toContain("−$150.00$1,650.00")
    expect(screen.getByRole("row", { name: /Materials/ }).textContent).toContain("25%$180.00")
    expect(value("Subtotal")).toBe("$2,130.00")
    expect(value("Discount (10%)")).toBe("−$213.00")
    expect(value(/^Shipping/)).toBe("$20.00")
  })

  test("shows an exempt note with the certificate, and no tax", () => {
    const { text } = show(fixtures.exempt)
    expect(screen.getByRole("heading", { name: "Tax exempt" })).toBeTruthy()
    expect(text).toContain("Certificate TX-EX-55102 (TX), expires Jun 30, 2028")
    expect(text).not.toContain("Austin sales tax")
    expect(value("Total (USD)")).toBe("$900.00")
  })

  test("never rounds a unit price", () => {
    const yen = show(fixtures.yen)
    expect(yen.text).toContain("¥12.5")
    expect(yen.text).toContain("¥48,000")
    expect(yen.text).not.toContain("¥48,000.")
    yen.unmount()
    const { text } = show(fixtures.longNames)
    expect(text).toContain("$0.000125")
    expect(text).toContain("$987,654.321")
    expect(text).toContain("1,234,567.125 cubic yards")
  })

  test("shows what was paid and credited", () => {
    show(fixtures.partlyPaid)
    expect(value("Amount paid")).toBe("−$500.00")
    expect(value("Credits")).toBe("−$25.00")
    expect(value("Balance due")).toBe("$1,275.00")
  })

  test("says clearly that a void document is void", () => {
    const { text } = show(fixtures.void)
    expect(text).toContain("Void This invoice has been cancelled.")
    expect(term("Balance due")).toBeNull()
  })

  test.each([
    ["quote", "Quote QUO-0007", "Prepared for", "Total (USD)"],
    ["creditNote", "Credit note CN-0003", "Credit to", "Credit total (USD)"],
    ["salesReceipt", "Sales receipt SR-0011", "Sold to", "Total (USD)"],
    ["purchaseOrder", "Purchase order PO-0004", "Supplier", "Total (USD)"],
  ])("titles and labels a %s", (key, name, to, total) => {
    show(fixtures[key])
    expect(screen.getByRole("article", { name })).toBeTruthy()
    expect(screen.getByRole("heading", { name: to })).toBeTruthy()
    expect(term(total)).toBeTruthy()
    expect(term("Balance due")).toBeNull()
  })

  test("shows a draft with what the caller passes", () => {
    const { paper, text } = show(fixtures.draft)
    expect(screen.getByRole("article", { name: "Draft invoice" })).toBe(paper)
    expect(value("Invoice number")).toBe("Draft")
    expect(text).toContain(business.name)
    expect(text).toContain("900 Congress Ave")
    expect(paper.style.getPropertyValue("--nx-paper-accent")).not.toBe("#00a3ff")
  })

  test("an issued document ignores what the caller passes", () => {
    const { paper, text } = show({
      document: documentOf({ lines: [{ name: "Work", price: "1" }] }),
      business: { name: "Renamed since" },
      client: { ...client, name: "Also renamed" },
      look: { layout: "modern", paper_size: "a4", accent_color: "#000000" },
    })
    expect(text).not.toMatch(/renamed/i)
    expect(paper.dataset.layout).toBe("classic")
    expect(paper.dataset.size).toBe("letter")
  })

  test("takes the look from an issued document's snapshot, and its choice of no logo", () => {
    const document = documentOf({
      lines: [{ name: "Work", price: "1" }],
      look: { layout: "modern", paper_size: "a4", accent_color: "#245c4f" },
    })
    Object.assign(document.organization_snapshot!, { logo_image_id: null })
    const { paper } = show({ document, logo: fixtures.short.logo })
    expect(paper.dataset).toMatchObject({ layout: "modern", size: "a4" })
    expect(paper.style.getPropertyValue("--nx-paper-accent")).toBe("#245c4f")
    expect(screen.queryByRole("img")).toBeNull()
  })

  test("the sheet holds the paper", () => {
    const { container } = render(<PaperSheet {...fixtures.short} />)
    expect(within(container).getByRole("article", { name: "Invoice INV-0042" })).toBeTruthy()
  })
})

describe("layouts", () => {
  const inLayout = (props: PaperProps, layout: PaperLayout): PaperProps => ({
    ...props,
    look: { ...props.look, layout },
    document: {
      ...props.document,
      organization_snapshot: props.document.organization_snapshot && {
        ...props.document.organization_snapshot,
        layout,
      },
    },
  })

  const pieces = (element: Element) => {
    const found: string[] = []
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) found.push(walk.currentNode.textContent!)
    return found.sort()
  }

  test.each(Object.keys(fixtures))("hold the same information: %s", (key) => {
    const classic = show(inLayout(fixtures[key], "classic"))
    const expected = pieces(classic.paper)
    expect(classic.paper.dataset.layout).toBe("classic")
    classic.unmount()
    const modern = show(inLayout(fixtures[key], "modern"))
    expect(modern.paper.dataset.layout).toBe("modern")
    expect(pieces(modern.paper)).toEqual(expected)
  })
})

test.each(["classic", "modern"] as const)(
  "a credit note names its invoice and asks for nothing, %s",
  (layout) => {
    const document = documentOf({
      type: "credit_note",
      number: "CN-0001",
      credited: 500,
      look: { layout },
      lines: [{ name: "Design", price: "20" }],
    })
    show({ document, source: "INV-0001" })
    expect(screen.getByRole("article", { name: "Credit note CN-0001" })).toBeTruthy()
    expect(value("Credit for")).toBe("INV-0001")
    expect(term("Due")).toBeNull()
    expect(value("Credit total (USD)")).toBe("$20.00")
    expect(value("Applied")).toBe("−$5.00")
    expect(value("Credit remaining")).toBe("$15.00")
  },
)

test("labels the business's tax ID by its tax country", () => {
  const document = documentOf({ business: { name: "Solo" }, client, lines: [{ name: "Work", price: "10" }] })
  const draft = { ...document, status: "draft" as const, organization_snapshot: null, party_snapshot: null }
  const sender = (tax_country: string | null) =>
    show({ document: draft, client, business: { name: "Solo", tax_id: "12-3456789", tax_country } })
  const known = sender("US")
  expect(known.text).toContain("EIN 12-3456789")
  known.unmount()
  expect(sender(null).text).toContain("Tax ID 12-3456789")
})

test("prints the client's tax ID only when the business's country pack says so", () => {
  const taxed = { ...client, tax_id: "98-7654321" }
  const issued = documentOf({ client: taxed, lines: [{ name: "Work", price: "10" }] })
  const us = show({ document: issued })
  expect(us.text).not.toContain("98-7654321")
  us.unmount()

  const packs = COUNTRY_PACKS as CountryPack[]
  packs.push({ ...countryPack("US"), code: "ZZ", prints_client_tax_id: true })
  onTestFinished(() => {
    packs.length = 1
  })
  const snapshot = { ...issued.organization_snapshot!, tax_country: "ZZ" }
  const abroad = show({ document: { ...issued, organization_snapshot: snapshot } })
  expect(abroad.text).toContain("Tax ID 98-7654321")
})
