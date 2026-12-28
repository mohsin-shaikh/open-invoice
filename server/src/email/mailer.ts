// Sending email. One adapter, for Cloudflare's EMAIL binding.

import type { EmailFailure } from "@open-invoice/shared"

export type Attachment = { filename: string; type: string; content: ArrayBuffer; disposition: "attachment" }

export type Email = {
  to: string
  subject: string
  text: string
  html: string
  replyTo?: string
  /** Whom it's from, by name; the address is always the server's. Already safe for a header. */
  fromName?: string
  attachments?: Attachment[]
}

// `send` gives the message's ID, by which a bounce is matched, or null if none was given.
export type Mailer = { send(email: Email): Promise<string | null> }

// The binding, as much of it as is used.
export type EmailBinding = {
  send(message: Omit<Email, "fromName"> & { from: { email: string; name: string } }): Promise<unknown>
}

// Without the angle brackets a Message-ID header has, so it's one form wherever it comes from.
export const messageIdOf = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/^<|>$/g, "") || null : null

export function createMailer(binding: EmailBinding, from: string): Mailer {
  return {
    async send({ fromName, ...email }) {
      const sent = await binding.send({ ...email, from: { email: from, name: fromName ?? "Open Invoice" } })
      return messageIdOf((sent as { messageId?: unknown } | null | undefined)?.messageId)
    },
  }
}

// What may be logged about a failed send: Cloudflare's code, never the message, which can name an address.
export function failureCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" && /^E_[A-Z_]+$/.test(code) ? code : "unknown"
}

// Cloudflare's codes as a few of ours. Any other is the general one.
const FAILURES: Record<string, EmailFailure> = {
  E_RECIPIENT_SUPPRESSED: "email_refused",
  E_DELIVERY_FAILED: "email_refused",
  E_RECIPIENT_PLAN_RESTRICTED: "email_unverified",
  E_RECIPIENT_NOT_ALLOWED: "email_unverified",
  E_DAILY_LIMIT_EXCEEDED: "email_limit",
  E_RATE_LIMIT_EXCEEDED: "email_limit",
  E_SENDER_NOT_VERIFIED: "email_setup",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "email_setup",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "email_setup",
  E_EMAIL_SENDING_NOT_READY: "email_setup",
  E_ACCOUNT_SUSPENDED: "email_setup",
}

export const emailFailure = (code: string): EmailFailure =>
  Object.hasOwn(FAILURES, code) ? FAILURES[code] : "email_failed"
