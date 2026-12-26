// The email that carries an invoice to the client. Everything in it that came from the invoice is escaped in
// the HTML, and nothing from it can reach into a header.

import { formatDay, formatMoney, reportHref, type SentInvoice } from "@open-invoice/shared"
import { readEmail } from "../cloud/address.ts"
import type { Email } from "./mailer.ts"
import { escapeHtml } from "./signInEmail.ts"

const NAME_MAX = 60
const SUBJECT_MAX = 150

// One line of plain text: no line breaks or other control and format characters, and nothing that ends a
// quoted name or starts an address. Cut by whole characters.
export function headerText(value: string, max: number) {
  const text = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}<>"\\]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  return Array.from(text).slice(0, max).join("").trim()
}

// "Invoice INV-1.pdf", whatever the number holds.
export function pdfName(number: string) {
  const safe = Array.from(number.replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, "-").replace(/\s+/g, " "))
    .slice(0, NAME_MAX)
    .join("")
    .replace(/^[ .-]+|[ .-]+$/g, "")
  return safe ? `Invoice ${safe}.pdf` : "Invoice.pdf"
}

type InvoiceEmail = {
  to: string
  invoice: SentInvoice
  due: number
  url: string
  hasPayButton: boolean
  /** The signed-in address, for a business with none on its invoice. */
  account: string
  reportTo: string | null
  pdf: ArrayBuffer | null
}

export function invoiceEmail({ to, invoice, due, url, hasPayButton, account, reportTo, pdf }: InvoiceEmail): Email {
  const business = headerText(invoice.organization_snapshot.name, NAME_MAX)
  const number = headerText(invoice.number, NAME_MAX)
  const title = business ? `Invoice ${number} from ${business}` : `Invoice ${number}`
  const replyTo = readEmail(invoice.organization_snapshot.email) ?? readEmail(account) ?? undefined

  const amount = !due
    ? "Nothing is due on this invoice."
    : invoice.due_date
      ? `${formatMoney(due, invoice.currency)} due by ${formatDay(invoice.due_date)}.`
      : `${formatMoney(due, invoice.currency)} due.`
  const action = due && hasPayButton ? "See the invoice and pay" : "See the invoice"
  const after = [
    ...(pdf ? ["A PDF of the invoice is attached."] : []),
    ...(replyTo ? [`To ask about it, reply to this email.`] : []),
  ]
  const report = reportTo && reportHref(reportTo, url)

  const text = [
    title,
    amount,
    `${action}:\n${url}`,
    ...after,
    ...(report ? [`Report this invoice if you think it's false: email ${reportTo} with its link.`] : []),
  ].join("\n\n")

  // No colors of its own but the muted gray, so a mail app can darken it. No one gray passes on white and on
  // dark gray, so a dark app that reads styles gets a lighter one.
  const paragraph = (content: string, style = "") => `<p style="margin:0 0 16px;${style}">${content}</p>`
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    `<title>${escapeHtml(title)}</title>`,
    "<style>@media (prefers-color-scheme: dark) { .muted { color: #a8a8a8 !important } }</style>",
    "</head>",
    '<body style="margin:0;padding:24px 16px;font-family:system-ui,-apple-system,\'Segoe UI\',Roboto,sans-serif;font-size:16px;line-height:1.5;overflow-wrap:anywhere">',
    '<div style="max-width:32rem;margin:0 auto">',
    paragraph(escapeHtml(title), "font-weight:600"),
    paragraph(escapeHtml(amount), "font-size:22px;font-weight:700"),
    paragraph(`<a href="${escapeHtml(url)}" style="font-weight:600">${escapeHtml(action)}</a>`),
    ...after.map((line) => paragraph(escapeHtml(line))),
    `<p class="muted" style="margin:0 0 16px;font-size:13px;color:#767676">Or copy this address into your browser:<br>${escapeHtml(url)}</p>`,
    ...(report
      ? [
          paragraph(
            `<a class="muted" href="${escapeHtml(report)}" style="color:#767676">Report this invoice</a>`,
            "font-size:13px",
          ),
        ]
      : []),
    "</div>",
    "</body>",
    "</html>",
  ].join("\n")

  return {
    to,
    subject: headerText(title, SUBJECT_MAX),
    text: `${text}\n`,
    html,
    ...(replyTo ? { replyTo } : {}),
    fromName: business ? `${business} via Open Invoice` : "Open Invoice",
    ...(pdf
      ? {
          attachments: [
            { filename: pdfName(invoice.number), type: "application/pdf", content: pdf, disposition: "attachment" as const },
          ],
        }
      : {}),
  }
}
