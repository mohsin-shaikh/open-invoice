// Google's Gemini generateContent API.

import { postJson, ProviderError, tokenCount, UNUSABLE_CALL } from "./http.ts"
import { OUTPUT_MAX, type Provider, type ProviderOptions } from "./types.ts"

type Reply = {
  candidates?: {
    finishReason?: string
    content?: { parts?: { functionCall?: { name?: string; args?: unknown } }[] }
  }[]
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
}

export function google({ model, apiKey, fetch: send = fetch }: ProviderOptions): Provider {
  return async ({ system, command, tools, signal }) => {
    const reply = (await postJson(
      "Google",
      send,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { "x-goog-api-key": apiKey },
      // No temperature: it's deprecated on these models.
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: command }] }],
        tools: [
          {
            functionDeclarations: tools.map(({ name, description, parameters }) => ({
              name,
              description,
              parametersJsonSchema: parameters,
            })),
          },
        ],
        generationConfig: { maxOutputTokens: OUTPUT_MAX, thinkingConfig: { thinkingLevel: "minimal" } },
        store: false,
      },
      signal,
    )) as Reply
    const candidate = reply.candidates?.[0]
    if (!candidate) throw new ProviderError("Google sent no answer.")
    const calls: unknown[] = (candidate.content?.parts ?? []).flatMap((part) =>
      part?.functionCall ? [{ name: part.functionCall.name, arguments: part.functionCall.args }] : [],
    )
    // Stopped for a broken call, the token limit or a filter: that isn't "no function fits".
    if (!calls.length && candidate.finishReason !== "STOP") calls.push(UNUSABLE_CALL)
    const usage = reply.usageMetadata
    return {
      calls,
      inputTokens: tokenCount(usage?.promptTokenCount),
      outputTokens: tokenCount(usage?.candidatesTokenCount) + tokenCount(usage?.thoughtsTokenCount),
    }
  }
}
