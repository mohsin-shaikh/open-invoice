import type { ToolCall } from "@open-invoice/shared"
import { describe, expect, test } from "vitest"
import { planCommand, type NextCalls, type Round } from "./planCommand"

const home = { path: "/next", labels: ["New client: press", "New invoice: press", "Currency: setValue"] }
const create: ToolCall = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 100 } }

// Answers each round with the next calls (the last ones again when they run out).
function scripted(answers: ({ calls: ToolCall[] } | { error: string })[]) {
  const rounds: Round[] = []
  const next: NextCalls = async (round) => {
    rounds.push({ ...round, done: [...round.done], failed: [...round.failed] })
    return answers[Math.min(rounds.length - 1, answers.length - 1)]
  }
  return { next, rounds }
}

const plan = (command: string, model: ReturnType<typeof scripted>, page = home) =>
  planCommand(command, page, model.next, { today: new Date(2026, 11, 24), rounds: 3 })

const say = (text: string) => ({ ok: true, plan: { say: text } })

describe("planCommand", () => {
  test("works only on /next, and a command for a page asks no model", async () => {
    const model = scripted([{ calls: [create] }])
    const old = await plan("bill Acme 100", model, { path: "/invoices", labels: [] })
    expect(old.read).toEqual(say("I only work in the new app. Open /next and ask me there."))
    expect((await plan("clients", model)).calls).toEqual([{ name: "go_to_page", arguments: { page: "clients" } }])
    expect(model.rounds).toHaveLength(0)
  })

  test("tells the next round what's done, and stops when it only repeats", async () => {
    const model = scripted([{ calls: [create] }])
    const planned = await plan("bill Acme 100 for logo", model)
    expect(planned.calls).toEqual([create])
    expect(planned.read.ok).toBe(true)
    expect(model.rounds.map((round) => round.done)).toEqual([[], [create]])
  })

  test("a once-per-command call isn't taken again with other values", async () => {
    const other = { name: "create_invoice", arguments: { client: "Hooli" } }
    const model = scripted([{ calls: [create] }, { calls: [other] }])
    expect((await plan("bill Acme 100 for logo", model)).calls).toEqual([create])
    expect(model.rounds).toHaveLength(2)
  })

  test("a client said twice in one answer is added once, but equal line items are kept", async () => {
    const client: ToolCall = { name: "add_client", arguments: { name: "Acme" } }
    const again: ToolCall = { name: "add_client", arguments: { name: "Acme", email: "" } }
    const other: ToolCall = { name: "add_client", arguments: { name: "Hooli" } }
    expect((await plan("add Acme and Hooli", scripted([{ calls: [client, again, other] }]))).calls).toEqual([client, other])
    const line: ToolCall = { name: "add_line_item", arguments: { description: "logo", rate: 100 } }
    const planned = await plan("bill Acme for two logos", scripted([{ calls: [create, line, line] }]))
    expect(planned.calls).toEqual([create, line, line])
  })

  test("says it can't when there are no calls, or only unknown ones", async () => {
    expect((await plan("hello", scripted([{ calls: [] }]))).read).toEqual(say("I can't do that here yet."))
    const unknown = await plan("weather?", scripted([{ calls: [{ name: "get_weather", arguments: {} }] }]))
    expect(unknown.read).toEqual(say("I can't do that here yet."))
    expect(unknown.skipped).toHaveLength(1)
  })

  test("an error fails the first round, and ends a later one", async () => {
    expect((await plan("bill Acme", scripted([{ error: "no list" }]))).read).toEqual({ ok: false, reason: "no list" })
    const later = await plan("bill Acme 100 for logo", scripted([{ calls: [create] }, { error: "no list" }]))
    expect(later.read.ok).toBe(true)
    expect(later.calls).toEqual([create])
  })
})
