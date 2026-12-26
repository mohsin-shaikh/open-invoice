// The invoice as it leaves the computer: what the paper prints, what's needed to add it up again, and
// nothing else. No DOM, Node or React here, so the app and the server can share it.

import { addDecimals, parseDecimal, unitsAtScale } from "../decimal.ts"
import { MoneyError } from "../errors.ts"
import { calculateTotals, type Discount, type DocumentTotals, type Tax } from "../totals.ts"

export const SENT_INVOICE_VERSION = 1

export const SENT_LINES_MAX = 500
export const SENT_TEXT_MAX = 5000
// Generous, since the books set no limit and an issued invoice can't be shortened.
export const SENT_NAME_MAX = 1000
export const SENT_LOGO_MAX_BYTES = 1024 * 1024
// The books set no limit on these two. These only bound the work a request can ask for.
const PARTS_MAX = 50
const EXEMPTIONS_MAX = 100

export type SentBusiness = {
  name: string
  legal_name: string | null
  email: string | null
  phone: string | null
  website: string | null
  tax_id: string | null
  tax_country: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  country_code: string | null
  accent_color: string | null
  layout: "classic" | "modern"
  paper_size: "letter" | "a4"
}

export type SentAddress = {
  line1: string | null
  line2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  country_code: string | null
}

export type SentClient = {
  name: string
  email: string | null
  phone: string | null
  /** Only when the business's country prints it. */
  tax_id: string | null
  contact: { name: string; email: string | null; phone: string | null } | null
  billing_address: SentAddress | null
  shipping_address: SentAddress | null
  /** Only those printed on this invoice. */
  exemptions: { state: string; certificate_number: string | null; expires_on: string | null }[]
}

export type SentLineTax = {
  /** Made for this invoice, not the books' own ID. */
  tax_rate_id: string | null
  name: string
  rate: string
  taxable_amount: number
  exempt_amount: number
  amount: number
}

export type SentLine = {
  id: string
  kind: "item" | "shipping"
  name: string
  description: string | null
  quantity: string
  unit_label: string | null
  unit_price: string
  discount_type: Discount["type"] | null
  discount_value: string | null
  /** Made for this invoice, not the books' own ID. */
  tax_group_id: string | null
  tax_name: string | null
  amount: number
  discount_amount: number
  document_discount_amount: number
  net_amount: number
  tax_amount: number
  /** In the order they print. */
  taxes: SentLineTax[]
}

export type SentInvoice = {
  version: typeof SENT_INVOICE_VERSION
  books_id: string
  document_id: string
  type: "invoice"
  currency: "USD"
  number: string
  issue_date: string
  due_date: string | null
  expires_on: string | null
  po_number: string | null
  discount_type: Discount["type"] | null
  discount_value: string | null
  is_exempt: boolean
  subtotal: number
  discount_total: number
  shipping_total: number
  taxable_total: number
  exempt_total: number
  nontaxable_total: number
  tax_total: number
  total: number
  notes: string | null
  terms: string | null
  organization_snapshot: SentBusiness
  party_snapshot: SentClient
  /** A data URL. */
  logo: string | null
  lines: SentLine[]
}

export type ReadSentInvoice =
  | { ok: true; invoice: SentInvoice }
  | { ok: false; reason: "version" }
  | { ok: false; reason: "invalid"; problem: string }

// A problem names the field and never its value, since the server may log it.
class Invalid extends Error {}

function fail(path: string, problem: string): never {
  throw new Invalid(`${path} ${problem}`)
}

type Read<T> = (value: unknown, path: string) => T

const at = (path: string, key: string) => (path ? `${path}.${key}` : key)

function object<T>(shape: { [K in keyof T]: Read<T[K]> }): Read<T> {
  const keys = Object.keys(shape) as (keyof T & string)[]
  return (value, path) => {
    const name = path || "The invoice"
    if (typeof value !== "object" || value === null) fail(name, "must be an object")
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) fail(name, "must be an object")
    // The unknown key isn't repeated: it's the sender's text.
    if (Reflect.ownKeys(value).some((key) => !(keys as PropertyKey[]).includes(key))) {
      fail(name, "has a field it doesn't use")
    }
    const read = {} as T
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) fail(at(path, key), "is missing")
      read[key] = shape[key]((value as Record<string, unknown>)[key], at(path, key))
    }
    return read
  }
}

function list<T>(item: Read<T>, max: number, min = 0): Read<T[]> {
  return (value, path) => {
    if (!Array.isArray(value)) fail(path, "must be a list")
    const { length } = value
    if (length < min) fail(path, "is empty")
    if (length > max) fail(path, "has too many entries")
    const read: T[] = []
    for (let i = 0; i < length; i++) read.push(item(value[i], `${path}[${i}]`))
    return read
  }
}

const orNull =
  <T>(read: Read<T>): Read<T | null> =>
  (value, path) =>
    value === null ? null : read(value, path)

const string =
  (max: number): Read<string> =>
  (value, path) => {
    if (typeof value !== "string") fail(path, "must be text")
    // Counted as characters, not UTF-16 units, but not before something far too long is turned away.
    if (value.length > 2 * max || Array.from(value).length > max) fail(path, "is too long")
    // A database can cut text at a NUL, and half a surrogate pair is no character.
    if (/\0|\p{Surrogate}/u.test(value)) fail(path, "has a character that can't be sent")
    return value
  }

const text = string(SENT_TEXT_MAX)
const name = string(SENT_NAME_MAX)
const optionalText = orNull(text)
const optionalName = orNull(name)

const filled: Read<string> = (value, path) => {
  const read = name(value, path)
  if (!read.trim()) fail(path, "is empty")
  return read
}

const oneOf =
  <T extends string | number>(...allowed: T[]): Read<T> =>
  (value, path) =>
    allowed.includes(value as T) ? (value as T) : fail(path, "isn't an allowed value")

const flag: Read<boolean> = (value, path) =>
  typeof value === "boolean" ? value : fail(path, "must be true or false")

const money: Read<number> = (value, path) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : fail(path, "must be a whole amount that isn't negative")

const decimal: Read<string> = (value, path) => {
  if (typeof value !== "string") fail(path, "must be text")
  try {
    parseDecimal(value, path)
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    fail(path, "isn't a number")
  }
  return value
}

const date: Read<string> = (value, path) => {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  if (!match) fail(path, "must be a date as YYYY-MM-DD")
  const [year, month, day] = match.slice(1).map(Number)
  const real = new Date(0)
  real.setUTCFullYear(year, month - 1, day)
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) {
    fail(path, "isn't a real day")
  }
  return match[0]
}

const uuid: Read<string> = (value, path) =>
  typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : fail(path, "must be a UUID")

const color: Read<string> = (value, path) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fail(path, "must be a color such as #2563eb")

/** The kind of picture these base64 bytes start as, whatever they're said to be. */
export function imageType(base64: string): "png" | "jpeg" | "webp" | null {
  let start: string
  try {
    start = atob(base64.slice(0, 16))
  } catch {
    return null
  }
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "png"
  if (start.startsWith("\xff\xd8\xff")) return "jpeg"
  if (start.startsWith("RIFF") && start.slice(8, 12) === "WEBP") return "webp"
  return null
}

// SVG is left out because it can hold a script.
const logo: Read<string> = (value, path) => {
  if (typeof value !== "string") fail(path, "must be text")
  const head = /^data:image\/(png|jpeg|webp);base64,/.exec(value.slice(0, 30))
  if (!head) fail(path, "must be a PNG, JPEG or WebP data URL")
  const data = value.slice(head[0].length)
  const tooLarge = "is larger than 1 MB"
  if (data.length > Math.ceil(SENT_LOGO_MAX_BYTES / 3) * 4) fail(path, tooLarge)
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail(path, "isn't base64")
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0
  if ((data.length / 4) * 3 - padding > SENT_LOGO_MAX_BYTES) fail(path, tooLarge)
  if (imageType(data) !== head[1]) fail(path, "isn't the kind of picture it says it is")
  return value
}

const address = object<SentAddress>({
  line1: optionalText,
  line2: optionalText,
  city: optionalText,
  state: optionalText,
  postal_code: optionalText,
  country_code: optionalText,
})

const business = object<SentBusiness>({
  name,
  legal_name: optionalName,
  email: optionalText,
  phone: optionalText,
  website: optionalText,
  tax_id: optionalText,
  tax_country: optionalText,
  address_line1: optionalText,
  address_line2: optionalText,
  city: optionalText,
  state: optionalText,
  postal_code: optionalText,
  country_code: optionalText,
  accent_color: orNull(color),
  layout: oneOf("classic", "modern"),
  paper_size: oneOf("letter", "a4"),
})

const client = object<SentClient>({
  name,
  email: optionalText,
  phone: optionalText,
  tax_id: optionalText,
  contact: orNull(object<NonNullable<SentClient["contact"]>>({ name, email: optionalText, phone: optionalText })),
  billing_address: orNull(address),
  shipping_address: orNull(address),
  exemptions: list(
    object<SentClient["exemptions"][number]>({
      state: text,
      certificate_number: optionalText,
      expires_on: orNull(date),
    }),
    EXEMPTIONS_MAX
  ),
})

const lineTax = object<SentLineTax>({
  tax_rate_id: optionalName,
  name,
  rate: decimal,
  taxable_amount: money,
  exempt_amount: money,
  amount: money,
})

const line = object<SentLine>({
  id: filled,
  kind: oneOf("item", "shipping"),
  name,
  description: optionalText,
  quantity: decimal,
  unit_label: optionalText,
  unit_price: decimal,
  discount_type: orNull(oneOf("percent", "fixed")),
  discount_value: orNull(decimal),
  tax_group_id: optionalName,
  tax_name: optionalName,
  amount: money,
  discount_amount: money,
  document_discount_amount: money,
  net_amount: money,
  tax_amount: money,
  taxes: list(lineTax, PARTS_MAX),
})

const invoice = object<SentInvoice>({
  version: oneOf(SENT_INVOICE_VERSION),
  books_id: uuid,
  document_id: uuid,
  type: oneOf("invoice"),
  currency: oneOf("USD"),
  number: filled,
  issue_date: date,
  due_date: orNull(date),
  expires_on: orNull(date),
  po_number: optionalText,
  discount_type: orNull(oneOf("percent", "fixed")),
  discount_value: orNull(decimal),
  is_exempt: flag,
  subtotal: money,
  discount_total: money,
  shipping_total: money,
  taxable_total: money,
  exempt_total: money,
  nontaxable_total: money,
  tax_total: money,
  total: money,
  notes: optionalText,
  terms: optionalText,
  organization_snapshot: business,
  party_snapshot: client,
  logo: orNull(logo),
  lines: list(line, SENT_LINES_MAX, 1),
})

const discountOf = (type: Discount["type"] | null, value: string | null): Discount | null =>
  type && value ? { type, value } : null

type Group = {
  id: string
  name: string | null
  /** As the first of its lines lists them. */
  parts: { key: string; name: string; rate: string; total: bigint }[]
  /** Each line's taxes by part, for comparing. */
  lines: Map<number, Map<string, SentLineTax>>
}

// A line's taxes by the part they are of. Lines and rates are matched the way the paper matches them,
// and two rates that look alike are told apart by which comes first.
function byPart(taxes: SentLineTax[]) {
  const found = new Map<string, SentLineTax>()
  for (const tax of taxes) {
    const base = JSON.stringify(tax.tax_rate_id ?? `${tax.name} ${tax.rate}`)
    let n = 0
    while (found.has(`${base}${n}`)) n++
    found.set(`${base}${n}`, tax)
  }
  return found
}

function taxGroups(lines: SentLine[]) {
  const groups = new Map<string, Group>()
  const of: (Group | null)[] = lines.map((line, i) => {
    const path = `lines[${i}]`
    if (!line.taxes.length) {
      if (line.tax_group_id !== null || line.tax_name !== null) fail(`${path}.taxes`, "is empty")
      return null
    }
    const key = line.tax_group_id ?? line.tax_name ?? line.taxes.map((tax) => tax.name).join()
    const taxes = byPart(line.taxes)
    let group = groups.get(key)
    if (!group) {
      const parts = [...taxes].map(([key, { name, rate }]) => ({ key, name, rate, total: 0n }))
      groups.set(key, (group = { id: `tax-${groups.size}`, name: line.tax_name, parts, lines: new Map() }))
    }
    if (line.tax_name !== group.name || taxes.size !== group.parts.length) {
      fail(`${path}.taxes`, "differs from another line with the same tax")
    }
    for (const part of group.parts) {
      const tax = taxes.get(part.key)
      if (!tax || tax.name !== part.name || tax.rate !== part.rate) {
        fail(`${path}.taxes`, "differs from another line with the same tax")
      }
      part.total += BigInt(tax.amount)
    }
    group.lines.set(i, taxes)
    return group
  })
  return of
}

// The books don't store the order a tax's rates were added up in, and it decides who got an odd cent.
// Putting first those that got more than their exact share gives that order back.
function calculationTax({ id, name, parts }: Group): Tax {
  const rates = parts.map((part) => parseDecimal(part.rate, "rate"))
  const combined = rates.reduce(addDecimals)
  const amount = parts.reduce((sum, part) => sum + part.total, 0n)
  const surplus = parts.map(
    (part, i) => part.total * combined.units - amount * unitsAtScale(rates[i], combined.scale)
  )
  const order = parts
    .map((_, i) => i)
    .sort((a, b) => (surplus[a] === surplus[b] ? 0 : surplus[a] > surplus[b] ? -1 : 1))
  return {
    id,
    name: name ?? "",
    parts: order.map((i) => ({ id: parts[i].key, name: parts[i].name, rate: parts[i].rate })),
  }
}

function same(path: string, sent: number, worked: number) {
  if (sent !== worked) fail(path, "doesn't add up")
}

function checkTotals(sent: SentInvoice) {
  const groups = taxGroups(sent.lines)
  const taxes = new Map(groups.filter((group) => group !== null).map((group) => [group, calculationTax(group)]))
  let totals: DocumentTotals
  try {
    totals = calculateTotals({
      currency: sent.currency,
      exempt: sent.is_exempt,
      discount: discountOf(sent.discount_type, sent.discount_value),
      lines: sent.lines.map((line, i) => ({
        id: line.id,
        kind: line.kind,
        quantity: line.quantity,
        unitPrice: line.unit_price,
        discount: discountOf(line.discount_type, line.discount_value),
        tax: groups[i] ? taxes.get(groups[i])! : null,
      })),
    })
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    fail(error.field.replace("unitPrice", "unit_price"), "can't be calculated")
  }

  sent.lines.forEach((line, i) => {
    const worked = totals.lines[i]
    const path = `lines[${i}]`
    same(`${path}.amount`, line.amount, worked.amount)
    same(`${path}.discount_amount`, line.discount_amount, worked.discount)
    same(`${path}.document_discount_amount`, line.document_discount_amount, worked.documentDiscount)
    same(`${path}.net_amount`, line.net_amount, worked.net)
    same(`${path}.tax_amount`, line.tax_amount, worked.tax)
    const own = groups[i]?.lines.get(i)
    const keys = own ? [...own.keys()] : []
    for (const part of worked.taxParts) {
      const tax = own!.get(part.partId)!
      const where = `${path}.taxes[${keys.indexOf(part.partId)}]`
      same(`${where}.taxable_amount`, tax.taxable_amount, part.taxable)
      same(`${where}.exempt_amount`, tax.exempt_amount, part.exempt)
      same(`${where}.amount`, tax.amount, part.amount)
    }
  })
  same("subtotal", sent.subtotal, totals.subtotal)
  same("discount_total", sent.discount_total, totals.discountTotal)
  same("shipping_total", sent.shipping_total, totals.shippingTotal)
  same("taxable_total", sent.taxable_total, totals.taxableTotal)
  same("exempt_total", sent.exempt_total, totals.exemptTotal)
  same("nontaxable_total", sent.nontaxable_total, totals.nontaxableTotal)
  same("tax_total", sent.tax_total, totals.taxTotal)
  same("total", sent.total, totals.total)
}

const invalid = (problem: string) => ({ ok: false as const, reason: "invalid" as const, problem })

/** A copy of the invoice with every field checked and every amount worked out again. Never throws. */
export function readSentInvoice(raw: unknown): ReadSentInvoice {
  try {
    if (typeof raw === "object" && raw !== null) {
      const { version } = raw as { version?: unknown }
      if (typeof version === "number" && version !== SENT_INVOICE_VERSION) return { ok: false, reason: "version" }
    }
    const read = invoice(raw, "")
    const ids = new Set<string>()
    read.lines.forEach(({ id }, i) => {
      if (ids.has(id)) fail(`lines[${i}].id`, "is used twice")
      ids.add(id)
    })
    checkTotals(read)
    return { ok: true, invoice: read }
  } catch (error) {
    // Anything else thrown may carry the input's own words.
    return invalid(error instanceof Invalid ? error.message : "The invoice can't be read")
  }
}

// Exact hosts. Anyone can have a shop under some of these domains, such as *.square.site.
const PAYMENT_HOSTS: readonly string[] = [
  "buy.stripe.com",
  "invoice.stripe.com",
  "square.link",
  "checkout.square.site",
  "paypal.me",
  "paypal.com",
  "www.paypal.com",
  "venmo.com",
  "www.venmo.com",
  "account.venmo.com",
]

const PAYMENT_LINK_MAX = 2000

/** The link to put behind the Pay button, or null if it isn't one to a payment provider. */
export function readPaymentLink(text: unknown): string | null {
  if (typeof text !== "string") return null
  const link = text.trim()
  if (link.length > PAYMENT_LINK_MAX || /[\s\p{Cc}\\]/u.test(link)) return null
  // Read from the text itself: the URL parser would quietly drop a port 443 or rewrite odd letters.
  // Only a plain ASCII host may sit between "//" and the path, so no user name, password or port.
  const host = /^https:\/\/([a-z0-9.-]+)(?=[/?#]|$)/i.exec(link)?.[1].toLowerCase()
  if (!host || !PAYMENT_HOSTS.includes(host)) return null
  try {
    const url = new URL(link)
    return url.hostname === host && !url.port && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}
