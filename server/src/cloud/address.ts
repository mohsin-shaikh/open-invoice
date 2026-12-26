// The two addresses sign-in counts by: a person's email address and their network address.

import { isIP } from "node:net"

// Trimmed and lowercased, or null if it isn't an address. No tricks with dots or plus: two spellings that
// mail servers treat differently stay two. ASCII only.
export function readEmail(value: unknown) {
  if (typeof value !== "string" || value.length > 320) return null
  const email = value.trim().toLowerCase()
  if (email.length > 254 || email.indexOf("@") > 64) return null
  return /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(
    email,
  )
    ? email
    : null
}

// The 16-bit groups of one side of an IPv6 address's "::".
function groups(text: string) {
  if (!text) return []
  return text.split(":").flatMap((part) => {
    if (!part.includes(".")) return [parseInt(part, 16)]
    const [a, b, c, d] = part.split(".").map(Number)
    return [a * 256 + b, c * 256 + d]
  })
}

// What a network address counts as. An IPv6 user usually has a whole /64, so it counts as one. Without an
// address, everyone shares a bucket.
export function networkBucket(address: string | undefined) {
  const ip = address?.split("%")[0] ?? ""
  const version = isIP(ip)
  if (version === 4) return ip
  if (version !== 6) return "shared"
  const [head, tail] = ip.split("::")
  const start = groups(head)
  const end = groups(tail ?? "")
  const all = [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end]
  // An IPv4 address written as IPv6.
  if (all.slice(0, 5).every((group) => group === 0) && all[5] === 0xffff)
    return [all[6] >> 8, all[6] & 255, all[7] >> 8, all[7] & 255].join(".")
  return `${all
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`
}
