// A browser that signed in to an address before, which is counted by itself when it asks for a code. Its
// cookie only says that: it holds no address and never signs anyone in.
//
// A browser that's shared has one cookie for each address, named by a short keyed hash of it, so signing in
// to one doesn't forget another. Only the latest few are kept.

import { randomBytes, timingSafeEqual } from "node:crypto"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"

const PREFIX = "__Secure-open-invoice-browser-"
export const KNOWN_ADDRESSES = 4
const LIFE = 365 * 86_400
const OPTIONS = { path: "/api/v1/cloud", secure: true, httpOnly: true, sameSite: "Lax" } as const
// <ID>.<expiry, in seconds>.<HMAC>
const VALUE = /^([A-Za-z0-9_-]{22})\.(\d{10})\.([0-9a-f]{64})$/

type Hash = (value: string) => string

const nameFor = (hash: Hash, address: string) => PREFIX + hash(`browser-name\n${address}`).slice(0, 12)
const signature = (hash: Hash, id: string, expires: string, address: string) =>
  hash(`browser\n${id}\n${expires}\n${address}`)

// The browser's ID if its cookie is ours, for this address and in date, else null. `address` is its keyed hash.
export function knownBrowser(c: Context, hash: Hash, address: string, time: number) {
  const found = VALUE.exec(getCookie(c, nameFor(hash, address)) ?? "")
  if (!found) return null
  const [, id, expires, given] = found
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(signature(hash, id, expires, address)))) return null
  return Number(expires) * 1000 > time ? id : null
}

// Set at each sign-in, keeping the ID, so signing in again doesn't start its count again.
export function rememberBrowser(c: Context, hash: Hash, address: string, time: number) {
  const id = knownBrowser(c, hash, address, time) ?? randomBytes(16).toString("base64url")
  const expires = String(Math.floor(time / 1000) + LIFE)
  const name = nameFor(hash, address)
  // Those that end soonest go first.
  const others = Object.entries(getCookie(c))
    .filter(([other]) => other.startsWith(PREFIX) && other !== name)
    .map(([other, value]) => ({ name: other, expires: Number(VALUE.exec(value)?.[2] ?? 0) }))
    .sort((a, b) => b.expires - a.expires)
  for (const old of others.slice(KNOWN_ADDRESSES - 1)) deleteCookie(c, old.name, OPTIONS)
  setCookie(c, name, `${id}.${expires}.${signature(hash, id, expires, address)}`, { ...OPTIONS, maxAge: LIFE })
}

export const forgetBrowser = (c: Context, hash: Hash, address: string) =>
  void deleteCookie(c, nameFor(hash, address), OPTIONS)
