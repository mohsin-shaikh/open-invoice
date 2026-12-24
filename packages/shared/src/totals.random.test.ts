import { expect, test } from "vitest"
import { calculateTotals, type Discount, type DocumentInput, type Tax } from "./index.ts"

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const random = mulberry32(20261222)
const int = (max: number) => Math.floor(random() * (max + 1))
const pick = <T>(values: T[]) => values[int(values.length - 1)]

function decimal(maxWhole: number, maxPlaces: number): string {
  const places = int(maxPlaces)
  const fraction = Array.from({ length: places }, () => int(9)).join("")
  return places ? `${int(maxWhole)}.${fraction}` : String(int(maxWhole))
}

const group = (id: string, rates: string[]): Tax => ({
  id,
  name: id,
  parts: rates.map((rate, i) => ({ id: `${id}-${i}`, name: `${id} ${i}`, rate })),
})

const taxes = [
  group("triple", ["6.25", "1", "1.5"]),
  group("single", ["8.875"]),
  group("double", ["4", "4.875"]),
  group("zero", ["0"]),
  group("mixed", ["0", "0.125", "7.3333"]),
]

function discount(): Discount | null {
  const kind = int(3)
  if (kind === 0) return { type: "percent", value: pick(["0", "100", "12.5", decimal(99, 3)]) }
  if (kind === 1) return { type: "fixed", value: decimal(int(1) ? 20 : 100000, 3) }
  return null
}

function randomDocument(): DocumentInput {
  return {
    currency: pick(["USD", "EUR", "JPY", "KWD"]),
    exempt: int(5) === 0,
    discount: discount(),
    lines: Array.from({ length: int(12) }, (_, i) => ({
      id: `line-${i}`,
      kind: int(6) === 0 ? "shipping" : "item",
      quantity: int(10) === 0 ? "0" : decimal(50, 3),
      unitPrice: decimal(int(3) === 0 ? 2 : 5000, 4),
      discount: discount(),
      tax: int(3) === 0 ? null : pick(taxes),
    })),
  }
}

// A second, string-based implementation of exact scaling and rounding to compare against.
function scaled(value: string, places: number): bigint {
  const [whole, fraction = ""] = value.split(".")
  return BigInt(whole + fraction.padEnd(places, "0"))
}

function roundedQuotient(n: bigint, d: bigint): number {
  return Number(n / d + ((n % d) * 2n >= d ? 1n : 0n))
}

const add = (values: number[]) => values.reduce((a, b) => a + b, 0)

function numbersIn(value: unknown): number[] {
  if (typeof value === "number") return [value]
  if (typeof value !== "object" || value === null) return []
  return Object.values(value).flatMap(numbersIn)
}

test("totals add up across 1000 random documents", () => {
  const seen = { taxed: 0, exempt: 0, shipping: 0, documentDiscount: 0, sharedTax: 0 }
  for (let n = 0; n < 1000; n++) {
    const input = randomDocument()
    const totals = calculateTotals(input)
    const scale = 10n ** BigInt({ USD: 2, EUR: 2, JPY: 0, KWD: 3 }[input.currency]!)

    expect(numbersIn(totals).every((v) => Number.isSafeInteger(v) && v >= 0)).toBe(true)
    expect(totals.total).toBe(
      totals.subtotal - totals.discountTotal + totals.shippingTotal + totals.taxTotal
    )
    expect(totals.taxableTotal + totals.exemptTotal + totals.nontaxableTotal).toBe(
      totals.subtotal - totals.discountTotal + totals.shippingTotal
    )

    totals.lines.forEach((line, i) => {
      const source = input.lines[i]
      const exact = scaled(source.quantity, 3) * scaled(source.unitPrice, 4) * scale
      expect(line.amount).toBe(roundedQuotient(exact, 10n ** 7n))
      expect(line.net).toBe(line.amount - line.discount - line.documentDiscount)
      expect(line.tax).toBe(add(line.taxParts.map((p) => p.amount)))
      if (source.kind === "shipping") expect(line.documentDiscount).toBe(0)
      const expectedParts = source.tax?.parts.map((p) => p.id) ?? []
      expect(line.taxParts.map((p) => p.partId)).toEqual(expectedParts)
      for (const part of line.taxParts) {
        expect([part.taxable, part.exempt]).toEqual(input.exempt ? [0, line.net] : [line.net, 0])
      }
    })

    const of = (kind: string) => totals.lines.filter((_, i) => input.lines[i].kind === kind)
    expect(totals.subtotal).toBe(add(of("item").map((l) => l.amount - l.discount)))
    expect(totals.discountTotal).toBe(add(totals.lines.map((l) => l.documentDiscount)))
    expect(totals.shippingTotal).toBe(add(of("shipping").map((l) => l.net)))
    const taxedNet = add(totals.lines.filter((_, i) => input.lines[i].tax).map((l) => l.net))
    expect([totals.taxableTotal, totals.exemptTotal]).toEqual(
      input.exempt ? [0, taxedNet] : [taxedNet, 0]
    )

    expect(totals.taxTotal).toBe(add(totals.lines.map((l) => l.tax)))
    expect(totals.taxTotal).toBe(add(totals.taxes.map((t) => t.amount)))
    const usedIds = input.lines.flatMap((l) => (l.tax ? [l.tax.id] : []))
    expect(totals.taxes.map((t) => t.id)).toEqual([...new Set(usedIds)])

    for (const tax of totals.taxes) {
      const lines = totals.lines.filter((_, i) => input.lines[i].tax?.id === tax.id)
      const combined = taxes
        .find((t) => t.id === tax.id)!
        .parts.reduce((total, part) => total + scaled(part.rate, 4), 0n)
      const net = add(lines.map((l) => l.net))
      expect([tax.taxable, tax.exempt]).toEqual(input.exempt ? [0, net] : [net, 0])
      expect(tax.amount).toBe(roundedQuotient(BigInt(tax.taxable) * combined, 1_000_000n))
      expect(tax.amount).toBe(add(tax.parts.map((p) => p.amount)))
      for (const part of tax.parts) {
        const shares = lines.flatMap((l) => l.taxParts.filter((p) => p.partId === part.id))
        expect(part.amount).toBe(add(shares.map((p) => p.amount)))
      }
      if (lines.length > 1) seen.sharedTax++
    }

    expect(totals.taxableTotal).toBe(add(totals.taxes.map((t) => t.taxable)))
    expect(totals.exemptTotal).toBe(add(totals.taxes.map((t) => t.exempt)))

    const charged = calculateTotals({ ...input, exempt: false })
    if (input.exempt) {
      expect(totals.taxes).toEqual(
        charged.taxes.map((tax) => ({
          ...tax,
          taxable: 0,
          exempt: tax.taxable,
          amount: 0,
          parts: tax.parts.map((part) => ({ ...part, amount: 0 })),
        }))
      )
      expect(totals.lines).toEqual(
        charged.lines.map((line) => ({
          ...line,
          tax: 0,
          taxParts: line.taxParts.map((p) => ({ ...p, taxable: 0, exempt: p.taxable, amount: 0 })),
        }))
      )
    }

    if (totals.taxTotal) seen.taxed++
    if (totals.exemptTotal) seen.exempt++
    if (totals.shippingTotal) seen.shipping++
    if (totals.discountTotal) seen.documentDiscount++
  }
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(50)
})
