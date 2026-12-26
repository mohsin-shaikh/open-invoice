// Email Service's bounces and spam complaints, from a queue set up by hand (see server/README.md). A message
// is acknowledged unless trying it again could help. Nothing of it is logged: it names the client's address.

import type { D1Database, Message, MessageBatch } from "@cloudflare/workers-types"
import type { Log } from "../calls.ts"
import { recordDelivery } from "../db/emails.ts"
import { messageIdOf } from "./mailer.ts"

// A bounce can arrive before the send has saved its message ID.
const NOT_FOUND_TRIES = 3
const RETRY_SECONDS = 60

const TYPES: Record<string, "bounced" | "complained"> = {
  "cf.email.sending.message.bounced": "bounced",
  "cf.email.sending.message.complained": "complained",
}

// Null for a message that isn't one of ours.
function readEvent(body: unknown) {
  const { type: name, payload } = (body ?? {}) as { type?: unknown; payload?: unknown }
  if (typeof name !== "string" || !Object.hasOwn(TYPES, name)) return null
  const { messageId: given, bounce } = (payload ?? {}) as { messageId?: unknown; bounce?: { type?: unknown } }
  const messageId = messageIdOf(given)
  if (!messageId || messageId.length > 1000) return null
  const type = TYPES[name]
  const kind = bounce?.type
  return { type, messageId, data: type === "bounced" && (kind === "hard" || kind === "soft") ? { bounce: kind } : {} }
}

export async function handleEmailEvents(
  batch: MessageBatch<unknown>,
  db: D1Database,
  { now, log }: { now: () => number; log: Log },
) {
  async function handle(message: Message<unknown>) {
    const event = readEvent(message.body)
    if (!event) return message.ack()
    try {
      const found = await recordDelivery(db, { ...event, time: now() })
      if (!found && message.attempts <= NOT_FOUND_TRIES) return message.retry({ delaySeconds: RETRY_SECONDS })
      message.ack()
    } catch {
      log({ time: new Date(now()).toISOString(), status: 500, error: "email_event" })
      message.retry({ delaySeconds: RETRY_SECONDS })
    }
  }
  // One at a time, so a large batch doesn't crowd the database.
  for (const message of batch.messages) await handle(message)
}
