import { describe, expect, it } from "vitest"
import { invoice } from "../db/testInvoices.ts"
import { headerText, invoiceEmail, pdfName } from "./invoiceEmail.ts"
import { createMailer, emailFailure } from "./mailer.ts"

const URL = "https://pay.example.com/i/token"
const email = (name: string, more: Partial<Parameters<typeof invoiceEmail>[0]> = {}) =>
  invoiceEmail({
    to: "pay@initech.example",
    invoice: { ...invoice, organization_snapshot: { ...invoice.organization_snapshot, name } },
    due: 36000,
    url: URL,
    hasPayButton: false,
    account: "ada@example.com",
    reportTo: null,
    pdf: null,
    ...more,
  })

describe("an invoice's email", () => {
  it("lets nothing from the invoice add a header", () => {
    const made = email('Evil"\r\nBcc: x@y.example\u2028<z@y.example>\u202e')
    for (const header of [made.fromName!, made.subject]) expect(header).not.toMatch(/[\r\n\u2028\u202e<>"\\]/)
    expect(made.fromName).toContain("via Open Invoice")
    expect(headerText("é".repeat(200), 60)).toHaveLength(60)
    expect(Array.from(headerText("😀".repeat(99), 60))).toHaveLength(60)
    expect(email("x".repeat(1000)).subject.length).toBeLessThanOrEqual(150)
    expect(email("  ").fromName).toBe("Open Invoice")
    expect(email("Café Ünïcode 株式会社").fromName).toBe("Café Ünïcode 株式会社 via Open Invoice")
  })

  it("escapes everything in the HTML", () => {
    const made = email("A <b>&</b> Co", { url: `${URL}?a="<` })
    expect(made.html).not.toContain("<b>")
    expect(made.html).not.toContain('a="<')
    expect(made.html).toContain("A b &amp; /b Co")
    expect(made.html).not.toMatch(/<img|<script|<link/)
  })

  it("replies to the business only at an address that is one", () => {
    const at = (given: string | null) =>
      email("Acme", {
        invoice: { ...invoice, organization_snapshot: { ...invoice.organization_snapshot, email: given } },
      }).replyTo
    expect(at("Billing@Acme.example")).toBe("billing@acme.example")
    for (const bad of [null, "", "a@b.example, c@d.example", "x@y.example\r\nBcc: z@y.example"])
      expect(at(bad)).toBe("ada@example.com")
  })

  it("says what's due, and offers to pay only with a payment link and something owed", () => {
    expect(email("Acme").text).toContain("$360.00 due.")
    expect(email("Acme", { hasPayButton: true }).text).toContain("See the invoice and pay:")
    const nothing = email("Acme", { hasPayButton: true, due: 0 })
    expect(nothing.text).toContain("Nothing is due on this invoice.")
    expect(nothing.text).not.toContain("and pay")
  })

  it("names the file after the number, safely", () => {
    expect(pdfName("INV-1")).toBe("Invoice INV-1.pdf")
    expect(pdfName("../../etc/passwd")).toBe("Invoice etc-passwd.pdf")
    expect(pdfName('a\r\n"b"; x=<y>')).toBe("Invoice a-b- x-y.pdf")
    expect(pdfName("///")).toBe("Invoice.pdf")
    expect(Array.from(pdfName("9".repeat(999))).length).toBeLessThanOrEqual(72)
  })

  it("goes with its name, and gives back the message ID without brackets", async () => {
    const sent: object[] = []
    const mailer = createMailer(
      { send: async (message) => (sent.push(message), { messageId: "<abc@example.com>" }) },
      "hi@example.com",
    )
    expect(await mailer.send(email("Acme"))).toBe("abc@example.com")
    expect(sent[0]).toMatchObject({ from: { email: "hi@example.com", name: "Acme via Open Invoice" } })
    expect(sent[0]).not.toHaveProperty("fromName")
    expect(await createMailer({ send: async () => undefined }, "hi@example.com").send(email("Acme"))).toBeNull()
    expect(emailFailure("E_ACCOUNT_SUSPENDED")).toBe("email_setup")
    expect(emailFailure("constructor")).toBe("email_failed")
  })
})
