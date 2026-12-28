// The settings, read and checked once: the Worker's env, or a plain object.

import { readEmail } from "./cloud/address.ts"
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

export const SECRET_MIN = 32

// null when the cloud is off, and `problem` names a wrong setting, never its value. Neither stops the rest.
export type CloudConfig =
  | { secret: string; invited: string[]; from: string; reportTo?: string }
  | { problem: string }
  | null

export type Config = {
  cloud: CloudConfig
  // Where the invoice page is served on its own, or null to serve everything at one address.
  invoiceOrigin: string | null
  // null when no provider is chosen or its key is missing.
  assistant: { provider: ProviderName; model: string; apiKey: string } | null
  accessCodes: string[]
  dailyTokens: number
  codePerMinute: number
  codePerDay: number
}

const isProvider = (name: string): name is ProviderName => Object.hasOwn(PROVIDERS, name)

function wholeNumber(name: string, text: string | undefined, fallback: number, max: number) {
  if (!text) return fallback
  const value = Number(text)
  if (!/^\d+$/.test(text) || value > max) throw new Error(`${name} must be a whole number from 0 to ${max}.`)
  return value
}

// An origin alone, so a link is it and a path. Plain http only for a computer's own address.
export function readOrigin(text: string | undefined): string | null {
  const given = text?.trim().replace(/\/$/, "")
  if (!given || !URL.canParse(given)) return null
  const url = new URL(given)
  const safe = url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")
  return safe && url.origin === given.toLowerCase() ? url.origin : null
}

function readCloud(get: (name: string) => string | undefined): CloudConfig {
  const names = ["AUTH_SECRET", "INVITED_EMAILS", "EMAIL_FROM"]
  const missing = names.filter((name) => !get(name))
  if (missing.length === names.length) return null
  if (missing.length) return { problem: `The cloud also needs ${missing.join(" and ")}.` }

  const secret = get("AUTH_SECRET")!
  if (secret.length < SECRET_MIN) return { problem: `AUTH_SECRET needs at least ${SECRET_MIN} characters.` }
  const entries = get("INVITED_EMAILS")!
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
  const invited = entries.map(readEmail)
  // Names the entry by its place, so it isn't printed.
  const bad = invited.indexOf(null)
  if (bad !== -1) return { problem: `Entry ${bad + 1} in INVITED_EMAILS isn't an email address.` }
  if (!invited.length) return { problem: "INVITED_EMAILS has no address." }
  const from = readEmail(get("EMAIL_FROM"))
  if (!from) return { problem: "EMAIL_FROM must be an email address alone, with no name." }
  if (get("INVOICE_ORIGIN") && !readOrigin(get("INVOICE_ORIGIN")))
    return { problem: "INVOICE_ORIGIN must be an https address with nothing after the host." }
  const report = get("REPORT_EMAIL")
  const reportTo = readEmail(report)
  if (report && !reportTo) return { problem: "REPORT_EMAIL must be an email address alone, with no name." }
  return { secret, invited: invited as string[], from, ...(reportTo ? { reportTo } : {}) }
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
    cloud: readCloud(get),
    invoiceOrigin: readOrigin(get("INVOICE_ORIGIN")),
    assistant:
      provider && apiKey ? { provider, apiKey, model: get("ASSISTANT_MODEL") ?? PROVIDERS[provider].model } : null,
    accessCodes,
    dailyTokens: wholeNumber("DAILY_TOKENS", get("DAILY_TOKENS"), 2_000_000, Number.MAX_SAFE_INTEGER),
    codePerMinute: wholeNumber("CODE_PER_MINUTE", get("CODE_PER_MINUTE"), PER_MINUTE, Number.MAX_SAFE_INTEGER),
    codePerDay: wholeNumber("CODE_PER_DAY", get("CODE_PER_DAY"), PER_DAY, Number.MAX_SAFE_INTEGER),
  }
}
