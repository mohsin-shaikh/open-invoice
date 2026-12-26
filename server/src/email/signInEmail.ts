// The email that carries a sign-in code.

import type { Email } from "./mailer.ts"

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ENTITIES[character])

export function signInEmail(to: string, code: string): Email {
  const lines = [
    `Your Open Invoice sign-in code is ${code}.`,
    "It lasts 10 minutes.",
    "If you didn't ask for it, ignore this email.",
  ]
  return {
    to,
    subject: `${code} is your Open Invoice sign-in code`,
    text: `${lines.join("\n\n")}\n`,
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n"),
  }
}
