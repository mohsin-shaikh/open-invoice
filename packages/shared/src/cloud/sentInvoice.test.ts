import { describe, expect, test } from "vitest"
import {
  calculateTotals,
  readPaymentLink,
  readSentInvoice,
  SENT_INVOICE_VERSION,
  type SentInvoice,
  type Tax,
} from "../index.ts"

const PNG = "data:image/png;base64,iVBORw0KGgo="

const tax: Tax = {
  id: "g1",
  name: "Austin",
  parts: [
    { id: "r1", name: "State", rate: "6.25" },
    { id: "r2", name: "City", rate: "2" },
  ],
}

function sample(): SentInvoice {
  const inputs = [
    { id: "a", kind: "item" as const, quantity: "2", unitPrice: "100", discount: { type: "percent" as const, value: "10" }, tax },
    { id: "b", kind: "shipping" as const, quantity: "1", unitPrice: "15", discount: null, tax: null },
  ]
  const discount = { type: "fixed" as const, value: "5" }
  const totals = calculateTotals({ currency: "USD", exempt: false, discount, lines: inputs })
  const address = { line1: "1 Main St", line2: null, city: "Austin", state: "TX", postal_code: "78701", country_code: "US" }
  return {
    version: SENT_INVOICE_VERSION,
    books_id: "3f2b8c1e-1111-4222-8333-944445555666",
    document_id: "3f2b8c1e-aaaa-4bbb-8ccc-9ddddeeeefff",
    type: "invoice",
    currency: "USD",
    number: "INV-0001",
    issue_date: "2026-03-01",
    due_date: "2026-03-31",
    expires_on: null,
    po_number: null,
    discount_type: discount.type,
    discount_value: discount.value,
    is_exempt: false,
    subtotal: totals.subtotal,
    discount_total: totals.discountTotal,
    shipping_total: totals.shippingTotal,
    taxable_total: totals.taxableTotal,
    exempt_total: totals.exemptTotal,
    nontaxable_total: totals.nontaxableTotal,
    tax_total: totals.taxTotal,
    total: totals.total,
    notes: "Thanks",
    terms: null,
    organization_snapshot: {
      name: "Acme",
      legal_name: null,
      email: null,
      phone: null,
      website: null,
      tax_id: null,
      tax_country: "US",
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      postal_code: null,
      country_code: null,
      accent_color: "#2563eb",
      layout: "classic",
      paper_size: "letter",
    },
    party_snapshot: {
      name: "Globex",
      email: "ap@globex.test",
      phone: null,
      tax_id: null,
      contact: { name: "Hank", email: null, phone: null },
      billing_address: address,
      shipping_address: null,
      exemptions: [{ state: "TX", certificate_number: "E-1", expires_on: "2027-01-01" }],
    },
    logo: PNG,
    lines: totals.lines.map((line, i) => ({
      id: line.id,
      kind: inputs[i].kind,
      name: "Work",
      description: null,
      quantity: inputs[i].quantity,
      unit_label: null,
      unit_price: inputs[i].unitPrice,
      discount_type: inputs[i].discount?.type ?? null,
      discount_value: inputs[i].discount?.value ?? null,
      tax_group_id: inputs[i].tax?.id ?? null,
      tax_name: inputs[i].tax?.name ?? null,
      amount: line.amount,
      discount_amount: line.discount,
      document_discount_amount: line.documentDiscount,
      net_amount: line.net,
      tax_amount: line.tax,
      taxes: line.taxParts.map((part) => {
        const rate = tax.parts.find(({ id }) => id === part.partId)!
        return {
          tax_rate_id: rate.id,
          name: rate.name,
          rate: rate.rate,
          taxable_amount: part.taxable,
          exempt_amount: part.exempt,
          amount: part.amount,
        }
      }),
    })),
  }
}

type Path = (string | number)[]

// Every object and every value in the invoice, by where it is.
function walk(value: unknown, path: Path = []): { path: Path; value: unknown }[] {
  const own = [{ path, value }]
  if (typeof value !== "object" || value === null) return own
  const entries = Array.isArray(value) ? value.map((v, i) => [i, v] as const) : Object.entries(value)
  return own.concat(entries.flatMap(([key, child]) => walk(child, [...path, key])))
}

const nameOf = (path: Path) =>
  path.map((key, i) => (typeof key === "number" ? `[${key}]` : i ? `.${key}` : key)).join("")

function changed(path: Path, change: (parent: any, key: string | number) => void) {
  const invoice = sample()
  let parent: any = invoice
  for (const key of path.slice(0, -1)) parent = parent[key]
  change(parent, path.at(-1)!)
  return invoice
}

const set = (path: Path, value: unknown) => changed(path, (parent, key) => (parent[key] = value))

function problem(raw: unknown) {
  const read = readSentInvoice(raw)
  if (read.ok || read.reason !== "invalid") throw new Error("wasn't refused as invalid")
  return read.problem
}

describe("readSentInvoice", () => {
  test("reads a good invoice, through JSON too, and gives a copy", () => {
    const invoice = sample()
    const read = readSentInvoice(JSON.parse(JSON.stringify(invoice)))
    expect(read).toEqual({ ok: true, invoice })
    const again = readSentInvoice(invoice)
    expect(again.ok && again.invoice.lines[0]).not.toBe(invoice.lines[0])
  })

  test("another version is told apart", () => {
    expect(readSentInvoice({ ...sample(), version: 2 })).toEqual({ ok: false, reason: "version" })
    expect(readSentInvoice({ version: 0 })).toEqual({ ok: false, reason: "version" })
    expect(problem({ ...sample(), version: "1" })).toContain("version")
  })

  test("a field it doesn't know is refused at every depth", () => {
    const objects = walk(sample()).filter(({ value }) => value && typeof value === "object" && !Array.isArray(value))
    expect(objects.length).toBeGreaterThan(8)
    for (const { path } of objects) {
      const invoice = sample()
      let target: any = invoice
      for (const key of path) target = target[key]
      target.secret_key = "secret-value"
      const found = problem(invoice)
      expect(found).toBe(`${nameOf(path) || "The invoice"} has a field it doesn't use`)
    }
  })

  test("every field must be there and of its kind, and a problem never holds a value", () => {
    // The version has its own answer, above.
    for (const { path, value } of walk(sample()).filter(({ path }) => path.length && path[0] !== "version")) {
      for (const wrong of [undefined, { marker: "secret-value" }, Symbol("secret-value"), 0.5]) {
        const found = problem(set(path, wrong))
        expect(found).not.toContain("secret-value")
        expect(found).toContain(String(path[0]))
      }
      if (typeof path.at(-1) === "string" && value !== null) {
        expect(problem(changed(path, (parent, key) => delete parent[key]))).toContain("is missing")
      }
    }
  })

  test.each([
    [["lines", 0, "amount"], 20001],
    [["lines", 0, "discount_amount"], 0],
    [["lines", 1, "document_discount_amount"], 1],
    [["lines", 0, "net_amount"], 1],
    [["lines", 0, "tax_amount"], 0],
    [["lines", 0, "taxes", 0, "amount"], 1],
    [["lines", 0, "taxes", 1, "taxable_amount"], 1],
    [["lines", 0, "taxes", 0, "exempt_amount"], 1],
    [["subtotal"], 1],
    [["discount_total"], 0],
    [["shipping_total"], 0],
    [["taxable_total"], 0],
    [["exempt_total"], 1],
    [["nontaxable_total"], 0],
    [["tax_total"], 0],
    [["total"], 1],
  ] as [Path, number][])("refuses an amount that doesn't add up: %j", (path, value) => {
    expect(problem(set(path, value))).toBe(`${nameOf(path)} doesn't add up`)
  })

  test("refuses a cent moved from one rate to another where no tie allows it", () => {
    const invoice = sample()
    invoice.lines[0].taxes[0].amount += 1
    invoice.lines[0].taxes[1].amount -= 1
    expect(problem(invoice)).toContain("doesn't add up")
  })

  test("refuses bad dates, IDs, colors, looks, currencies and types", () => {
    for (const value of ["2026-02-30", "2026-13-01", "2026-1-1", "2026-03-01T00:00", "", 20260301]) {
      expect(problem(set(["issue_date"], value))).toContain("issue_date")
      expect(problem(set(["party_snapshot", "exemptions", 0, "expires_on"], value))).toContain("expires_on")
    }
    for (const [path, value] of [
      [["books_id"], "org"],
      [["document_id"], "3f2b8c1e-aaaa-4bbb-8ccc-9ddddeeeefff\n"],
      [["currency"], "EUR"],
      [["type"], "quote"],
      [["number"], " "],
      [["organization_snapshot", "accent_color"], "red"],
      [["organization_snapshot", "accent_color"], "#fff;x:y"],
      [["organization_snapshot", "layout"], "fancy"],
      [["organization_snapshot", "paper_size"], "a3"],
      [["total"], -1],
      [["total"], Number.MAX_SAFE_INTEGER + 1],
      [["total"], Infinity],
      [["total"], "1"],
      [["is_exempt"], 0],
      [["lines", 0, "quantity"], "-1"],
      [["lines", 0, "quantity"], "1e3"],
      [["lines", 0, "unit_price"], "9".repeat(41)],
      [["lines", 0, "unit_price"], "9".repeat(30)],
      [["lines", 0, "discount_value"], "101"],
      [["lines", 1, "id"], "a"],
      [["lines", 1, "tax_name"], "Austin"],
      [["lines"], []],
    ] as [Path, unknown][]) {
      expect(problem(set(path, value))).not.toBe("")
    }
  })

  test("holds texts, names and lines to their limits", () => {
    const ok = (invoice: SentInvoice) => readSentInvoice(invoice).ok
    expect(ok(set(["notes"], "x".repeat(5000)))).toBe(true)
    expect(ok(set(["notes"], "😀".repeat(5000)))).toBe(true)
    expect(problem(set(["notes"], "x".repeat(5001)))).toBe("notes is too long")
    expect(ok(set(["lines", 0, "name"], "x".repeat(1000)))).toBe(true)
    expect(problem(set(["lines", 0, "name"], "x".repeat(1001)))).toBe("lines[0].name is too long")
    expect(problem(set(["party_snapshot", "name"], "x".repeat(1001)))).toContain("too long")
    expect(problem(set(["notes"], "a\0b"))).toBe("notes has a character that can't be sent")
    expect(problem(set(["notes"], "a\ud83d"))).toBe("notes has a character that can't be sent")
    const many = sample()
    many.lines = Array.from({ length: 501 }, (_, i) => ({ ...many.lines[1], id: String(i) }))
    expect(problem(many)).toBe("lines has too many entries")
  })

  test("takes a PNG, JPEG or WebP logo of up to 1 MB that is what it says", () => {
    const url = (type: string, bytes: number[], size = bytes.length) => {
      const data = new Uint8Array(size)
      data.set(bytes)
      let binary = ""
      for (const byte of data) binary += String.fromCharCode(byte)
      return `data:image/${type};base64,${btoa(binary)}`
    }
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const webp = [0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]
    for (const good of [null, url("jpeg", [0xff, 0xd8, 0xff, 0xe0]), url("webp", webp), url("png", png, 1024 * 1024)]) {
      expect(readSentInvoice(set(["logo"], good)).ok).toBe(true)
    }
    for (const bad of [
      url("png", png, 1024 * 1024 + 1),
      url("jpeg", png),
      url("png", [0x47, 0x49, 0x46]),
      url("gif", [0x47, 0x49, 0x46]),
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:image/png;base64,",
      "data:image/png;base64,iVBORw0KGgo",
      "data:image/png;base64,iVBORw0K Ggo=",
      'data:image/png;base64,iVBORw0KGgo=" onerror="x',
      "https://example.com/logo.png",
    ]) {
      expect(problem(set(["logo"], bad))).toContain("logo")
    }
  })

  test("never throws, whatever it's given", () => {
    const thrower = Object.defineProperty({}, "version", {
      enumerable: true,
      get: () => {
        throw new Error("secret-value")
      },
    })
    const revoked = Proxy.revocable({}, {})
    revoked.revoke()
    class Invoice {}
    const inherited = Object.create(sample())
    const polluted = JSON.parse(JSON.stringify(sample()).replace("{", '{"__proto__":{"x":1},'))
    for (const raw of [null, undefined, 1, "x", [], {}, new Invoice(), inherited, polluted, thrower, revoked.proxy]) {
      expect(problem(raw)).not.toContain("secret-value")
    }
    expect(problem(set(["lines"], new Array(3)))).toContain("lines[0]")
  })
})

describe("readPaymentLink", () => {
  test.each([
    "https://buy.stripe.com/test_abc",
    "https://invoice.stripe.com/i/acct_1/live_abc",
    "https://square.link/u/abc",
    "https://checkout.square.site/merchant/ML1/checkout/abc",
    "https://paypal.me/acme/25",
    "https://paypal.com/paypalme/acme",
    "https://www.paypal.com/invoice/p/#INV2",
    "https://venmo.com/u/acme",
    "https://www.venmo.com/u/acme",
    "https://account.venmo.com/u/acme?txn=pay",
  ])("takes %s", (link) => {
    expect(readPaymentLink(` ${link} `)).toBe(link)
  })

  test("writes the scheme and host in small letters", () => {
    expect(readPaymentLink("HTTPS://Buy.Stripe.com/AbC")).toBe("https://buy.stripe.com/AbC")
  })

  test.each([
    "http://buy.stripe.com/a",
    "javascript:alert(1)",
    "javascript://buy.stripe.com/%0aalert(1)",
    "data:text/html,x",
    "//buy.stripe.com/a",
    "buy.stripe.com/a",
    "https:buy.stripe.com/a",
    "https:///buy.stripe.com/a",
    "https://user@buy.stripe.com/a",
    "https://user:pass@buy.stripe.com/a",
    "https://buy.stripe.com@evil.com/a",
    "https://buy.stripe.com:443/a",
    "https://buy.stripe.com:8443/a",
    "https://buy.stripe.com./a",
    "https://evil.com/buy.stripe.com",
    "https://buy.stripe.com.evil.com/a",
    "https://evilbuy.stripe.com/a",
    "https://stripe.com/a",
    "https://shop.square.site/a",
    "https://evil.checkout.square.site/a",
    "https://evil.paypal.me/a",
    "https://buy.stripe.com\\@evil.com/a",
    "https://evil.com\\@buy.stripe.com/a",
    "https://buy.stri\u0440e.com/a",
    "https://buy.ｓtripe.com/a",
    "https://buy%2Estripe.com/a",
    "https://buy.stripe.com/a b",
    "https://buy.stri\npe.com/a",
    "",
    `https://buy.stripe.com/${"a".repeat(3000)}`,
  ])("refuses %j", (link) => {
    expect(readPaymentLink(link)).toBeNull()
  })

  test("refuses what isn't text", () => {
    for (const value of [null, undefined, 1, {}, ["https://buy.stripe.com/a"]]) {
      expect(readPaymentLink(value)).toBeNull()
    }
  })
})
