import { allocateUnits } from "./allocate.ts"
import { minorDigits, toMinor } from "./currency.ts"
import {
  addDecimals,
  compareDecimals,
  divideRounded,
  multiplyDecimals,
  parseDecimal,
  pow10,
  toSafeNumber,
  unitsAtScale,
  type Decimal,
} from "./decimal.ts"
import { MoneyError } from "./errors.ts"

/** `value` is a percentage, or for a fixed discount an amount in major units such as "10.50". */
export type Discount = { type: "percent" | "fixed"; value: string }
export type TaxPart = { id: string; name: string; rate: string }
export type Tax = { id: string; name: string; parts: TaxPart[] }

export type LineInput = {
  id: string
  kind: "item" | "shipping"
  quantity: string
  unitPrice: string
  discount: Discount | null
  tax: Tax | null
}

export type DocumentInput = {
  currency: string
  lines: LineInput[]
  discount: Discount | null
  exempt: boolean
}

/** When the document is exempt, `exempt` holds what `taxable` would have, and both others are 0. */
export type LineTaxPartTotals = {
  taxId: string
  partId: string
  taxable: number
  exempt: number
  amount: number
}

export type LineTotals = {
  id: string
  amount: number
  discount: number
  documentDiscount: number
  net: number
  tax: number
  taxParts: LineTaxPartTotals[]
}

export type TaxPartTotals = { id: string; name: string; rate: string; amount: number }

export type TaxTotals = {
  id: string
  name: string
  taxable: number
  exempt: number
  amount: number
  parts: TaxPartTotals[]
}

/** Every amount is in the currency's smallest unit. */
export type DocumentTotals = {
  subtotal: number
  discountTotal: number
  shippingTotal: number
  taxableTotal: number
  exemptTotal: number
  nontaxableTotal: number
  taxTotal: number
  total: number
  lines: LineTotals[]
  taxes: TaxTotals[]
}

type ParsedTax = { tax: Tax; rates: Decimal[]; lines: number[] }

function sum(values: readonly bigint[]): bigint {
  return values.reduce((a, b) => a + b, 0n)
}

/** What a discount takes off `base`, never more than `base`. */
function discountOn(base: bigint, discount: Discount | null, currency: string, field: string): bigint {
  if (discount === null) return 0n
  if (discount.type === "fixed") {
    const fixed = BigInt(toMinor(discount.value, currency, `${field}.value`))
    return fixed < base ? fixed : base
  }
  if (discount.type !== "percent") throw new MoneyError(`${field}.type`, "must be percent or fixed")
  const percent = parseDecimal(discount.value, `${field}.value`)
  if (compareDecimals(percent, { units: 100n, scale: 0 }) > 0) {
    throw new MoneyError(`${field}.value`, "can't be more than 100%")
  }
  return divideRounded(base * percent.units, 100n * pow10(percent.scale))
}

/** Quantity × price in the currency's smallest unit, rounded once: a line's amount before discounts. */
export function lineAmount(quantity: string, unitPrice: string, currency: string, field = "line"): number {
  const exact = multiplyDecimals(
    parseDecimal(quantity, `${field}.quantity`),
    parseDecimal(unitPrice, `${field}.unitPrice`)
  )
  const amount = divideRounded(exact.units * pow10(minorDigits(currency)), pow10(exact.scale))
  return toSafeNumber(amount, `${field}.amount`)
}

function parseTax(tax: Tax, field: string): ParsedTax {
  if (tax.parts.length === 0) throw new MoneyError(`${field}.parts`, "is empty")
  if (new Set(tax.parts.map((part) => part.id)).size !== tax.parts.length) {
    throw new MoneyError(`${field}.parts`, "repeats a rate")
  }
  const rates = tax.parts.map((part, i) => parseDecimal(part.rate, `${field}.parts[${i}].rate`))
  return { tax, rates, lines: [] }
}

function sameTax(a: ParsedTax, b: ParsedTax): boolean {
  return (
    a.tax.name === b.tax.name &&
    a.tax.parts.length === b.tax.parts.length &&
    a.tax.parts.every(
      (part, i) =>
        part.id === b.tax.parts[i].id &&
        part.name === b.tax.parts[i].name &&
        compareDecimals(a.rates[i], b.rates[i]) === 0
    )
  )
}

export function calculateTotals(input: DocumentInput): DocumentTotals {
  const { currency } = input
  // Refused even with no lines to add up.
  minorDigits(currency)

  const taxes = new Map<string, ParsedTax>()
  const lines = input.lines.map((line, index) => {
    const field = `lines[${index}]`
    if (line.kind !== "item" && line.kind !== "shipping") {
      throw new MoneyError(`${field}.kind`, "must be item or shipping")
    }
    const amount = BigInt(lineAmount(line.quantity, line.unitPrice, currency, field))
    const discount = discountOn(amount, line.discount, currency, `${field}.discount`)
    if (line.tax !== null) {
      const parsed = parseTax(line.tax, `${field}.tax`)
      const known = taxes.get(line.tax.id)
      if (known && !sameTax(known, parsed)) {
        throw new MoneyError(`${field}.tax`, "differs from another line's tax with the same ID")
      }
      if (!known) taxes.set(line.tax.id, parsed)
      taxes.get(line.tax.id)!.lines.push(index)
    }
    return {
      id: line.id,
      kind: line.kind,
      taxed: line.tax !== null,
      amount,
      discount,
      documentDiscount: 0n,
      net: amount - discount,
      tax: 0n,
      taxParts: [] as LineTaxPartTotals[],
    }
  })

  const items = lines.filter((line) => line.kind === "item")
  const shipping = lines.filter((line) => line.kind === "shipping")
  const subtotal = sum(items.map((line) => line.net))
  const discountTotal = discountOn(subtotal, input.discount, currency, "discount")
  const shares = allocateUnits(
    discountTotal,
    items.map((line) => line.net),
    "discount"
  )
  items.forEach((line, i) => {
    line.documentDiscount = shares[i]
    line.net -= shares[i]
  })

  const shippingTotal = sum(shipping.map((line) => line.net))
  const netTotal = subtotal - discountTotal + shippingTotal
  toSafeNumber(subtotal, "subtotal")
  toSafeNumber(shippingTotal, "shippingTotal")
  toSafeNumber(netTotal, "total")

  const taxTotals: TaxTotals[] = []
  let taxTotal = 0n
  for (const { tax, rates, lines: indexes } of taxes.values()) {
    const taxed = indexes.map((index) => lines[index])
    const net = sum(taxed.map((line) => line.net))
    const taxable = input.exempt ? 0n : net
    const combined = rates.reduce(addDecimals)
    const amount = divideRounded(taxable * combined.units, 100n * pow10(combined.scale))
    taxTotal += amount
    const partAmounts = allocateUnits(
      amount,
      rates.map((rate) => unitsAtScale(rate, combined.scale)),
      `taxes.${tax.id}`
    )
    const parts = tax.parts.map((part, i) => {
      const perLine = allocateUnits(
        partAmounts[i],
        taxed.map((line) => line.net),
        `taxes.${tax.id}`
      )
      taxed.forEach((line, j) => {
        line.tax += perLine[j]
        line.taxParts.push({
          taxId: tax.id,
          partId: part.id,
          taxable: toSafeNumber(input.exempt ? 0n : line.net, "taxableTotal"),
          exempt: toSafeNumber(input.exempt ? line.net : 0n, "exemptTotal"),
          amount: toSafeNumber(perLine[j], "taxTotal"),
        })
      })
      return {
        id: part.id,
        name: part.name,
        rate: part.rate,
        amount: toSafeNumber(partAmounts[i], "taxTotal"),
      }
    })
    taxTotals.push({
      id: tax.id,
      name: tax.name,
      taxable: toSafeNumber(taxable, "taxableTotal"),
      exempt: toSafeNumber(net - taxable, "exemptTotal"),
      amount: toSafeNumber(amount, "taxTotal"),
      parts,
    })
  }

  const taxedNet = sum(lines.filter((line) => line.taxed).map((line) => line.net))
  return {
    subtotal: toSafeNumber(subtotal, "subtotal"),
    discountTotal: toSafeNumber(discountTotal, "discountTotal"),
    shippingTotal: toSafeNumber(shippingTotal, "shippingTotal"),
    taxableTotal: toSafeNumber(input.exempt ? 0n : taxedNet, "taxableTotal"),
    exemptTotal: toSafeNumber(input.exempt ? taxedNet : 0n, "exemptTotal"),
    nontaxableTotal: toSafeNumber(netTotal - taxedNet, "nontaxableTotal"),
    taxTotal: toSafeNumber(taxTotal, "taxTotal"),
    total: toSafeNumber(netTotal + taxTotal, "total"),
    lines: lines.map((line, index) => ({
      id: line.id,
      amount: toSafeNumber(line.amount, `lines[${index}].amount`),
      discount: toSafeNumber(line.discount, `lines[${index}].discount`),
      documentDiscount: toSafeNumber(line.documentDiscount, `lines[${index}].documentDiscount`),
      net: toSafeNumber(line.net, `lines[${index}].net`),
      tax: toSafeNumber(line.tax, `lines[${index}].tax`),
      taxParts: line.taxParts,
    })),
    taxes: taxTotals,
  }
}
