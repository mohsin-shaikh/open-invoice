import { describe, expect, test } from "vitest"
import { ONLINE_TOOLS, TOOLS } from "@open-invoice/shared"
import { planWithNeedle } from "../needle/planner"
import { HANDLERS } from "./index"

const shared = new Set(TOOLS.map((tool) => tool.name))
const names = ONLINE_TOOLS.map((tool) => tool.name)

describe("online handlers", () => {
  test("every tool only the online model has, has a handler", () => {
    expect(names.filter((name) => !shared.has(name) && !Object.hasOwn(HANDLERS, name))).toEqual([])
  })

  test("every handler has a tool", () => {
    expect(Object.keys(HANDLERS).filter((name) => !names.includes(name))).toEqual([])
  })

  test("the on-device planner doesn't accept the online tools", async () => {
    const extra = ONLINE_TOOLS.filter((tool) => !shared.has(tool.name)).map((tool) => ({
      name: tool.name,
      arguments: { kind: "quote", action: "void", page: "quotes", number: "Q-0001" },
    }))
    for (const call of [...extra, { name: "go_to_page", arguments: { page: "quotes" } }]) {
      const reply = `<think>ok</think><tool_call>${JSON.stringify([call])}</tool_call>`
      const planned = await planWithNeedle("do it", { path: "/invoices", labels: [] }, async () => reply)
      expect(planned.read, call.name).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
    }
  })
})
