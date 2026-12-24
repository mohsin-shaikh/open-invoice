import type { ProviderName } from "../config.ts"
import { anthropic } from "./anthropic.ts"
import { google } from "./google.ts"
import { openai } from "./openai.ts"
import type { Provider, ProviderOptions } from "./types.ts"

const ADAPTERS: Record<ProviderName, (options: ProviderOptions) => Provider> = { openai, anthropic, google }

export const createProvider = (name: ProviderName, options: ProviderOptions) => ADAPTERS[name](options)
