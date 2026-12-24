// Anthropic's Messages API.

import { postJson, ProviderError, tokenCount, UNUSABLE_CALL } from "./http.ts"
import { OUTPUT_MAX, type Provider, type ProviderOptions } from "./types.ts"

type Reply = {
  stop_reason?: string
  content?: { type?: string; name?: string; input?: unknown }[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

export function anthropic({ model, apiKey, fetch: send = fetch }: ProviderOptions): Provider {
  return async ({ system, command, tools, signal }) => {
    const reply = (await postJson(
      "Anthropic",
      send,
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": apiKey, "anthropic-version": "2026-10-21" },
      // This API version takes no temperature and has no switch for storing.
      {
        model,
        max_tokens: OUTPUT_MAX,
        system,
        messages: [{ role: "user", content: command }],
        tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
        thinking: { type: "disabled" },
      },
      signal,
    )) as Reply
    if (!Array.isArray(reply.content)) throw new ProviderError("Anthropic sent no answer.")
    const calls: unknown[] = reply.content
      .filter((block) => block?.type === "tool_use")
      .map((block) => ({ name: block.name, arguments: block.input }))
    // Cut off before any call: that isn't the same as "no function fits".
    if (!calls.length && reply.stop_reason === "max_tokens") calls.push(UNUSABLE_CALL)
    return {
      calls,
      inputTokens: tokenCount(reply.usage?.input_tokens),
      outputTokens: tokenCount(reply.usage?.output_tokens),
    }
  }
}
