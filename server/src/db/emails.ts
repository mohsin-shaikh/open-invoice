// The emails of invoices: one row for each ID the app made, saved before anything is sent.

import type { D1Database } from "@cloudflare/workers-types"
import { mustSend } from "./businesses.ts"
import { safely } from "./db.ts"
import { InvoiceVoidError, LinkClosedError, NotFoundError } from "./errors.ts"

// For one UTC day. Sign-in codes share the account's sending limit, so one business mustn't use it up.
export const EMAILS_PER_DAY = 50
export const EMAILS_PER_INVOICE = 5

const DAY = 86_400_000

export type EmailRow = {
  document_id: string
  status: "sending" | "sent" | "failed"
  pdf: boolean
  error: string | null
  asked_at: string
}

export type Claim =
  | { claimed: true }
  /** Nothing to send: this ID was used before. */
  | { claimed: false; earlier: EmailRow }
  /** Over a limit; `wait` is the seconds until the next UTC day. */
  | { claimed: false; wait: number }

type State = {
  stopped: number
  status: "open" | "void" | null
  token: string | null
  email_document: string | null
  email_status: EmailRow["status"] | null
  pdf: number | null
  error: string | null
  asked_at: string | null
}

// Saves the ID and counts it, if it's new, the invoice can be emailed and the limits allow. All in one batch,
// so nothing can void, stop, close the link or use up a limit in between.
export async function claimEmail(
  db: D1Database,
  businessId: string,
  { emailId, documentId, time }: { emailId: string; documentId: string; time: number },
): Promise<Claim> {
  const day = Math.floor(time / DAY)
  const asked = new Date(time).toISOString()
  const results = await safely(() =>
    db.batch<State>([
      db
        .prepare(
          `INSERT INTO invoice_emails (business_id, email_id, document_id, day, asked_at)
           SELECT i.business_id, ?2, i.document_id, ?4, ?5
           FROM sent_invoices i
           JOIN businesses b USING (business_id)
           JOIN invoice_links l
             ON l.business_id = i.business_id AND l.document_id = i.document_id AND l.closed_at IS NULL
           WHERE i.business_id = ?1 AND i.document_id = ?3 AND i.status = 'open' AND b.stopped_at IS NULL
             AND (SELECT count(*) FROM invoice_emails
               WHERE business_id = ?1 AND document_id = ?3 AND day = ?4) < ?6
             AND coalesce((SELECT count FROM cloud_emails WHERE business_id = ?1 AND day = ?4), 0) < ?7
           ON CONFLICT (business_id, email_id) DO NOTHING RETURNING 1`,
        )
        .bind(businessId, emailId, documentId, day, asked, EMAILS_PER_INVOICE, EMAILS_PER_DAY),
      // changes() is what the statement before did, so only a saved ID is counted. It must stay next.
      db
        .prepare(
          `INSERT INTO cloud_emails (business_id, day, count) SELECT ?1, ?2, 1 WHERE changes() = 1
           ON CONFLICT (business_id) DO UPDATE SET
             count = CASE WHEN excluded.day > day THEN 1 ELSE count + 1 END,
             day = max(day, excluded.day)`,
        )
        .bind(businessId, day),
      db
        .prepare(
          `SELECT b.stopped_at IS NOT NULL AS stopped, i.status, l.token, e.document_id AS email_document,
             e.status AS email_status, e.pdf, e.error, e.asked_at
           FROM businesses b
           LEFT JOIN sent_invoices i ON i.business_id = b.business_id AND i.document_id = ?2
           LEFT JOIN invoice_links l
             ON l.business_id = b.business_id AND l.document_id = ?2 AND l.closed_at IS NULL
           LEFT JOIN invoice_emails e ON e.business_id = b.business_id AND e.email_id = ?3
           WHERE b.business_id = ?1`,
        )
        .bind(businessId, documentId, emailId),
    ]),
  )
  if (results[0].results.length) return { claimed: true }
  const row = results[2].results[0]
  if (!row || !row.status) throw new NotFoundError()
  // How the first went is answered even if the invoice can't be emailed any more.
  if (row.email_status)
    return {
      claimed: false,
      earlier: {
        document_id: row.email_document!,
        status: row.email_status,
        pdf: Boolean(row.pdf),
        error: row.error,
        asked_at: row.asked_at!,
      },
    }
  mustSend(row)
  if (row.status === "void") throw new InvoiceVoidError()
  if (!row.token) throw new LinkClosedError()
  return { claimed: false, wait: Math.ceil(((day + 1) * DAY - time) / 1000) }
}

// What an email is written from, or why it can't go any more. Asked again just before sending, since making
// the PDF takes a while.
export async function emailable(db: D1Database, businessId: string, documentId: string) {
  const row = await safely(() =>
    db
      .prepare(
        `SELECT b.stopped_at IS NOT NULL AS stopped, i.status, l.token
         FROM businesses b
         LEFT JOIN sent_invoices i ON i.business_id = b.business_id AND i.document_id = ?2
         LEFT JOIN invoice_links l
           ON l.business_id = b.business_id AND l.document_id = ?2 AND l.closed_at IS NULL
         WHERE b.business_id = ?1`,
      )
      .bind(businessId, documentId)
      .first<{ stopped: number; status: "open" | "void" | null; token: string | null }>(),
  )
  if (!row?.status) throw new NotFoundError()
  mustSend(row)
  if (row.status === "void") throw new InvoiceVoidError()
  if (!row.token) throw new LinkClosedError()
  return row.token
}

export async function finishEmail(
  db: D1Database,
  businessId: string,
  emailId: string,
  outcome: { pdf: boolean; time: number } & ({ messageId: string | null } | { error: string }),
) {
  const failed = "error" in outcome
  await safely(() =>
    db
      .prepare(
        `UPDATE invoice_emails SET status = ?3, message_id = ?4, pdf = ?5, error = ?6, finished_at = ?7
         WHERE business_id = ?1 AND email_id = ?2 AND status = 'sending'`,
      )
      .bind(
        businessId,
        emailId,
        failed ? "failed" : "sent",
        failed ? null : outcome.messageId,
        outcome.pdf ? 1 : 0,
        failed ? outcome.error : null,
        new Date(outcome.time).toISOString(),
      )
      .run(),
  )
}

export type DeliveryEvent = { type: "bounced" | "complained"; messageId: string; data: object; time: number }

// Adds one event for an email's bounce or complaint, however often the message arrives. False when no row has
// this message ID: not ours, deleted since, or not saved yet.
export async function recordDelivery(db: D1Database, { type, messageId, data, time }: DeliveryEvent) {
  // From this list, never from the message.
  const column = type === "bounced" ? "bounced_at" : "complained_at"
  const results = await safely(() =>
    db.batch([
      db
        .prepare(`UPDATE invoice_emails SET ${column} = ?2 WHERE message_id = ?1 AND ${column} IS NULL`)
        .bind(messageId, new Date(time).toISOString()),
      // changes() is what the statement just before did, so these two follow only the first time. Each must
      // stay where it is.
      db
        .prepare(
          `UPDATE businesses SET last_event = last_event + 1
           WHERE changes() = 1 AND business_id = (SELECT business_id FROM invoice_emails WHERE message_id = ?1)`,
        )
        .bind(messageId),
      db
        .prepare(
          `INSERT INTO events (business_id, number, type, document_id, data)
           SELECT b.business_id, b.last_event, ?2, e.document_id, ?3
           FROM invoice_emails e JOIN businesses b USING (business_id)
           WHERE e.message_id = ?1 AND changes() = 1`,
        )
        .bind(messageId, type, JSON.stringify(data)),
      db.prepare("SELECT 1 FROM invoice_emails WHERE message_id = ?1").bind(messageId),
    ]),
  )
  return results[3].results.length > 0
}
