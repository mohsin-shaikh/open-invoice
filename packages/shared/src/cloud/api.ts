// What the cloud's routes answer, for the server that writes it and the app that reads it.

/** `PUT /invoices/:id` */
export type SendAnswer = {
  token: string
  /** What's still to pay, in minor units. */
  due: number
}

/** `PUT /invoices/:id/settled` */
export type SettledAnswer = { due: number }

/** `POST /invoices/:id/link` */
export type LinkAnswer = { token: string }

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
