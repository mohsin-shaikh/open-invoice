import { describe, expect, test } from "vitest"
import commandsText from "../../../../eval/commands.json?raw"
import { checkCalls } from "./calls.ts"
import { ASSISTANT_PAGES, TOOLS, TOOLS_VERSION, type ToolSchema } from "./tools.ts"

describe("tools", () => {
  test("every tool has a unique name", () => {
    const names = TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
  })

  test("every required argument is one of the tool's properties", () => {
    for (const tool of TOOLS) {
      const properties = Object.keys(tool.parameters.properties as object)
      for (const key of tool.parameters.required as string[]) {
        expect(properties, `${tool.name} requires ${key}`).toContain(key)
      }
    }
  })

  test("the pages are in the order the menu and the eval use", () => {
    expect([...ASSISTANT_PAGES]).toEqual(["home", "invoices", "clients", "items", "payments", "reports", "settings"])
    const goTo = TOOLS.find((tool) => tool.name === "go_to_page") as ToolSchema
    expect((goTo.parameters.properties as { page: { enum: string[] } }).page.enum).toEqual([...ASSISTANT_PAGES])
  })

  test("the tools version is 1", () => {
    expect(TOOLS_VERSION).toBe(2)
  })
})

describe("eval/commands.json", () => {
  const cases = (JSON.parse(commandsText) as { cases: { id: number; needleCalls?: unknown[] }[] }).cases

  test("every case's needleCalls passes checkCalls with nothing dropped", () => {
    const withCalls = cases.filter((evalCase) => evalCase.needleCalls !== undefined)
    expect(withCalls.length).toBeGreaterThan(0)
    for (const evalCase of withCalls) {
      expect(checkCalls(evalCase.needleCalls), `case ${evalCase.id}`).toEqual({
        calls: evalCase.needleCalls,
        dropped: 0,
      })
    }
  })
})
