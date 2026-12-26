// The links to invoices. A token is the only thing the public page has.

import type { D1Database } from "@cloudflare/workers-types"
import type { SentInvoice } from "@open-invoice/shared"
import { mustSend } from "./businesses.ts"
import { safely } from "./db.ts"
import { InvoiceVoidError, NotFoundError } from "./errors.ts"
import { addLink, readInvoice, type StoredInvoice } from "./invoices.ts"
import { readWhole } from "./money.ts"

const closeOpen = `UPDATE invoice_links SET closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE business_id = ?1 AND document_id = ?2 AND closed_at IS NULL`

type LinkState = { stopped: number; status: StoredInvoice["status"] | null; token: string | null }

const linkState = (db: D1Database, businessId: string, documentId: string) =>
  db
    .prepare(
      `SELECT stopped_at IS NOT NULL AS stopped,
         (SELECT status FROM sent_invoices WHERE business_id = ?1 AND document_id = ?2) AS status,
         (SELECT token FROM invoice_links
          WHERE business_id = ?1 AND document_id = ?2 AND closed_at IS NULL) AS token
       FROM businesses WHERE business_id = ?1`,
    )
    .bind(businessId, documentId)

function openToken(row: LinkState | undefined) {
  const { status, token } = mustSend(row)
  if (!status) throw new NotFoundError()
  // Only a void invoice can be left without one.
  if (!token) throw new InvoiceVoidError()
  return token
}

// Returns the open link's token, making one if there is none.
export async function openLink(db: D1Database, businessId: string, documentId: string) {
  const results = await safely(() =>
    db.batch<LinkState>([addLink(db, businessId, documentId), linkState(db, businessId, documentId)]),
  )
  return openToken(results[1].results[0])
}

export async function closeLink(db: D1Database, businessId: string, documentId: string) {
  const results = await safely(() =>
    db.batch<LinkState>([
      db.prepare(closeOpen).bind(businessId, documentId),
      linkState(db, businessId, documentId),
    ]),
  )
  if (!results[1].results[0]?.status) throw new NotFoundError()
}

// A void invoice keeps the link it has, so the client still sees that it's void.
export async function replaceLink(db: D1Database, businessId: string, documentId: string) {
  const results = await safely(() =>
    db.batch<LinkState>([
      // Closed only if addLink can then open another.
      db
        .prepare(
          `${closeOpen} AND EXISTS (SELECT 1 FROM businesses WHERE business_id = ?1 AND stopped_at IS NULL)
             AND EXISTS (SELECT 1 FROM sent_invoices
               WHERE business_id = ?1 AND document_id = ?2 AND status = 'open')`,
        )
        .bind(businessId, documentId),
      addLink(db, businessId, documentId),
      linkState(db, businessId, documentId),
    ]),
  )
  const row = results[2].results[0]
  const token = openToken(row)
  if (row.status === "void") throw new InvoiceVoidError()
  return token
}

// Records that the invoice was viewed, once for each link and never for a void one. Says whether the link
// works, which is the answer whether or not anything was recorded.
export async function markViewed(db: D1Database, token: string) {
  const results = await safely(() =>
    db.batch([
      db
        .prepare(
          `UPDATE invoice_links SET viewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE token = ?1 AND closed_at IS NULL AND viewed_at IS NULL
             AND EXISTS (SELECT 1 FROM sent_invoices i JOIN businesses b USING (business_id)
               WHERE i.business_id = invoice_links.business_id AND i.document_id = invoice_links.document_id
                 AND i.status = 'open' AND b.stopped_at IS NULL)`,
        )
        .bind(token),
      // changes() is what the statement just before did, so these two follow only a first view. Each must
      // stay where it is.
      db
        .prepare(
          `UPDATE businesses SET last_event = last_event + 1
           WHERE changes() = 1 AND business_id = (SELECT business_id FROM invoice_links WHERE token = ?1)`,
        )
        .bind(token),
      db
        .prepare(
          `INSERT INTO events (business_id, number, type, document_id)
           SELECT b.business_id, b.last_event, 'viewed', l.document_id
           FROM invoice_links l JOIN businesses b USING (business_id)
           WHERE l.token = ?1 AND changes() = 1`,
        )
        .bind(token),
      db
        .prepare(
          `SELECT 1 FROM invoice_links l JOIN businesses b USING (business_id)
           WHERE l.token = ?1 AND l.closed_at IS NULL AND b.stopped_at IS NULL`,
        )
        .bind(token),
    ]),
  )
  return results[3].results.length > 0
}

export type PublicInvoice = {
  business_id: string
  business_name: string
  invoice: SentInvoice
} & Pick<StoredInvoice, "payment_link" | "settled_outside" | "status">

// The one lookup without a business. Nothing for a closed link or a stopped business, and never the
// client's email.
export async function invoiceByToken(db: D1Database, token: string): Promise<PublicInvoice | null> {
  const row = await safely(() =>
    db
      .prepare(
        `SELECT b.business_id, b.name AS business_name, i.content, g.logo, i.payment_link, i.settled_outside,
           i.status
         FROM invoice_links l
         JOIN sent_invoices i USING (business_id, document_id)
         JOIN businesses b USING (business_id)
         LEFT JOIN sent_logos g USING (business_id, document_id)
         WHERE l.token = ?1 AND l.closed_at IS NULL AND b.stopped_at IS NULL`,
      )
      .bind(token)
      .first<Omit<PublicInvoice, "invoice"> & { content: string; logo: string | null }>(),
  )
  if (!row) return null
  const { content, logo, ...kept } = row
  return { ...kept, invoice: readInvoice(content, logo), settled_outside: readWhole(row.settled_outside) }
}
