import { allocate, divideRounded, formatMoney, minorToDecimal, parseDecimal, pow10 } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { transaction } from "../query.ts"
import type { Query } from "../store.ts"
import { addDays, check, find, isDate, ValidationError } from "./common.ts"
import {
  acceptQuote,
  addEvent,
  blankDraft,
  draftOf,
  getDocument,
  listDocuments,
  newLines,
  quoteAmounts,
  READS,
  saveDraft,
  termsDays,
  type DocumentDetails,
  type DocumentDraft,
  type DocumentListItem,
} from "./documents.ts"
import { getSetting } from "./settings.ts"

export type QuotePart =
  | { type: "all" }
  | { type: "percent"; value: string }
  | { type: "amount"; value: number }

export type QuoteProgress = {
  /** The quote's total before tax, and how much of it its issued and draft invoices take. */
  net: number
  invoiced: number
  drafted: number
  left: number
  /** Void ones too. */
  invoices: DocumentListItem[]
}

/** A new quote with one empty line and the client's defaults. Not saved. */
export function newQuote(
  db: Database,
  { party_id = null, today }: { party_id?: string | null; today: string }
): DocumentDraft {
  return {
    type: "quote",
    ...blankDraft(db, party_id),
    issue_date: today,
    expires_on: addDays(today, getSetting(db, "quote_valid_days")),
    notes: getSetting(db, "quote_notes") || null,
    terms: getSetting(db, "quote_terms") || null,
  }
}

function leftOf({ net, invoiced, drafted }: ReturnType<typeof quoteAmounts>) {
  return Math.max(0, net - invoiced - drafted)
}

const refuse = (field: string, message: string): never => {
  throw new ValidationError([{ field, message }])
}

/** The amount before tax a part comes to, refusing more than is left. */
function partAmount(
  quote: DocumentDetails,
  net: number,
  left: number,
  part: Exclude<QuotePart, { type: "all" }>
) {
  const over = `the ${formatMoney(left, quote.currency)} left of ${quote.number}; work beyond the quote goes on its own invoice`
  if (part.type === "amount") {
    if (!Number.isSafeInteger(part.value) || part.value <= 0) {
      refuse("part.value", "must be more than zero")
    }
    if (part.value > left) refuse("part.value", `is more than ${over}`)
    return part.value
  }
  if (part.type !== "percent") return refuse("part.type", "must be all, percent or amount")

  let percent
  try {
    percent = parseDecimal(part.value, "part.value")
  } catch (error) {
    return refuse("part.value", (error as Error).message.slice("part.value ".length))
  }
  const whole = 100n * pow10(percent.scale)
  if (percent.units === 0n || percent.units > whole) {
    refuse("part.value", "must be more than 0% and no more than 100%")
  }
  const exact = BigInt(net) * percent.units
  let amount = Number(divideRounded(exact, whole))
  // Less than a cent over is only rounding: the second half of an odd number of cents still fits.
  if (amount > left && left > 0 && exact < BigInt(left + 1) * whole) amount = left
  if (amount === 0) refuse("part.value", "comes to nothing")
  if (amount > left) {
    refuse("part.value", `comes to ${formatMoney(amount, quote.currency)}, more than ${over}`)
  }
  return amount
}

/** The invoice that invoicing this much of a quote would save. Not saved. */
export function quoteInvoice(
  db: Database,
  quote_id: string,
  part: QuotePart,
  today: string
): DocumentDraft {
  if (!isDate(today)) check([{ field: "today", message: "must be a date" }])
  const quote = getDocument(db, quote_id)
  if (!quote) throw new Error(`No document ${quote_id}`)
  if (quote.type !== "quote") refuse("quote_id", "isn't a quote")
  if (quote.status !== "issued" && quote.status !== "accepted") {
    refuse("quote_id", `is ${quote.status === "draft" ? "a draft" : quote.status}`)
  }
  const amounts = quoteAmounts(db, quote_id)
  const { party_id, currency, exchange_rate, po_number, discount, is_exempt, lines } = draftOf(quote)
  const invoice: DocumentDraft = {
    type: "invoice",
    party_id,
    source_document_id: quote_id,
    issue_date: today,
    due_date: addDays(today, termsDays(db, party_id ?? null)),
    currency,
    exchange_rate,
    po_number,
    is_exempt,
    notes: getSetting(db, "notes") || null,
    terms: getSetting(db, "terms") || null,
    lines: [],
  }
  if (part.type === "all") {
    if (amounts.invoiced || amounts.drafted) {
      refuse("part.type", `can't be everything: part of ${quote.number} is already invoiced`)
    }
    return { ...invoice, discount, lines: newLines(lines) }
  }

  const { net } = amounts
  const left = leftOf(amounts)
  if (left === 0) {
    refuse(
      "part.value",
      `can't be invoiced: nothing is left of ${quote.number}; work beyond the quote goes on its own invoice`
    )
  }
  const amount = partAmount(quote, net, left, part)
  const quoted = `${formatMoney(net, quote.currency)} quoted`
  const description =
    part.type === "percent" ? `${part.value.trim()}% of ${quoted}` : `Part of ${quoted}`
  const shares = allocate(amount, quote.lines.map((line) => line.net_amount))
  invoice.lines = quote.lines.flatMap((line, i) =>
    shares[i]
      ? [
          {
            id: crypto.randomUUID(),
            kind: line.kind,
            name: line.name,
            description,
            quantity: "1",
            unit_price: minorToDecimal(shares[i], quote.currency),
            tax_group_id: line.tax_group_id,
          },
        ]
      : []
  )
  return invoice
}

/** Saves the invoice as a draft and accepts the quote. Returns the invoice's id. */
export function invoiceQuote(
  db: Database,
  quote_id: string,
  part: QuotePart,
  today: string,
  actor = "local"
) {
  return transaction(db, () => {
    const draft = quoteInvoice(db, quote_id, part, today)
    if (find(db, "documents", quote_id)!.status === "issued") acceptQuote(db, quote_id, actor)
    const id = saveDraft(db, draft, actor)
    const quote = find(db, "documents", quote_id)!
    addEvent(db, quote, "invoiced", { invoice_id: id }, actor)
    const from = { quote_id, number: quote.number }
    addEvent(db, find(db, "documents", id)!, "created_from_quote", from, actor)
    return id
  })
}

export function getQuoteProgress(db: Database, quote_id: string): QuoteProgress | null {
  if (find(db, "documents", quote_id)?.type !== "quote") return null
  const amounts = quoteAmounts(db, quote_id)
  const invoices = listDocuments(db, { type: "invoice", sourceId: quote_id })
  return { ...amounts, left: leftOf(amounts), invoices }
}

export const quoteProgressQuery = (quote_id: string): Query<QuoteProgress | null> => ({
  key: `quoteProgress:${quote_id}`,
  areas: READS,
  daily: true,
  read: (db) => getQuoteProgress(db, quote_id),
})
