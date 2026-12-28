// The email that carries a sign-in code.

import type { Email } from "./mailer.ts"

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ENTITIES[character])

// The label is the one the asking screen shows, since a stranger can have a code sent to anyone's address.
export function signInEmail(to: string, code: string, label: string): Email {
  // In two halves, which is easier to read and type.
  const shown = `${code.slice(0, 4)} ${code.slice(4)}`
  const lines = [
    `Your Open Invoice sign-in code is ${shown}.`,
    `Enter it only if the screen that asks for it shows ${label}. It lasts 10 minutes.`,
    "If the letters don't match, or you didn't ask for a code, ignore this email.",
  ]
  return {
    to,
    subject: `${shown} is your Open Invoice sign-in code (${label})`,
    text: `${lines.join("\n\n")}\n`,
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n"),
  }
}
