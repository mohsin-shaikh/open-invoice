import { describe, expect, it } from "vitest"
import { escapeHtml, signInEmail } from "../email/signInEmail.ts"
import { createMailer, failureCode } from "../email/mailer.ts"
import { networkBucket, readEmail } from "./address.ts"

describe("addresses", () => {
  it("are trimmed and lowercased, and nothing more", () => {
    expect(readEmail("  Ada.L+Inv@Example.COM ")).toBe("ada.l+inv@example.com")
    for (const bad of [
      undefined,
      5,
      "",
      "ada",
      "ada@localhost",
      "a b@example.com",
      "ada@@example.com",
      "a..b@example.com",
      "Ada <ada@example.com>",
      "ada@example.com,eve@example.com",
      "ada@example.com\r\nBcc: eve@example.com",
      "adá@example.com",
      `${"a".repeat(65)}@example.com`,
      `a@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.${"e".repeat(63)}.com`,
    ])
      expect(readEmail(bad)).toBeNull()
  })

  it("count an IPv6 /64 as one, and share what's missing", () => {
    expect(networkBucket("203.0.113.7")).toBe("203.0.113.7")
    const same = ["2001:db8:1:2::1", "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2:3:4:192.0.2.1"]
    expect(new Set(same.map(networkBucket))).toEqual(new Set(["2001:db8:1:2::/64"]))
    expect(networkBucket("2001:db8:1:3::1")).not.toBe(networkBucket("2001:db8:1:2::1"))
    expect(networkBucket("::1")).toBe("0:0:0:0::/64")
    expect(networkBucket("::ffff:203.0.113.7")).toBe("203.0.113.7")
    for (const none of [undefined, "", "unknown", "203.0.113.7, 10.0.0.1"]) expect(networkBucket(none)).toBe("shared")
  })
})

describe("the email", () => {
  it("is plain, with the code in the subject and body", () => {
    const email = signInEmail("ada@example.com", "01234567", "KXTR")
    expect(email.subject).toBe("0123 4567 is your Open Invoice sign-in code (KXTR)")
    for (const body of [email.text, email.html]) {
      expect(body).toContain("0123 4567")
      expect(body).toContain("KXTR")
      expect(body).toContain("10 minutes")
      expect(body).toContain("ignore this email")
    }
    expect(email.html).toContain("didn&#39;t")
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;")
  })

  it("is from the set address, and a failure is logged as a code", async () => {
    const sent: unknown[] = []
    const mailer = createMailer({ send: async (message) => sent.push(message) }, "hi@example.com")
    await mailer.send(signInEmail("ada@example.com", "01234567", "KXTR"))
    expect(sent).toMatchObject([{ to: "ada@example.com", from: { email: "hi@example.com", name: "Open Invoice" } }])
    expect(failureCode(Object.assign(new Error("ada@example.com"), { code: "E_RATE_LIMIT_EXCEEDED" }))).toBe(
      "E_RATE_LIMIT_EXCEEDED",
    )
    for (const error of [new Error("ada@example.com"), { code: "ada@example.com" }, null])
      expect(failureCode(error)).toBe("unknown")
  })
})
