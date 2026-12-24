// OpenAI's Responses API.

import { postJson, ProviderError, tokenCount, UNUSABLE_CALL } from "./http.ts"
import { OUTPUT_MAX, type Provider, type ProviderOptions } from "./types.ts"

type Reply = {
  status?: string
  output?: { type?: string; name?: string; arguments?: string }[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

// A string that isn't a JSON object is passed on as it is, so the check drops the call.
function parseArguments(text: string | undefined): unknown {
  try {
    const value: unknown = JSON.parse(text ?? "")
    return typeof value === "object" && value !== null ? value : text
  } catch {
    return text ?? ""
  }
}

export function openai({ model, apiKey, fetch: send = fetch }: ProviderOptions): Provider {
  return async ({ system, command, tools, signal }) => {
    const reply = (await postJson(
      "OpenAI",
      send,
      "https://api.openai.com/v1/responses",
      { authorization: `Bearer ${apiKey}` },
      {
        model,
        instructions: system,
        input: command,
        // Strict mode would make every argument required.
        tools: tools.map((tool) => ({ type: "function", ...tool, strict: false })),
        parallel_tool_calls: true,
        reasoning: { effort: "none" },
        // Allowed only while reasoning is off.
        temperature: 0,
        max_output_tokens: OUTPUT_MAX,
        store: false,
      },
      signal,
    )) as Reply
    if (!Array.isArray(reply.output) || reply.status === "failed") throw new ProviderError("OpenAI sent no answer.")
    const calls: unknown[] = reply.output
      .filter((item) => item?.type === "function_call")
      .map((item) => ({ name: item.name, arguments: parseArguments(item.arguments) }))
    // Cut off before any call: that isn't the same as "no function fits".
    if (!calls.length && reply.status === "incomplete") calls.push(UNUSABLE_CALL)
    return {
      calls,
      inputTokens: tokenCount(reply.usage?.input_tokens),
      outputTokens: tokenCount(reply.usage?.output_tokens),
    }
  }
}
