import type { ToolSchema } from "@open-invoice/shared"

export const OUTPUT_MAX = 500

export type ProviderRequest = { system: string; command: string; tools: ToolSchema[]; signal: AbortSignal }

// calls is what the model answered, unchecked: run checkCalls on it.
export type ProviderAnswer = { calls: unknown[]; inputTokens: number; outputTokens: number }

export type Provider = (request: ProviderRequest) => Promise<ProviderAnswer>

export type ProviderOptions = { model: string; apiKey: string; fetch?: typeof fetch }
