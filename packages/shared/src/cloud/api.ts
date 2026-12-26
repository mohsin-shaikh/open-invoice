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
