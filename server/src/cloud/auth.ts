// Better Auth, for users and sessions. Its HTTP handler isn't mounted: routes.ts calls its functions, so only
// the cloud's own routes exist. The code a person types is the routes' own; Better Auth's is made and used
// inside the server, to start a session. Imported when a route first needs one.

import type { D1Database } from "@cloudflare/workers-types"
import { createHmac } from "node:crypto"
import { betterAuth, type BetterAuthOptions } from "better-auth"
import { emailOTP } from "better-auth/plugins/email-otp"
import { CODE_LIFE, CODE_TRIES } from "./limits.ts"

const SESSION_DAYS = 30

export function authOptions(db: D1Database, secret: string, log: () => void) {
  return {
    database: db,
    secret,
    // Nothing is built from it: no links, no redirects, no handler. Fixed, so no request's Host is trusted.
    baseURL: "https://open-invoice.invalid",
    telemetry: { enabled: false },
    // Its messages can hold an address.
    logger: { level: "error", log },
    rateLimit: { enabled: false },
    // A session ends 30 days after sign-in, however much it's used.
    session: { expiresIn: SESSION_DAYS * 86_400, disableSessionRefresh: true },
    // So an address that asked for a code isn't stored as typed.
    verification: { storeIdentifier: "hashed" },
    advanced: {
      // Always Secure. Browsers allow that on http://localhost, for development.
      useSecureCookies: true,
      ipAddress: { disableIpTracking: true },
      // The check would query the database once and share the answer between requests, which Workers don't
      // allow. The test of the tables does it instead.
      database: { validateSchema: false },
    },
    plugins: [
      emailOTP({
        // The same for an address each time, so sign-ins arriving together store one code instead of replacing
        // each other's. It never leaves the server, and only someone with the secret could work it out.
        generateOTP: ({ email }) => createHmac("sha256", secret).update(`inner\n${email}`).digest("base64url"),
        expiresIn: CODE_LIFE / 1000,
        allowedAttempts: CODE_TRIES,
        resendStrategy: "rotate",
        storeOTP: { hash: async (code) => createHmac("sha256", secret).update(code).digest("base64url") },
        // Required, but unused: its codes are never sent.
        sendVerificationOTP: async () => {},
      }),
    ],
  } satisfies BetterAuthOptions
}

export const createAuth = (db: D1Database, secret: string, log: () => void) => betterAuth(authOptions(db, secret, log))
