import { describe, expect, it } from "vitest"
import { readConfig } from "./config.ts"

const code = "c".repeat(20)

describe("config", () => {
  it("has defaults, with the assistant off", () => {
    expect(readConfig({})).toEqual({
      cloud: null,
      invoiceOrigin: null,
      assistant: null,
      accessCodes: [],
      dailyTokens: 2_000_000,
      codePerMinute: 20,
      codePerDay: 300,
    })
  })

  it("picks each provider's model and key", () => {
    for (const [provider, key, model] of [
      ["openai", "OPENAI_API_KEY", "gpt-6-luna"],
      ["anthropic", "ANTHROPIC_API_KEY", "claude-haiku-5-5"],
      ["google", "GEMINI_API_KEY", "gemini-3.5-flash-lite"],
    ]) {
      expect(readConfig({ ASSISTANT_PROVIDER: provider, [key]: "k" }).assistant).toEqual({
        provider,
        model,
        apiKey: "k",
      })
      expect(readConfig({ ASSISTANT_PROVIDER: provider }).assistant).toBeNull()
    }
    const set = readConfig({ ASSISTANT_PROVIDER: "openai", OPENAI_API_KEY: "k", ASSISTANT_MODEL: "another" })
    expect(set.assistant?.model).toBe("another")
  })

  it("reads the codes and the budget", () => {
    const config = readConfig({ ACCESS_CODES: ` ${code} , ,${code}2`, DAILY_TOKENS: "5" })
    expect(config).toMatchObject({ accessCodes: [code, `${code}2`], dailyTokens: 5 })
  })

  it("reads the limits for one code", () => {
    const config = readConfig({ CODE_PER_MINUTE: "5", CODE_PER_DAY: "1000" })
    expect(config).toMatchObject({ codePerMinute: 5, codePerDay: 1000 })
    expect(() => readConfig({ CODE_PER_MINUTE: "1.5" })).toThrow("CODE_PER_MINUTE")
    expect(() => readConfig({ CODE_PER_DAY: "-1" })).toThrow("CODE_PER_DAY")
  })

  it("refuses a short code without printing it", () => {
    let message = ""
    try {
      readConfig({ ACCESS_CODES: `${code},short-secret` })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain("Access code 2 in ACCESS_CODES is too short")
    expect(message).not.toContain("short-secret")
  })

  it("takes INVOICE_ORIGIN as an https origin alone, or http on localhost", () => {
    const cloud = { AUTH_SECRET: "s".repeat(32), INVITED_EMAILS: "a@example.com", EMAIL_FROM: "b@example.com" }
    for (const [given, read] of [
      ["https://pay.example.com", "https://pay.example.com"],
      [" https://Pay.Example.com/ ", "https://pay.example.com"],
      ["https://pay.example.com:8443", "https://pay.example.com:8443"],
      ["http://localhost:8787", "http://localhost:8787"],
    ]) {
      const config = readConfig({ ...cloud, INVOICE_ORIGIN: given })
      expect(config.invoiceOrigin, given).toBe(read)
      expect(config.cloud).not.toHaveProperty("problem")
    }
    for (const bad of [
      "pay.example.com",
      "http://pay.example.com",
      "http://127.0.0.1:8787",
      "http://localhost.example.com",
      "https://pay.example.com/i",
      "https://pay.example.com?x=1",
      "https://pay.example.com#x",
      "https://user@pay.example.com",
      "ftp://pay.example.com",
    ]) {
      const config = readConfig({ ...cloud, INVOICE_ORIGIN: bad })
      expect(config.invoiceOrigin, bad).toBeNull()
      expect(config.cloud, bad).toEqual({ problem: expect.stringContaining("INVOICE_ORIGIN") })
    }
    // With the cloud off there's nothing for it to break.
    expect(readConfig({ INVOICE_ORIGIN: "nonsense" })).toMatchObject({ cloud: null, invoiceOrigin: null })
  })

  it("refuses values it can't use", () => {
    expect(() => readConfig({ ASSISTANT_PROVIDER: "other" })).toThrow("ASSISTANT_PROVIDER")
    expect(() => readConfig({ ASSISTANT_PROVIDER: "toString" })).toThrow("ASSISTANT_PROVIDER")
    expect(() => readConfig({ DAILY_TOKENS: "eighty" })).toThrow("DAILY_TOKENS")
    expect(() => readConfig({ DAILY_TOKENS: "-1" })).toThrow("DAILY_TOKENS")
  })
})
