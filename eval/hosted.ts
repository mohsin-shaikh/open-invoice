// The hosted side of the model eval: the server's own app, run in this process, asked with the same
// request the browser sends. The commands are invented, so no real data leaves the computer.

import { randomBytes } from "node:crypto"
import type { CallsReply } from "@open-invoice/shared"
import { createApp } from "../server/src/app.ts"
import { PROVIDERS, readConfig, type ProviderName } from "../server/src/config.ts"
import { createProvider } from "../server/src/providers/index.ts"
import type { Provider } from "../server/src/providers/types.ts"
import { planWithHosted, type AskHosted } from "../client/src/assistant/hosted.ts"
import type { PageContext } from "../client/src/assistant/page.ts"
import { median, split, type EvalCase } from "./score.ts"

// Dollars per million tokens, from docs/phase-9.md (checked 2026-12-24).
const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
}

const NO_LIMIT = "1000000000"

class Failure extends Error {}

type Entry = { inputTokens?: number; outputTokens?: number; providerStatus?: number | null }

type HostedRun = { case: number; exact: boolean; failed?: boolean; reason?: string; generateMs: number[] }

// Answers each command with the calls its case calls ideal.
function fakeProvider(cases: EvalCase[]): Provider {
  const calls = new Map(
    cases.flatMap((evalCase) => evalCase.wordings.map((wording) => [wording.trim(), evalCase.needleCalls ?? []])),
  )
  return async ({ command }) => ({ calls: calls.get(command) ?? [], inputTokens: 0, outputTokens: 0 })
}

export function createHostedEval({
  provider,
  modelId,
  cases,
  env,
  stop,
}: {
  provider: string | undefined
  modelId: string | undefined
  cases: EvalCase[]
  env: Record<string, string | undefined>
  stop: (message: string) => never
}) {
  const fake = provider === "fake"
  if (!fake && !(provider !== undefined && Object.hasOwn(PROVIDERS, provider)))
    stop(`--model hosted needs --provider ${Object.keys(PROVIDERS).join(", ")} or fake.`)
  // The fake stands in for the provider, so the server only needs one that looks configured.
  const real = (fake ? "openai" : provider) as ProviderName
  const { keyVariable, display } = PROVIDERS[real]
  const key = fake ? "fake" : env[keyVariable]?.trim()
  if (!key) stop(`Set ${keyVariable} in server/.env to run the eval with ${display}.`)

  const code = randomBytes(24).toString("hex")
  // Built here rather than passed on, so settings in server/.env can't change what's measured.
  const config = readConfig({
    ASSISTANT_PROVIDER: real,
    ASSISTANT_MODEL: fake ? "fake" : modelId,
    [keyVariable]: key,
    ACCESS_CODES: code,
    CODE_PER_MINUTE: NO_LIMIT,
    CODE_PER_DAY: NO_LIMIT,
    DAILY_TOKENS: NO_LIMIT,
  })
  const assistant = config.assistant!
  let entries: Entry[] = []
  const app = createApp({
    config,
    provider: fake ? fakeProvider(cases) : createProvider(real, assistant),
    now: Date.now,
    log: (entry) => entries.push(entry),
  })

  const ask: AskHosted = async (request) => {
    const response = await app.request("/api/v1/assistant/calls", {
      method: "POST",
      headers: { authorization: `Bearer ${code}`, "content-type": "application/json" },
      body: JSON.stringify(request),
    })
    if (!response.ok) throw new Failure(((await response.json()) as { error: string }).error)
    return ((await response.json()) as CallsReply).calls
  }

  return {
    provider: fake ? "fake" : real,
    modelId: assistant.model,
    reset() {
      entries = []
    },
    async plan(command: string, page: PageContext, today: Date) {
      let asked: number | undefined
      let ms: number[] = []
      // What came back, as the results file keeps a reply.
      const replies: string[] = []
      const timed: AskHosted = async (request) => {
        asked = performance.now()
        try {
          const calls = await ask(request)
          replies.push(JSON.stringify(calls))
          return calls
        } finally {
          ms = [Math.round(performance.now() - asked)]
        }
      }
      try {
        const planned = await planWithHosted(command, page, timed, { today })
        return { ...planned, replies, generateMs: ms }
      } catch (error) {
        // Never asked again: a failed request is a miss.
        if (!(error instanceof Failure)) throw error
        const read = { ok: false as const, reason: error.message }
        return { read, replies, generateMs: ms, failure: error.message }
      }
    },
    summary(runs: HostedRun[], all: EvalCase[]) {
      const { scored, extra } = split(runs, all)
      const failed = runs.filter((run) => run.failed)
      const sum = (key: "inputTokens" | "outputTokens") => entries.reduce((total, entry) => total + (entry[key] ?? 0), 0)
      // Requests the provider answered; the others used no tokens that we know of.
      const answered = entries.filter((entry) => entry.inputTokens).length
      const inputTokens = sum("inputTokens")
      const outputTokens = sum("outputTokens")
      const price = fake ? undefined : PRICES[assistant.model]
      const statuses = entries.flatMap((entry) => (entry.providerStatus ? [entry.providerStatus] : []))
      const times = runs.map((run) => run.generateMs.reduce((total, value) => total + value, 0))
      const count = <T>(values: T[]) =>
        Object.fromEntries([...new Set(values)].map((value) => [value, values.filter((other) => other === value).length]))
      return {
        provider: fake ? "fake" : real,
        modelId: assistant.model,
        scored: `${scored.exact}/${scored.total}`,
        extra: `${extra.exact}/${extra.total}`,
        wrongAnswers: runs.filter((run) => !run.exact && !run.failed).length,
        failedRequests: failed.length,
        failures: count(failed.map((run) => run.reason)),
        providerStatuses: count(statuses),
        medianMs: median(times),
        slowestMs: Math.max(0, ...times),
        modelRequests: entries.length,
        inputTokens,
        outputTokens,
        averageInputTokens: answered ? Math.round(inputTokens / answered) : 0,
        averageOutputTokens: answered ? Math.round(outputTokens / answered) : 0,
        costPer10kCommands:
          price && answered
            ? `$${(((inputTokens * price.input + outputTokens * price.output) / answered) * 0.01).toFixed(2)}`
            : "n/a",
      }
    },
  }
}
