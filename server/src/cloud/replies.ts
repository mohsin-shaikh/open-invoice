// What the cloud's routes share: how they refuse, and how they read a body.

import type { CloudErrorCode } from "@open-invoice/shared"
import type { Context } from "hono"
import { readBody } from "../body.ts"

export const fail = (
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503,
  error: CloudErrorCode | "wrong_code",
  message: string,
  more: { problem?: string } = {},
) => c.json({ error, message, ...more }, status)

export const invalid = (c: Context, problem?: string) =>
  fail(c, 400, "invalid_request", "The request isn't valid.", { problem })

export const tooLarge = (c: Context) => fail(c, 413, "too_large", "The request is too large.")

// A JSON object with these fields and no others, or the response that says why not. A problem never repeats
// anything sent, a field's name included.
export async function readObject<Name extends string>(c: Context, max: number, names: readonly Name[]) {
  const text = await readBody(c.req.raw, max)
  if (text === null) return { refused: tooLarge(c) }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return { refused: invalid(c, "The request must be a JSON object") }
  const missing = names.find((name) => !Object.hasOwn(body, name))
  if (missing) return { refused: invalid(c, `${missing} is missing`) }
  if (Object.keys(body).length !== names.length) return { refused: invalid(c, "The request has a field it doesn't use") }
  return { record: body as Record<Name, unknown> }
}
