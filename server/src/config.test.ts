import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { readConfig } from "./config.ts"

const code = "c".repeat(20)

describe("config", () => {
  it("has defaults, with the assistant off", () => {
    expect(readConfig({})).toEqual({
      port: 8787,
      assistant: null,
      accessCodes: [],
      dailyTokens: 2_000_000,
      codePerMinute: 20,
      codePerDay: 300,
      staticDir: resolve(import.meta.dirname, "../../client/dist"),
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

  it("reads the codes, the port and the budget", () => {
    const config = readConfig({ ACCESS_CODES: ` ${code} , ,${code}2`, PORT: "9000", DAILY_TOKENS: "5" })
    expect(config).toMatchObject({ accessCodes: [code, `${code}2`], port: 9000, dailyTokens: 5 })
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

  it("refuses values it can't use", () => {
    expect(() => readConfig({ ASSISTANT_PROVIDER: "other" })).toThrow("ASSISTANT_PROVIDER")
    expect(() => readConfig({ ASSISTANT_PROVIDER: "toString" })).toThrow("ASSISTANT_PROVIDER")
    expect(() => readConfig({ PORT: "eighty" })).toThrow("PORT")
    expect(() => readConfig({ PORT: "70000" })).toThrow("PORT")
    expect(() => readConfig({ DAILY_TOKENS: "-1" })).toThrow("DAILY_TOKENS")
  })
})
