// What a person does with the cloud. Each takes its turn with the sync, so the two never tell the
// server different things at once.

import { readPaymentLink } from "@open-invoice/shared"
import type { Database } from "sql.js"
import type { Store } from "../db/store.ts"
import { PAYMENT_LINK_PROBLEM } from "../db/repos/settings.ts"
import {
  getCloudDocument,
  getCloudSetting,
  leaveCloud,
  markGone,
  markTold,
  recordClosedLink,
  recordEmailed,
  recordNewLink,
  recordSent,
  saveCloudSetting,
  settledOutside,
} from "../db/repos/cloud.ts"
import { sentInvoice } from "../db/repos/sentInvoice.ts"
import { CloudError } from "./api.ts"
import { OTHER_ACCOUNT, syncFor } from "./sync.ts"

const read = <T>(store: Store, run: (db: Database) => T) =>
  store.query({ key: "cloud:action", areas: [], read: run })

async function status(store: Store) {
  const sync = syncFor(store)
  const found = await sync.api.status()
  if (!found.on) throw new CloudError("cloud_off")
  if (found.email === null) {
    sync.signedOut()
    throw new CloudError("not_signed_in")
  }
  sync.signedIn()
  return found
}

/** The books' account, once it's known to be the signed-in one. */
async function ownAccount(store: Store) {
  const { business_id } = await read(store, getCloudSetting)
  if (!business_id) throw new Error("These books aren't with an account. See Settings → Cloud.")
  if ((await status(store)).business_id !== business_id) throw new Error(OTHER_ACCOUNT)
  return business_id
}

export type Sent = {
  url: string
  /** Why the page may show the wrong amount due, or null when it's right. */
  warning: string | null
}

/** Uploads an issued invoice and gives the client's link. Sending again is safe. */
export function sendInvoice(store: Store, documentId: string, email: string, paymentLink: string): Promise<Sent> {
  const sync = syncFor(store)
  return sync.exclusive(async () => {
    const business_id = await ownAccount(store)
    const invoice = await read(store, (db) => sentInvoice(db, documentId))
    const client_email = email.trim()
    const payment_link = paymentLink.trim() ? readPaymentLink(paymentLink) : null
    // Never send without the Pay button that was asked for.
    if (paymentLink.trim() && !payment_link) throw new Error(`The payment link ${PAYMENT_LINK_PROBLEM}.`)
    const { url } = await sync.api.sendInvoice(invoice, client_email, payment_link)
    // Told before the link is seen: a part-paid invoice would show its whole total as due.
    const settled = await read(store, (db) => settledOutside(db, documentId))
    let told: number | null = settled
    let warning: string | null = null
    try {
      await sync.api.tellSettled(documentId, settled)
    } catch (error) {
      told = null
      const why = error instanceof CloudError ? ` ${error.message}` : ""
      warning = `The page may show the wrong amount due: what's already paid couldn't be told.${why} The app will try again.`
    }
    const sending = { business_id, document_id: documentId, client_email, payment_link, url, told_settled: told }
    try {
      await store.write((db, actor) => recordSent(db, sending, actor))
    } catch (error) {
      console.error(error)
      throw new Error("The invoice was uploaded, but the books couldn't note it. Send it again.")
    }
    return { url, warning }
  })
}

export type Emailed =
  | { status: "sent"; pdf: boolean; message: string }
  /** It may or may not have gone out. `again` says whether asking with the same ID can tell. */
  | { status: "unsure"; again: boolean; message: string }
  | { status: "failed"; message: string }

const MAY_HAVE = "The email may have gone out."

/**
 * Emails a sent invoice to the client it was sent with. The same `emailId` never sends twice: asking again
 * with it answers how the first went.
 */
export function emailInvoice(store: Store, documentId: string, emailId: string): Promise<Emailed> {
  const sync = syncFor(store)
  return sync.exclusive(async (): Promise<Emailed> => {
    const business_id = await ownAccount(store)
    const sent = await read(store, (db) => getCloudDocument(db, business_id, documentId))
    if (!sent) throw new Error("This invoice hasn't been sent.")
    // First, or the PDF could show the wrong amount.
    const settled = await read(store, (db) => settledOutside(db, documentId))
    try {
      await sync.api.tellSettled(documentId, settled)
    } catch (error) {
      const why = error instanceof CloudError ? ` ${error.message}` : ""
      return { status: "failed", message: `Nothing was emailed: what's already paid couldn't be told.${why}` }
    }
    await store.write((db, actor) => markTold(db, sent.id, { settled }, actor))

    let answer
    try {
      answer = await sync.api.emailInvoice(documentId, emailId)
    } catch (error) {
      // The request may have got there though its answer didn't get back.
      const lost = error instanceof CloudError && ["timeout", "unreachable", "offline", "reply", "internal"]
      if (lost && lost.includes(error.code))
        return { status: "unsure", again: true, message: `${error.message} ${MAY_HAVE} Trying again can't send it twice.` }
      return { status: "failed", message: error instanceof Error ? error.message : new CloudError("email_failed").message }
    }
    if (answer.status === "failed") return { status: "failed", message: new CloudError(answer.error ?? "email_failed").message }
    if (answer.status === "sending")
      return { status: "unsure", again: true, message: "The email is still being sent. Check again in a moment." }
    if (answer.status === "unknown")
      return {
        status: "unsure",
        again: false,
        message: `${MAY_HAVE} The server never heard how it went. Ask your client before emailing again.`,
      }
    const { pdf } = answer
    const to = sent.client_email
    try {
      await store.write((db, actor) => recordEmailed(db, documentId, to, pdf, actor))
    } catch (error) {
      console.error(error)
    }
    const without = pdf ? "" : " The PDF couldn't be made, so it went without one."
    return { status: "sent", pdf, message: `Emailed to ${to}.${without}` }
  })
}

// Runs a change to one sent invoice's link.
function onLink(store: Store, documentId: string, change: (id: string) => Promise<void>) {
  return syncFor(store).exclusive(async () => {
    const business_id = await ownAccount(store)
    const sent = await read(store, (db) => getCloudDocument(db, business_id, documentId))
    if (!sent) throw new Error("This invoice hasn't been sent.")
    try {
      await change(sent.id)
    } catch (error) {
      if (error instanceof CloudError && error.code === "not_found") {
        await ownAccount(store)
        await store.write((db, actor) => markGone(db, sent.id, actor))
      }
      throw error
    }
  })
}

export const newLink = (store: Store, documentId: string) =>
  onLink(store, documentId, async (id) => {
    const { url } = await syncFor(store).api.newLink(documentId)
    await store.write((db, actor) => recordNewLink(db, id, url, actor))
  })

export const closeLink = (store: Store, documentId: string) =>
  onLink(store, documentId, async (id) => {
    await syncFor(store).api.closeLink(documentId)
    await store.write((db, actor) => recordClosedLink(db, id, actor))
  })

/** Deletes the server's copies, then forgets the links here. Nothing changes if the server can't do it. */
export function turnOff(store: Store) {
  const sync = syncFor(store)
  return sync.exclusive(async () => {
    const business_id = await ownAccount(store)
    await sync.api.deleteInvoices()
    await store.write((db, actor) => leaveCloud(db, business_id, actor))
    sync.reset()
  })
}

/** Deletes the signed-in account and all it has, which may not be the books' one. */
export function deleteAccount(store: Store) {
  const sync = syncFor(store)
  return sync.exclusive(async () => {
    const { business_id } = await status(store)
    const books = await read(store, getCloudSetting)
    await sync.api.deleteAccount()
    if (business_id && business_id === books.business_id) {
      await store.write((db, actor) => leaveCloud(db, business_id, actor))
    }
    sync.reset()
    sync.signedOut()
  })
}

export function signOut(store: Store) {
  const sync = syncFor(store)
  return sync.exclusive(async () => {
    await sync.api.signOut()
    sync.signedOut()
  })
}

/** Puts these books with an account. What was sent with another one counts as not sent. */
export async function chooseAccount(store: Store, businessId: string) {
  const sync = syncFor(store)
  await sync.exclusive(async () => {
    await store.write((db, actor) => saveCloudSetting(db, { business_id: businessId }, actor))
    sync.reset()
  })
  void sync.run()
}
