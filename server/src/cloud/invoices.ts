// What the app calls about the invoices it sent. The business comes from the session, never the request.
// Nothing here logs: an error that isn't expected goes to the app's handler, which logs only its name.

import {
  type EmailAnswer,
  readPaymentLink,
  readSentInvoice,
  SENT_LOGO_MAX_BYTES,
  type EventsAnswer,
  type LinkAnswer,
  type OkAnswer,
  type SendAnswer,
  type SettledAnswer,
} from "@open-invoice/shared"
import type { Context, Hono, MiddlewareHandler } from "hono"
import type { Log } from "../calls.ts"
import { checkCanSend } from "../db/businesses.ts"
import { claimEmail } from "../db/emails.ts"
import {
  BusinessStoppedError,
  InvoiceChangedError,
  InvoiceTooLargeError,
  InvoiceVoidError,
  LinkClosedError,
  NotFoundError,
  NumberTakenError,
} from "../db/errors.ts"
import { eventsAfter } from "../db/events.ts"
import {
  deleteBusinessInvoices,
  ROW_MAX_BYTES,
  saveSentInvoice,
  setSettledOutside,
  voidSentInvoice,
} from "../db/invoices.ts"
import { closeLink, replaceLink } from "../db/links.ts"
import { readEmail } from "./address.ts"
import { answerFor, deliver } from "./emailInvoice.ts"
import { takeSend } from "./limits.ts"
import { fail, invalid, readObject } from "./replies.ts"
import type { BusinessEnv, CloudServices } from "./routes.ts"

// The largest invoice that can be stored, written as JSON.stringify writes it:
//   1,900,000  a row, whose content is that same JSON, escapes included
// + 1,398,127  a 1 MiB logo as base64 (1,398,104), after "data:image/jpeg;base64," (23)
// +     4,096  the client's address, the payment link and the names around them
const MAX_BODY = ROW_MAX_BYTES + Math.ceil(SENT_LOGO_MAX_BYTES / 3) * 4 + 23 + 4096
const MAX_SETTLED_BODY = 1024
const MAX_EMAIL_BODY = 256
const EVENTS_AT_MOST = 100

// What storage refuses, as a reply. Anything else stays a 500 that says nothing.
const REFUSALS = [
  [NotFoundError, 404, "not_found"],
  [BusinessStoppedError, 403, "business_stopped"],
  [InvoiceChangedError, 409, "invoice_changed"],
  [NumberTakenError, 409, "number_taken"],
  [InvoiceVoidError, 409, "invoice_void"],
  [LinkClosedError, 409, "link_closed"],
  [InvoiceTooLargeError, 413, "too_large"],
] as const

async function refusing(c: Context, work: () => Promise<Response>) {
  try {
    return await work()
  } catch (error) {
    const found = REFUSALS.find(([type]) => error instanceof type)
    if (!found) throw error
    return fail(c, found[1], found[2], (error as Error).message)
  }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// Every invoice's ID is a UUID, so anything else is no invoice, and isn't looked up.
function documentId(c: Context) {
  const id = c.req.param("id") ?? ""
  if (!UUID.test(id)) throw new NotFoundError()
  return id
}

// What emailing needs, when the cloud is on. `requireBusiness` refuses before it's looked at otherwise.
type Emails = Required<Pick<CloudServices, "later" | "pdf">> & {
  mailer: NonNullable<CloudServices["mailer"]>
  reportTo: string | null
}

export function invoiceRoutes(
  api: Hono,
  requireBusiness: MiddlewareHandler<BusinessEnv>,
  {
    invoiceOrigin,
    emails,
    now,
    log,
  }: { invoiceOrigin: string | null; emails: Emails | null; now: () => number; log: Log },
) {
  const ok = (c: Context) => c.json<OkAnswer>({ ok: true })
  // The app is given the whole link, so it never builds one. A change has passed the Origin check, so the
  // request's own origin is the app's.
  const link = (c: Context, token: string) => `${invoiceOrigin ?? new URL(c.req.url).origin}/i/${token}`

  api.put("/v1/cloud/invoices/:id", requireBusiness, (c) =>
    refusing(c, async () => {
      const body = await readObject(c, MAX_BODY, ["invoice", "client_email", "payment_link"])
      if (body.refused) return body.refused

      const read = readSentInvoice(body.record.invoice)
      if (!read.ok) {
        if (read.reason === "version")
          return fail(c, 400, "unsupported_version", "The app and the server are different versions.")
        return invalid(c, read.problem)
      }
      const { invoice } = read
      if (c.req.param("id") !== invoice.document_id) return invalid(c, "document_id isn't the one in the address")
      const client_email = readEmail(body.record.client_email)
      if (!client_email) return invalid(c, "client_email isn't an email address")
      const given = body.record.payment_link
      const payment_link = given === null ? null : readPaymentLink(given)
      if (given !== null && !payment_link) return invalid(c, "payment_link isn't a link to a payment provider")

      const { db, businessId } = c.var
      // So a stopped business's tries aren't counted. Saving checks it again, inside its SQL.
      await checkCanSend(db, businessId)
      const wait = await takeSend(db, businessId, now())
      if (wait !== null) {
        c.header("Retry-After", String(wait))
        return fail(c, 429, "rate_limited", "That's all the invoices that can be sent today.")
      }

      const { added, token, due } = await saveSentInvoice(db, businessId, { invoice, client_email, payment_link })
      return c.json<SendAnswer>({ url: link(c, token), due }, added ? 201 : 200)
    }),
  )

  // Its own route, since what's settled must be told first, or the PDF shows the wrong amount.
  api.post("/v1/cloud/invoices/:id/email", requireBusiness, (c) =>
    refusing(c, async () => {
      const body = await readObject(c, MAX_EMAIL_BODY, ["email_id"])
      if (body.refused) return body.refused
      const { email_id } = body.record
      if (typeof email_id !== "string" || !UUID.test(email_id)) return invalid(c, "email_id must be a UUID")
      const emailId = email_id.toLowerCase()
      const id = documentId(c)

      const { db, businessId, account } = c.var
      const claim = await claimEmail(db, businessId, { emailId, documentId: id, time: now() })
      if (!claim.claimed) {
        if ("wait" in claim) {
          c.header("Retry-After", String(claim.wait))
          return fail(c, 429, "email_quota", "That's all the emails that can be sent today.")
        }
        // An ID used for another invoice says nothing about how that one went.
        if (claim.earlier.document_id !== id) return invalid(c, "email_id was used before")
        return c.json<EmailAnswer>(answerFor(claim.earlier, now()))
      }

      const { mailer, pdf, later, reportTo } = emails!
      // The link has the request's own origin, which passed the Origin check: see `link`.
      const work = deliver({
        ...{ db, mailer, pdf, businessId, documentId: id, emailId, account, reportTo, now, log },
        link: (token) => link(c, token),
      })
      // Finished even if the browser goes away, so the status gets its last value.
      later(work.catch(() => {}))
      return c.json<EmailAnswer>(await work)
    }),
  )

  api.put("/v1/cloud/invoices/:id/settled", requireBusiness, (c) =>
    refusing(c, async () => {
      const body = await readObject(c, MAX_SETTLED_BODY, ["amount"])
      if (body.refused) return body.refused
      const { amount } = body.record
      if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0)
        return invalid(c, "amount must be a whole amount that isn't negative")
      const due = await setSettledOutside(c.var.db, c.var.businessId, documentId(c), amount)
      return c.json<SettledAnswer>({ due })
    }),
  )

  api.post("/v1/cloud/invoices/:id/void", requireBusiness, (c) =>
    refusing(c, async () => {
      await voidSentInvoice(c.var.db, c.var.businessId, documentId(c))
      return ok(c)
    }),
  )

  api.post("/v1/cloud/invoices/:id/link", requireBusiness, (c) =>
    refusing(c, async () => {
      const token = await replaceLink(c.var.db, c.var.businessId, documentId(c))
      return c.json<LinkAnswer>({ url: link(c, token) })
    }),
  )

  api.delete("/v1/cloud/invoices/:id/link", requireBusiness, (c) =>
    refusing(c, async () => {
      await closeLink(c.var.db, c.var.businessId, documentId(c))
      return ok(c)
    }),
  )

  api.delete("/v1/cloud/invoices", requireBusiness, async (c) => {
    await deleteBusinessInvoices(c.var.db, c.var.businessId)
    return ok(c)
  })

  api.get("/v1/cloud/events", requireBusiness, async (c) => {
    const query = [...new URL(c.req.url).searchParams]
    if (query.length > 1 || query.some(([name]) => name !== "after")) return invalid(c, "Only after can be asked")
    const text = query[0]?.[1] ?? "0"
    const after = Number(text)
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(after)) return invalid(c, "after must be a whole number from 0")
    // One more than is answered, to know whether there are more.
    const found = await eventsAfter(c.var.db, c.var.businessId, after, EVENTS_AT_MOST + 1)
    const events = found.slice(0, EVENTS_AT_MOST).map((event) => ({
      ...event,
      data: event.data as Record<string, unknown>,
      created_at: event.created_at.toISOString(),
    }))
    return c.json<EventsAnswer>({ events, more: found.length > EVENTS_AT_MOST })
  })
}
