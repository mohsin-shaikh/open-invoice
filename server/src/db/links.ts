// The links to invoices. A token is the only thing the public page has.

import type { D1Database } from "@cloudflare/workers-types"
import type { SentInvoice } from "@open-invoice/shared"
import { mustSend } from "./businesses.ts"
import { safely } from "./db.ts"
import { NotFoundError } from "./errors.ts"
import { readInvoice, type StoredInvoice } from "./invoices.ts"
import { readWhole } from "./money.ts"

// 256 bits, as base64url.
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace("=", "")
}

// Adds an open link, unless there's one already, the invoice isn't there or the business is stopped.
const addLink = (db: D1Database, businessId: string, documentId: string) =>
  db
    .prepare(
      `INSERT INTO invoice_links (token, business_id, document_id)
       SELECT ?3, i.business_id, i.document_id FROM sent_invoices i JOIN businesses b USING (business_id)
       WHERE i.business_id = ?1 AND i.document_id = ?2 AND b.stopped_at IS NULL
       ON CONFLICT (business_id, document_id) WHERE closed_at IS NULL DO NOTHING`,
    )
    .bind(businessId, documentId, newToken())

const closeOpen = `UPDATE invoice_links SET closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE business_id = ?1 AND document_id = ?2 AND closed_at IS NULL`

type LinkState = { stopped: number; sent: number; token: string | null }

const linkState = (db: D1Database, businessId: string, documentId: string) =>
  db
    .prepare(
      `SELECT stopped_at IS NOT NULL AS stopped,
         EXISTS (SELECT 1 FROM sent_invoices WHERE business_id = ?1 AND document_id = ?2) AS sent,
         (SELECT token FROM invoice_links
          WHERE business_id = ?1 AND document_id = ?2 AND closed_at IS NULL) AS token
       FROM businesses WHERE business_id = ?1`,
    )
    .bind(businessId, documentId)

function openToken(row: LinkState | undefined) {
  const { sent, token } = mustSend(row)
  if (!sent || !token) throw new NotFoundError()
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
  if (!results[1].results[0]?.sent) throw new NotFoundError()
}

export async function replaceLink(db: D1Database, businessId: string, documentId: string) {
  const results = await safely(() =>
    db.batch<LinkState>([
      // A stopped business keeps its link as it is, since it can't have a new one.
      db
        .prepare(`${closeOpen} AND EXISTS (SELECT 1 FROM businesses WHERE business_id = ?1 AND stopped_at IS NULL)`)
        .bind(businessId, documentId),
      addLink(db, businessId, documentId),
      linkState(db, businessId, documentId),
    ]),
  )
  return openToken(results[2].results[0])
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
