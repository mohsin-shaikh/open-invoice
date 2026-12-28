// What the cloud's routes answer, for the server that writes it and the app that reads it.

import type { SentInvoice } from "./sentInvoice.ts"

/** `GET /status` */
export type CloudStatusAnswer = {
  on: boolean
  /** Who's signed in, or null. */
  email: string | null
  /** The signed-in account's business, or null when signed out. */
  business_id: string | null
}

/** `POST /code`: the same for every address, invited or not. */
export type CodeAnswer = {
  ok: true
  /** Only with this can the code that was sent be tried. */
  request: string
  /** Four letters, shown on the screen and in the email. */
  label: string
}

/** `PUT /invoices/:id` */
export type SendAnswer = {
  /** The link for the client. */
  url: string
  /** What's still to pay, in minor units. */
  due: number
}

/** `PUT /invoices/:id/settled` */
export type SettledAnswer = { due: number }

/** `POST /invoices/:id/link` */
export type LinkAnswer = { url: string }

/** `GET /api/v1/public/invoices/:token`: all the invoice page is told. */
export type PublicInvoiceAnswer = {
  invoice: Omit<SentInvoice, "books_id">
  status: "open" | "void"
  /** Paid or credited outside the cloud, in minor units. */
  settled_outside: number
  /** What's still to pay, in minor units. */
  due: number
  payment_link: string | null
  /** Where to report a false invoice, or null when the server takes no reports. */
  report_to: string | null
}

/** What the invoice page's paper has once it's drawn and can be printed. A void one never gets it. */
export const PAPER_READY = '.page-paper[data-ready="open"]'

/** A report of a false invoice, written in the reader's own email app. */
export function reportHref(to: string, link: string) {
  const address = encodeURIComponent(to).replace("%40", "@")
  const body = `I think this invoice is false:\n${link}\n\nWhy:\n`
  return `mailto:${address}?subject=${encodeURIComponent("Report this invoice")}&body=${encodeURIComponent(body)}`
}

/** Why an email didn't go. */
export type EmailFailure = Extract<
  CloudErrorCode,
  | "email_refused"
  | "email_unverified"
  | "email_limit"
  | "email_setup"
  | "email_failed"
  | "invoice_void"
  | "business_stopped"
  | "link_closed"
  | "not_found"
>

/** `POST /invoices/:id/email`: how the email with this `email_id` went, asked the first time or again. */
export type EmailAnswer = {
  /** `unknown`: it's been too long for the send to still be going, so it may or may not have gone out. */
  status: "sending" | "sent" | "failed" | "unknown"
  /** Whether it had the PDF. */
  pdf: boolean
  /** With `failed`, why. */
  error: EmailFailure | null
}

/** Voiding, closing a link and deleting. */
export type OkAnswer = { ok: true }

export type CloudEvent = {
  /** From 1 for each business, with no gaps. */
  number: number
  type: string
  document_id: string
  data: Record<string, unknown>
  /** ISO 8601, in UTC. */
  created_at: string
}

/** `GET /events` */
export type EventsAnswer = { events: CloudEvent[]; more: boolean }

export type CloudErrorCode =
  | "invalid_request"
  | "unsupported_version"
  | "not_signed_in"
  | "foreign_origin"
  | "business_stopped"
  | "not_found"
  | "invoice_changed"
  | "number_taken"
  | "invoice_void"
  | "link_closed"
  | "email_quota"
  | "email_refused"
  | "email_unverified"
  | "email_limit"
  | "email_setup"
  | "email_failed"
  | "too_large"
  | "rate_limited"
  | "cloud_off"
  | "bad_config"
  | "internal"

export type CloudErrorAnswer = {
  error: CloudErrorCode
  message: string
  /** With `invalid_request`: names the field, never its value. */
  problem?: string
}
