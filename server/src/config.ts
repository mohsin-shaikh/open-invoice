// The environment, read and checked once.

import { resolve } from "node:path"
import { PER_DAY, PER_MINUTE } from "./limits.ts"

export const PROVIDERS = {
  openai: {
    display: "OpenAI",
    keyVariable: "OPENAI_API_KEY",
    model: "gpt-6-luna",
    termsUrl: "https://developers.openai.com/api/docs/guides/your-data",
  },
  anthropic: {
    display: "Anthropic",
    keyVariable: "ANTHROPIC_API_KEY",
    model: "claude-haiku-5-5",
    termsUrl: "https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training",
  },
  google: {
    display: "Google",
    keyVariable: "GEMINI_API_KEY",
    model: "gemini-3.5-flash-lite",
    termsUrl: "https://ai.google.dev/gemini-api/terms",
  },
} as const

export type ProviderName = keyof typeof PROVIDERS

export const CODE_MIN = 20

export type Config = {
  port: number
  // null when no provider is chosen or its key is missing.
  assistant: { provider: ProviderName; model: string; apiKey: string } | null
  accessCodes: string[]
  dailyTokens: number
  codePerMinute: number
  codePerDay: number
  staticDir: string
}

const isProvider = (name: string): name is ProviderName => Object.hasOwn(PROVIDERS, name)

function wholeNumber(name: string, text: string | undefined, fallback: number, max: number) {
  if (!text) return fallback
  const value = Number(text)
  if (!/^\d+$/.test(text) || value > max) throw new Error(`${name} must be a whole number from 0 to ${max}.`)
  return value
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const get = (name: string) => env[name]?.trim() || undefined

  const provider = get("ASSISTANT_PROVIDER")
  if (provider !== undefined && !isProvider(provider))
    throw new Error(`ASSISTANT_PROVIDER must be one of ${Object.keys(PROVIDERS).join(", ")}.`)
  const apiKey = provider && get(PROVIDERS[provider].keyVariable)

  const accessCodes = (get("ACCESS_CODES") ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean)
  const short = accessCodes.findIndex((code) => code.length < CODE_MIN)
  // Names the code by its place, so it isn't printed.
  if (short !== -1)
    throw new Error(`Access code ${short + 1} in ACCESS_CODES is too short. Each needs at least ${CODE_MIN} characters.`)

  return {
    port: wholeNumber("PORT", get("PORT"), 8787, 65535),
    assistant:
      provider && apiKey ? { provider, apiKey, model: get("ASSISTANT_MODEL") ?? PROVIDERS[provider].model } : null,
    accessCodes,
    dailyTokens: wholeNumber("DAILY_TOKENS", get("DAILY_TOKENS"), 2_000_000, Number.MAX_SAFE_INTEGER),
    codePerMinute: wholeNumber("CODE_PER_MINUTE", get("CODE_PER_MINUTE"), PER_MINUTE, Number.MAX_SAFE_INTEGER),
    codePerDay: wholeNumber("CODE_PER_DAY", get("CODE_PER_DAY"), PER_DAY, Number.MAX_SAFE_INTEGER),
    staticDir: resolve(get("STATIC_DIR") ?? resolve(import.meta.dirname, "../../client/dist")),
  }
}
