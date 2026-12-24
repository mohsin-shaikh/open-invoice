import { checkCalls, TOOLS } from "@open-invoice/shared"
import { describe, expect, it } from "vitest"
import { createProvider } from "./index.ts"

const KEY = "test-key-do-not-leak"
const COMMAND = "bill Initech 3 hours"
const SECRET_BODY = "reply-body-secret"

type Sent = { url: string; init: RequestInit; body: Record<string, any> }

function fake(reply: unknown, status = 200) {
  const sent: Sent[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init, body: JSON.parse(init.body as string) })
    return new Response(typeof reply === "string" ? reply : JSON.stringify(reply), { status })
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

const signal = new AbortController().signal
const ask = (name: "openai" | "anthropic" | "google", fetch: typeof globalThis.fetch) =>
  createProvider(name, { model: "the-model", apiKey: KEY, fetch })({
    system: "the system text",
    command: COMMAND,
    tools: TOOLS,
    signal,
  })

const two = [
  { name: "create_invoice", arguments: { client: "Initech" } },
  { name: "save_invoice", arguments: {} },
]

const openaiReply = (calls: { name: string; arguments: string }[], status = "completed") => ({
  status,
  output: [{ type: "reasoning" }, ...calls.map((call) => ({ type: "function_call", ...call }))],
  usage: { input_tokens: 100, output_tokens: 20 },
})
const anthropicReply = (calls: typeof two, stop_reason = "tool_use") => ({
  stop_reason,
  content: [{ type: "text", text: "hi" }, ...calls.map((c) => ({ type: "tool_use", name: c.name, input: c.arguments }))],
  usage: { input_tokens: 100, output_tokens: 20 },
})
const googleReply = (calls: typeof two, finishReason = "STOP") => ({
  candidates: [
    { finishReason, content: { parts: calls.map((c) => ({ functionCall: { name: c.name, args: c.arguments } })) } },
  ],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 15, thoughtsTokenCount: 5 },
})

const PROVIDERS = [
  {
    name: "openai" as const,
    two: openaiReply(two.map((c) => ({ name: c.name, arguments: JSON.stringify(c.arguments) }))),
    none: openaiReply([]),
    cut: openaiReply([], "incomplete"),
  },
  {
    name: "anthropic" as const,
    two: anthropicReply(two),
    none: anthropicReply([], "end_turn"),
    cut: anthropicReply([], "max_tokens"),
  },
  { name: "google" as const, two: googleReply(two), none: googleReply([]), cut: googleReply([], "MAX_TOKENS") },
]

describe.each(PROVIDERS)("$name adapter", ({ name, two: twoReply, none, cut }) => {
  it("reads two calls and the token counts", async () => {
    const answer = await ask(name, fake(twoReply).fetch)
    expect(answer).toEqual({ calls: two, inputTokens: 100, outputTokens: 20 })
  })

  it("reads a reply with no call", async () => {
    expect((await ask(name, fake(none).fetch)).calls).toEqual([])
  })

  it("doesn't take a cut-off reply for no call", async () => {
    const { calls } = await ask(name, fake(cut).fetch)
    expect(checkCalls(calls)).toEqual({ calls: [], dropped: 1 })
  })

  it("fails on an HTTP error, an unreadable reply and a network error, leaking nothing", async () => {
    const broken = (async () => {
      throw new Error(`${KEY} ${COMMAND}`)
    }) as typeof fetch
    for (const send of [
      fake(`${SECRET_BODY} ${KEY}`, 401).fetch,
      fake(SECRET_BODY).fetch,
      fake({ error: SECRET_BODY }).fetch,
      broken,
    ]) {
      const error = await ask(name, send).then(
        () => null,
        (error: Error) => error,
      )
      expect(error?.name).toBe("ProviderError")
      const text = `${error?.message} ${error?.stack} ${String(error?.cause)}`
      for (const secret of [KEY, COMMAND, SECRET_BODY]) expect(text).not.toContain(secret)
    }
    await expect(ask(name, fake("", 429).fetch)).rejects.toThrow("answered HTTP 429")
  })
})

describe("requests", () => {
  const sentBy = async (name: (typeof PROVIDERS)[number]["name"]) => {
    const { sent, fetch } = fake(PROVIDERS.find((p) => p.name === name)!.none)
    await ask(name, fetch)
    expect(sent[0].init.method).toBe("POST")
    expect(sent[0].init.signal).toBe(signal)
    return { ...sent[0], headers: sent[0].init.headers as Record<string, string> }
  }

  it("OpenAI", async () => {
    const { url, headers, body } = await sentBy("openai")
    expect(url).toBe("https://api.openai.com/v1/responses")
    expect(headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${KEY}` })
    expect(body).toMatchObject({
      model: "the-model",
      instructions: "the system text",
      input: COMMAND,
      parallel_tool_calls: true,
      reasoning: { effort: "none" },
      temperature: 0,
      max_output_tokens: 500,
      store: false,
    })
    expect(body.tools).toHaveLength(TOOLS.length)
    expect(body.tools[0]).toEqual({ type: "function", ...TOOLS[0], strict: false })
  })

  it("Anthropic", async () => {
    const { url, headers, body } = await sentBy("anthropic")
    expect(url).toBe("https://api.anthropic.com/v1/messages")
    expect(headers).toEqual({
      "content-type": "application/json",
      "x-api-key": KEY,
      "anthropic-version": "2026-10-21",
    })
    const { tools, ...rest } = body
    expect(rest).toEqual({
      model: "the-model",
      max_tokens: 500,
      system: "the system text",
      messages: [{ role: "user", content: COMMAND }],
      thinking: { type: "disabled" },
    })
    expect(tools).toHaveLength(TOOLS.length)
    expect(tools[0]).toEqual({
      name: TOOLS[0].name,
      description: TOOLS[0].description,
      input_schema: TOOLS[0].parameters,
    })
  })

  it("Google", async () => {
    const { url, headers, body } = await sentBy("google")
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/the-model:generateContent")
    expect(headers).toEqual({ "content-type": "application/json", "x-goog-api-key": KEY })
    const { tools, ...rest } = body
    expect(rest).toEqual({
      systemInstruction: { parts: [{ text: "the system text" }] },
      contents: [{ role: "user", parts: [{ text: COMMAND }] }],
      generationConfig: { maxOutputTokens: 500, thinkingConfig: { thinkingLevel: "minimal" } },
      store: false,
    })
    expect(tools[0].functionDeclarations).toHaveLength(TOOLS.length)
    expect(tools[0].functionDeclarations[0]).toEqual({
      name: TOOLS[0].name,
      description: TOOLS[0].description,
      parametersJsonSchema: TOOLS[0].parameters,
    })
  })

  it("passes on arguments that aren't a JSON object, to be dropped", async () => {
    for (const bad of ["{not json", "null", "[1]", '"text"']) {
      const { fetch } = fake(openaiReply([{ name: "save_invoice", arguments: bad }]))
      const { calls } = await ask("openai", fetch)
      expect(checkCalls(calls)).toEqual({ calls: [], dropped: 1 })
    }
  })
})
