// Sending email. One adapter, for Cloudflare's EMAIL binding.

export type Email = { to: string; subject: string; text: string; html: string; replyTo?: string }

export type Mailer = { send(email: Email): Promise<void> }

// The binding, as much of it as is used.
export type EmailBinding = {
  send(message: Email & { from: { email: string; name: string } }): Promise<unknown>
}

export function createMailer(binding: EmailBinding, from: string): Mailer {
  return {
    async send(email) {
      await binding.send({ ...email, from: { email: from, name: "Open Invoice" } })
    },
  }
}

// What may be logged about a failed send: Cloudflare's code, never the message, which can name an address.
export function failureCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" && /^E_[A-Z_]+$/.test(code) ? code : "unknown"
}
