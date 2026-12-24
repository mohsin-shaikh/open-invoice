// Checking the access code a request carries.

import { createHash, timingSafeEqual } from "node:crypto"

const sha256 = (text: string) => createHash("sha256").update(text).digest()

export function createAccess(codes: string[]) {
  const known = codes.map(sha256)
  // The matching code's SHA-256 in hex, or null. Every code is compared, each in constant time.
  return (authorization: string | undefined) => {
    const code = /^Bearer +(\S.*)$/i.exec(authorization ?? "")?.[1]
    if (!code) return null
    const hash = sha256(code)
    let match = false
    for (const other of known) if (timingSafeEqual(hash, other)) match = true
    return match ? hash.toString("hex") : null
  }
}
