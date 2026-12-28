// Emails one sent invoice to its client: the PDF, then the email, at most once for each ID.

import type { D1Database } from "@cloudflare/workers-types"
import type { EmailAnswer, EmailFailure } from "@open-invoice/shared"
import type { Log } from "../calls.ts"
import { emailable, finishEmail, type EmailRow } from "../db/emails.ts"
import { BusinessStoppedError, InvoiceVoidError, LinkClosedError, NotFoundError } from "../db/errors.ts"
import { getSentInvoice } from "../db/invoices.ts"
import { invoiceEmail } from "../email/invoiceEmail.ts"
import { emailFailure, failureCode, type Mailer } from "../email/mailer.ts"
import { PdfError, type Pdf } from "../pdf/pdf.ts"

// By then a send that hasn't said how it went never will.
export const UNKNOWN_AFTER = 120_000

export function answerFor(earlier: EmailRow, time: number): EmailAnswer {
  const late = time - Date.parse(earlier.asked_at) >= UNKNOWN_AFTER
  return {
    status: earlier.status === "sending" && late ? "unknown" : earlier.status,
    pdf: earlier.pdf,
    error: earlier.error as EmailFailure | null,
  }
}

// What can happen to an invoice while its PDF is being made.
const CHANGED = [
  [InvoiceVoidError, "invoice_void"],
  [BusinessStoppedError, "business_stopped"],
  [LinkClosedError, "link_closed"],
  [NotFoundError, "not_found"],
] as const

type Deliver = {
  db: D1Database
  mailer: Mailer
  pdf: Pdf | null
  businessId: string
  documentId: string
  emailId: string
  account: string
  reportTo: string | null
  link: (token: string) => string
  now: () => number
  log: Log
}

export async function deliver({ db, mailer, pdf, businessId, documentId, emailId, ...rest }: Deliver) {
  const { account, reportTo, link, now, log } = rest
  const report = (error: string, code: string) =>
    log({ time: new Date(now()).toISOString(), status: 500, error, code })

  const failed = async (error: EmailFailure): Promise<EmailAnswer> => {
    await finishEmail(db, businessId, emailId, { error, pdf: false, time: now() })
    return { status: "failed", pdf: false, error }
  }

  let email
  try {
    let printed: ArrayBuffer | null = null
    if (pdf) {
      try {
        // #preview: looking at it for the PDF isn't a view.
        printed = await pdf.print(`${link(await emailable(db, businessId, documentId))}#preview`)
      } catch (error) {
        if (CHANGED.some(([type]) => error instanceof type)) throw error
        // The email goes with the link all the same.
        report("pdf_failed", error instanceof PdfError ? error.code : "unknown")
      }
    }
    // Read after the PDF, so what's said is as new as it can be.
    const token = await emailable(db, businessId, documentId)
    const stored = await getSentInvoice(db, businessId, documentId)
    if (!stored) throw new NotFoundError()
    email = invoiceEmail({
      to: stored.client_email,
      invoice: stored.invoice,
      due: Math.max(stored.invoice.total - stored.settled_outside, 0),
      url: link(token),
      hasPayButton: stored.payment_link !== null,
      account,
      reportTo,
      pdf: printed,
    })
  } catch (error) {
    const changed = CHANGED.find(([type]) => error instanceof type)
    // Nothing was sent, so it can be said for certain.
    if (!changed) report("email_failed", "not_built")
    return failed(changed ? changed[1] : "email_failed")
  }

  let messageId: string | null
  try {
    messageId = await mailer.send(email)
  } catch (error) {
    const code = failureCode(error)
    report("email_failed", code)
    // Cloudflare gives a code when it refuses. Without one the email may have gone out, so its row stays as it
    // is and is never called failed: trying again would be a new email.
    if (code === "unknown") return { status: "unknown", pdf: false, error: null } satisfies EmailAnswer
    return failed(emailFailure(code))
  }
  const sent = { pdf: Boolean(email.attachments) }
  await finishEmail(db, businessId, emailId, { messageId, ...sent, time: now() })
  return { status: "sent", ...sent, error: null } satisfies EmailAnswer
}
