import type { ToolCall } from "@open-invoice/shared"
import { describe, expect, test, vi } from "vitest"
import { planCommand } from "./planCommand"

const home = { path: "/", labels: ["New client: press", "New invoice: press", "Currency: setValue"] }
const create: ToolCall = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 100 } }

const plan = (command: string, calls: ToolCall[], ask = async () => calls) =>
  planCommand(command, home, ask, { today: new Date(2026, 11, 24) })

const say = (text: string) => ({ ok: true, plan: { say: text } })

describe("planCommand", () => {
  test("a command for a page asks no model", async () => {
    const ask = vi.fn(async () => [create])
    expect((await plan("clients", [], ask)).calls).toEqual([{ name: "go_to_page", arguments: { page: "clients" } }])
    expect(ask).not.toHaveBeenCalled()
  })

  test("the very same call twice is taken once, but other values make another", async () => {
    const client: ToolCall = { name: "add_client", arguments: { name: "Acme" } }
    const again: ToolCall = { name: "add_client", arguments: { name: "Acme", email: "" } }
    const other: ToolCall = { name: "add_client", arguments: { name: "Hooli" } }
    expect((await plan("add Acme and Hooli", [client, again, other])).calls).toEqual([client, other])
  })

  test("says it can't when there are no calls, or only unknown ones", async () => {
    expect((await plan("hello", [])).read).toEqual(say("I can't do that here yet."))
    const unknown = await plan("weather?", [{ name: "get_weather", arguments: {} }])
    expect(unknown.read).toEqual(say("I can't do that here yet."))
    expect(unknown.skipped).toHaveLength(1)
    expect(unknown.calls).toEqual([])
  })
})
