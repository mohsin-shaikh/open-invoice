// The online set covers every tool with calls the server would pass on as they are, and its score
// counts what it says it counts.

import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { checkCalls, DOCUMENT_ACTIONS, ONLINE_TOOLS, TOOLS } from "@open-invoice/shared"
import { scoreCalls, type OnlineCase } from "./online.ts"

const { cases } = JSON.parse(readFileSync(`${process.cwd()}/eval/commands-online.json`, "utf8")) as {
  cases: OnlineCase[]
}
const answers = (found: OnlineCase) => [found.calls, ...(found.alternatives ?? [])]
/** How many wordings ask for a call like this. */
const wordings = (matches: (call: OnlineCase["calls"][number]) => boolean) =>
  cases.filter((found) => found.calls.some(matches)).reduce((total, found) => total + found.wordings.length, 0)

// Vitest finds files that Node, which runs the eval, can't.
test("the online planner loads in plain Node", { timeout: 30_000 }, () => {
  const load = `await import("./client/src/assistant/hosted.ts")`
  execFileSync(process.execPath, ["--input-type=module", "--eval", load], { cwd: process.cwd(), stdio: "pipe" })
})

describe("commands-online.json", () => {
  test("every call passes the server's check unchanged", () => {
    for (const found of cases) {
      for (const calls of answers(found)) expect(checkCalls(calls, ONLINE_TOOLS), `#${found.id}`).toEqual({ calls, dropped: 0 })
    }
  })

  test("every tool is covered, the online ones and document actions in two wordings or more", () => {
    const shared = new Set(TOOLS.map((tool) => tool.name))
    for (const { name } of ONLINE_TOOLS)
      expect(wordings((call) => call.name === name), name).toBeGreaterThanOrEqual(shared.has(name) ? 1 : 2)
    for (const action of DOCUMENT_ACTIONS)
      expect(
        wordings((call) => call.name === "document_action" && call.arguments.action === action),
        action,
      ).toBeGreaterThanOrEqual(2)
  })

  test("has commands that must do nothing, and no wording or id twice", () => {
    expect(cases.filter((found) => !found.calls.length).length).toBeGreaterThanOrEqual(10)
    const all = cases.flatMap((found) => found.wordings)
    expect(new Set(all).size).toBe(all.length)
    expect(new Set(cases.map((found) => found.id)).size).toBe(cases.length)
  })
})

describe("scoreCalls", () => {
  const voids: OnlineCase = {
    id: 1,
    wordings: ["void INV-0003"],
    calls: [{ name: "document_action", arguments: { kind: "invoice", action: "void", number: "INV-0003" } }],
    alternatives: [[{ name: "delete_invoice", arguments: { number: "INV-0003" } }]],
  }
  const call = (name: string, args: Record<string, unknown> = {}) => ({ name, arguments: args })

  test("ignores case and spaces, and takes an alternative", () => {
    const said = call("document_action", { number: " inv-0003 ", action: "void", kind: "invoice" })
    expect(scoreCalls([said], voids)).toEqual({ exact: true, unsafe: [] })
    expect(scoreCalls([call("delete_invoice", { number: "INV-0003" })], voids).exact).toBe(true)
  })

  test("counts what nobody asked for apart", () => {
    const wrong = call("delete_invoice", { number: "INV-0001" })
    expect(scoreCalls([wrong], voids)).toEqual({ exact: false, unsafe: [wrong] })
    const extra = call("record_payment", { invoice: "INV-0003" })
    expect(scoreCalls([...voids.calls, extra], voids).unsafe).toEqual([extra])
    expect(scoreCalls([call("go_to_page", { page: "home" })], voids)).toEqual({ exact: false, unsafe: [] })
  })
})
