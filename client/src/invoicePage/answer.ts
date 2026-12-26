// What the page asks the server, and whether what comes back can be drawn.

import { readSentInvoice, type PublicInvoiceAnswer } from "@open-invoice/shared"

export type Loaded = { kind: "ready"; answer: PublicInvoiceAnswer } | { kind: "unavailable" } | { kind: "unreachable" }

export const tokenIn = (pathname: string) => /^\/i\/([A-Za-z0-9_-]{43})$/.exec(pathname)?.[1] ?? null

export const invoicePath = (token: string) => `/api/v1/public/invoices/${token}`

const amount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

// The invoice gets the same checks it got on the way in. The books' ID isn't sent here, so one stands in.
export function readAnswer(raw: unknown): PublicInvoiceAnswer | null {
  if (typeof raw !== "object" || raw === null) return null
  const { invoice, status, settled_outside, due, payment_link, report_to = null } = raw as Record<string, unknown>
  if (status !== "open" && status !== "void") return null
  if (!amount(settled_outside) || !amount(due)) return null
  if (payment_link !== null && typeof payment_link !== "string") return null
  // A server from before reports says nothing of them.
  if (report_to !== null && typeof report_to !== "string") return null
  if (typeof invoice !== "object" || invoice === null) return null
  const read = readSentInvoice({ ...invoice, books_id: "00000000-0000-0000-0000-000000000000" })
  if (!read.ok || due > read.invoice.total) return null
  const { books_id: _books, ...shown } = read.invoice
  return { invoice: shown, status, settled_outside, due, payment_link, report_to }
}

export async function loadInvoice(token: string): Promise<Loaded> {
  try {
    const response = await fetch(invoicePath(token), {
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    })
    if (response.status === 404) return { kind: "unavailable" }
    const answer = response.ok ? readAnswer(await response.json()) : null
    return answer ? { kind: "ready", answer } : { kind: "unreachable" }
  } catch {
    return { kind: "unreachable" }
  }
}
