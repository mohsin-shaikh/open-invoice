// The invoices as sent. An issued invoice never changes. What was settled, its status, and where it's sent
// and paid do.

import type { D1Database } from "@cloudflare/workers-types"
import type { SentInvoice } from "@open-invoice/shared"
import { mustSend } from "./businesses.ts"
import { safely } from "./db.ts"
import { InvoiceChangedError, InvoiceTooLargeError, NotFoundError, NumberTakenError } from "./errors.ts"
import { checkAmount, readWhole } from "./money.ts"

export type InvoiceToSend = {
  invoice: SentInvoice
  client_email: string
  payment_link: string | null
}

export type StoredInvoice = InvoiceToSend & { settled_outside: number; status: "open" | "void" }

// D1 holds 2,000,000 bytes in a row. The rest is for the numbers, the times and SQLite's own bookkeeping.
const ROW_MAX_BYTES = 1_900_000

function checkRow(...values: (string | null)[]) {
  const encoder = new TextEncoder()
  const bytes = values.reduce((sum, value) => sum + (value === null ? 0 : encoder.encode(value).length), 0)
  if (bytes > ROW_MAX_BYTES) throw new InvoiceTooLargeError()
}

// The invoice whole again, from its row and its logo's.
export function readInvoice(content: string, logo: string | null): SentInvoice {
  return { ...(JSON.parse(content) as Omit<SentInvoice, "logo">), logo }
}

export async function getSentInvoice(
  db: D1Database,
  businessId: string,
  documentId: string,
): Promise<StoredInvoice | null> {
  const row = await safely(() =>
    db
      .prepare(
        `SELECT i.content, g.logo, i.client_email, i.payment_link, i.settled_outside, i.status
         FROM sent_invoices i LEFT JOIN sent_logos g USING (business_id, document_id)
         WHERE i.business_id = ?1 AND i.document_id = ?2`,
      )
      .bind(businessId, documentId)
      .first<Omit<StoredInvoice, "invoice"> & { content: string; logo: string | null }>(),
  )
  if (!row) return null
  const { content, logo, ...kept } = row
  return { ...kept, invoice: readInvoice(content, logo), settled_outside: readWhole(row.settled_outside) }
}

// True when it's new. Sending the same invoice again keeps it, and takes the email and payment link given now:
// a mistyped address or a missing link can be put right.
export async function saveSentInvoice(
  db: D1Database,
  businessId: string,
  { invoice, client_email, payment_link }: InvoiceToSend,
) {
  const { logo, ...rest } = invoice
  const { document_id, books_id, number } = rest
  const total = checkAmount(rest.total)
  // Compared as text: readSentInvoice always gives the same order of keys.
  const content = JSON.stringify(rest)
  checkRow(businessId, document_id, books_id, number, content, client_email, payment_link)
  checkRow(businessId, document_id, logo)

  const results = await safely(() => {
    const insert = db
      .prepare(
        `INSERT INTO sent_invoices
           (business_id, document_id, books_id, number, total, content, client_email, payment_link)
         SELECT business_id, ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM businesses
         WHERE business_id = ?1 AND stopped_at IS NULL
         ON CONFLICT DO NOTHING RETURNING 1`,
      )
      .bind(businessId, document_id, books_id, number, total, content, client_email, payment_link)
    // changes() is what the statement before did, so only a new invoice gets a logo. It must stay next.
    const addLogo =
      logo === null
        ? []
        : [
            db
              .prepare("INSERT INTO sent_logos (business_id, document_id, logo) SELECT ?1, ?2, ?3 WHERE changes() = 1")
              .bind(businessId, document_id, logo),
          ]
    return db.batch<{ stopped: number; sent: number }>([
      insert,
      ...addLogo,
      // Matches the same invoice only, the one just added included.
      db
        .prepare(
          `UPDATE sent_invoices SET client_email = ?7, payment_link = ?8
           WHERE business_id = ?1 AND document_id = ?2 AND books_id = ?3 AND number = ?4 AND total = ?5
             AND content = ?6
             AND (SELECT logo FROM sent_logos WHERE business_id = ?1 AND document_id = ?2) IS ?9
             AND EXISTS (SELECT 1 FROM businesses WHERE business_id = ?1 AND stopped_at IS NULL)
           RETURNING 1`,
        )
        .bind(businessId, document_id, books_id, number, total, content, client_email, payment_link, logo),
      db
        .prepare(
          `SELECT stopped_at IS NOT NULL AS stopped,
             EXISTS (SELECT 1 FROM sent_invoices WHERE business_id = ?1 AND document_id = ?2) AS sent
           FROM businesses WHERE business_id = ?1`,
        )
        .bind(businessId, document_id),
    ])
  })

  const { sent } = mustSend(results.at(-1)!.results[0])
  if (results[0].results.length) return true
  if (results.at(-2)!.results.length) return false
  // No row for this invoice, so it was the number that conflicted.
  throw sent ? new InvoiceChangedError() : new NumberTakenError()
}

// Returns what is still due, never below 0.
export async function setSettledOutside(db: D1Database, businessId: string, documentId: string, settled: number) {
  checkAmount(settled)
  const row = await safely(() =>
    db
      .prepare(
        `UPDATE sent_invoices SET settled_outside = ?3 WHERE business_id = ?1 AND document_id = ?2
         RETURNING max(total - settled_outside, 0) AS due`,
      )
      .bind(businessId, documentId, settled)
      .first<{ due: number }>(),
  )
  if (!row) throw new NotFoundError()
  return readWhole(row.due)
}

// The link stays open, so the client sees that it's void.
export async function voidSentInvoice(db: D1Database, businessId: string, documentId: string) {
  const row = await safely(() =>
    db
      .prepare("UPDATE sent_invoices SET status = 'void' WHERE business_id = ?1 AND document_id = ?2 RETURNING 1")
      .bind(businessId, documentId)
      .first(),
  )
  if (!row) throw new NotFoundError()
}

// For turning the cloud off. The keys of sent_logos and invoice_links are ON DELETE CASCADE, so their rows go
// in the same statement. Events have no key to an invoice, so they stay.
export async function deleteBusinessInvoices(db: D1Database, businessId: string) {
  await safely(() => db.prepare("DELETE FROM sent_invoices WHERE business_id = ?1").bind(businessId).run())
}
