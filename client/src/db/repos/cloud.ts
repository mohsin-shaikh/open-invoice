// What the books keep about the cloud: the account they're with, the invoices sent, and the events
// the server gave. See docs/phase-12.md, "In the app".

import type { CloudEvent } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { insert, now, row, rows, update, type Row } from "../query.ts"
import type { Query } from "../store.ts"
import { find, organizationId } from "./common.ts"
import { addEvent } from "./documents.ts"
import { getSetting, setSetting, type Settings } from "./settings.ts"

/** The event types this version writes into history. Others wait in the inbox for one that knows them. */
const APPLIED = ["viewed", "bounced", "complained"]
const applied = APPLIED.map((type) => `'${type}'`).join(", ")

export type CloudDocument = {
  id: string
  business_id: string
  document_id: string
  client_email: string
  payment_link: string | null
  /** The client's link, or null once it's closed. */
  url: string | null
  sent_at: string
  /** Null when what the server was last told isn't known. */
  told_settled: number | null
  told_void: boolean
  /** When the server stopped having a copy, or null. */
  gone_at: string | null
}

const COLUMNS =
  "id, business_id, document_id, client_email, payment_link, url, sent_at, told_settled, told_void, gone_at"

const read = (found: Row) => ({ ...(found as unknown as CloudDocument), told_void: Boolean(found.told_void) })

export const getCloudSetting = (db: Database) => getSetting(db, "cloud")

export function saveCloudSetting(db: Database, changes: Partial<Settings["cloud"]>, actor = "local") {
  setSetting(db, "cloud", { ...getCloudSetting(db), ...changes }, actor)
}

export function getCloudDocument(db: Database, businessId: string, documentId: string) {
  const found = row(db, `SELECT ${COLUMNS} FROM cloud_documents WHERE business_id = ? AND document_id = ?`, [
    businessId,
    documentId,
  ])
  return found ? read(found) : null
}

export type Sending = {
  business_id: string
  document_id: string
  client_email: string
  payment_link: string | null
  url: string
  /** What the server was told is settled, or null if telling it failed. */
  told_settled: number | null
}

/** Paid plus credited: what was settled outside the cloud. */
export function settledOutside(db: Database, documentId: string) {
  const found = row(db, "SELECT max(paid + credited, 0) AS n FROM document_balances WHERE document_id = ?", [
    documentId,
  ])
  return Number(found?.n ?? 0)
}

/** After the server took an invoice. */
export function recordSent(db: Database, sending: Sending, actor = "local", at = new Date()) {
  const { business_id, document_id, client_email } = sending
  const values = {
    ...sending,
    sent_at: at.toISOString(),
    told_void: false,
    gone_at: null,
  }
  const current = getCloudDocument(db, business_id, document_id)
  if (current) update(db, "cloud_documents", current.id, values, actor)
  else insert(db, "cloud_documents", { organization_id: organizationId(db), ...values }, actor)
  addEvent(db, find(db, "documents", document_id)!, "sent", { email: client_email }, actor)
}

/** After the server emailed an invoice to its client. */
export function recordEmailed(db: Database, documentId: string, email: string, pdf: boolean, actor = "local") {
  addEvent(db, find(db, "documents", documentId)!, "emailed", { email, pdf }, actor)
}

export type Tell = {
  id: string
  document_id: string
  /** What to say is settled outside, or null if the server knows. */
  settled: number | null
  void: boolean
}

// Paid plus credited is what was settled outside the cloud.
const TELLS = `
  SELECT c.id, c.document_id, c.told_settled, c.told_void, d.status,
    max(b.paid + b.credited, 0) AS settled
  FROM cloud_documents c
  JOIN documents d ON d.id = c.document_id
  JOIN document_balances b ON b.document_id = c.document_id
  WHERE c.business_id = ? AND c.gone_at IS NULL`

/** What the books say that the server hasn't been told. */
export function pendingTells(db: Database, businessId: string): Tell[] {
  return rows(db, `${TELLS} ORDER BY c.sent_at, c.id`, [businessId])
    .map((found) => ({
      id: String(found.id),
      document_id: String(found.document_id),
      settled: found.told_settled === found.settled ? null : Number(found.settled),
      void: found.status === "void" && !found.told_void,
    }))
    .filter((tell) => tell.settled !== null || tell.void)
}

/** Records what was sent, which the books may no longer say by the time the server has answered. */
export function markTold(db: Database, id: string, told: { settled?: number; void?: true }, actor = "local") {
  const current = find(db, "cloud_documents", id)
  if (!current) return
  const same =
    (told.settled === undefined || told.settled === current.told_settled) && (!told.void || current.told_void)
  if (!same) update(db, "cloud_documents", id, { told_settled: told.settled, told_void: told.void }, actor)
}

/** So the next sync says it all again. */
export function forgetWhatWasTold(db: Database, actor = "local") {
  const told = rows<{ id: string }>(
    db,
    "SELECT id FROM cloud_documents WHERE told_settled IS NOT NULL OR told_void = 1"
  )
  for (const { id } of told) update(db, "cloud_documents", id, { told_settled: null, told_void: false }, actor)
}

function linkClosed(db: Database, sent: CloudDocument, actor: string) {
  addEvent(db, find(db, "documents", sent.document_id)!, "link_closed", null, actor)
}

export function recordNewLink(db: Database, id: string, url: string, actor = "local") {
  const current = find(db, "cloud_documents", id)!
  update(db, "cloud_documents", id, { url }, actor)
  addEvent(db, find(db, "documents", String(current.document_id))!, "link_replaced", null, actor)
}

export function recordClosedLink(db: Database, id: string, actor = "local") {
  const current = read(find(db, "cloud_documents", id)!)
  if (!current.url) return
  update(db, "cloud_documents", id, { url: null }, actor)
  linkClosed(db, current, actor)
}

/** The server has no copy any more, so there's nothing left to tell it. */
export function markGone(db: Database, id: string, actor = "local", at = new Date()) {
  if (!find(db, "cloud_documents", id)) return
  update(db, "cloud_documents", id, { url: null, gone_at: at.toISOString() }, actor)
}

/** After the server deleted its copies: the links are dead, and the books are with no account. */
export function leaveCloud(db: Database, businessId: string, actor = "local") {
  const sent = rows(db, `SELECT ${COLUMNS} FROM cloud_documents WHERE business_id = ? AND gone_at IS NULL`, [
    businessId,
  ]).map(read)
  for (const one of sent) {
    markGone(db, one.id, actor)
    if (one.url) linkClosed(db, one, actor)
  }
  saveCloudSetting(db, { business_id: "" }, actor)
}

/** Where to ask from. Kept in the books, so a restored backup asks for what it's missing. */
export function lastEventNumber(db: Database, businessId: string) {
  return Number(row(db, "SELECT coalesce(max(number), 0) AS n FROM inbox WHERE business_id = ?", [businessId])!.n)
}

const APPLICABLE = `business_id = ? AND applied_at IS NULL AND type IN (${applied})
  AND document_id IN (SELECT id FROM documents WHERE type = 'invoice')`

export const hasEventsToApply = (db: Database, businessId: string) =>
  Boolean(row(db, `SELECT 1 FROM inbox WHERE ${APPLICABLE} LIMIT 1`, [businessId]))

/** Writes into history every waiting event whose invoice is here. */
export function applyEvents(db: Database, businessId: string, actor = "local") {
  const waiting = rows<{ number: number; type: string; document_id: string; data: string; created_at: string }>(
    db,
    `SELECT number, type, document_id, data, created_at FROM inbox WHERE ${APPLICABLE} ORDER BY number`,
    [businessId]
  )
  for (const event of waiting) {
    const invoice = find(db, "documents", event.document_id)!
    addEvent(db, invoice, event.type, JSON.parse(event.data), actor, event.created_at)
    db.run(`UPDATE inbox SET applied_at = ${now} WHERE business_id = ? AND number = ?`, [businessId, event.number])
  }
}

/** Saves a page of events and applies them in the same write. An event already here is left alone. */
export function saveEvents(db: Database, businessId: string, events: CloudEvent[], actor = "local") {
  for (const event of events) {
    db.run(
      `INSERT OR IGNORE INTO inbox (business_id, number, type, document_id, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [businessId, event.number, event.type, event.document_id, JSON.stringify(event.data), event.created_at]
    )
  }
  applyEvents(db, businessId, actor)
}

/** Events for invoices these books don't have. */
export function countUnknownEvents(db: Database, businessId: string) {
  return Number(
    row(
      db,
      `SELECT count(*) AS n FROM inbox WHERE business_id = ? AND applied_at IS NULL
         AND document_id NOT IN (SELECT id FROM documents WHERE type = 'invoice')`,
      [businessId]
    )!.n
  )
}

export const cloudSettingQuery: Query<Settings["cloud"]> = {
  key: "cloud:setting",
  areas: ["settings"],
  read: getCloudSetting,
}

/** The invoice as it was sent with the books' own account, or null. */
export const cloudDocumentQuery = (documentId: string): Query<CloudDocument | null> => ({
  key: `cloud:document:${documentId}`,
  areas: ["cloud", "settings"],
  read: (db) => getCloudDocument(db, getCloudSetting(db).business_id, documentId),
})

/** `at` is when the server last answered: the inbox has no history, so nothing else says it changed. */
export const unknownEventsQuery = (businessId: string, at: number | null): Query<number> => ({
  key: `cloud:unknown:${businessId}:${at}`,
  areas: ["documents"],
  read: (db) => countUnknownEvents(db, businessId),
})

export const sendDefaultsQuery = (documentId: string): Query<{ email: string; payment_link: string }> => ({
  key: `cloud:defaults:${documentId}`,
  areas: ["cloud", "settings", "parties", "documents"],
  read: (db) => {
    const setting = getCloudSetting(db)
    const sent = getCloudDocument(db, setting.business_id, documentId)
    if (sent) return { email: sent.client_email, payment_link: sent.payment_link ?? "" }
    // The primary contact's address, or the client's own, as a reminder goes to.
    const client = row(
      db,
      `SELECT coalesce(
         (SELECT c.email FROM contacts c WHERE c.party_id = p.id AND c.is_primary = 1 AND trim(c.email) <> ''),
         p.email) AS email
       FROM documents d JOIN parties p ON p.id = d.party_id WHERE d.id = ?`,
      [documentId]
    )
    return { email: String(client?.email ?? "").trim(), payment_link: setting.payment_link }
  },
})
