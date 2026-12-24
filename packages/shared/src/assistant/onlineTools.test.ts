import { describe, expect, test } from "vitest"
import { checkCalls } from "./calls.ts"
import { ONLINE_PAGES, ONLINE_TOOLS } from "./onlineTools.ts"
import { ASSISTANT_PAGES, TOOLS } from "./tools.ts"

describe("ONLINE_TOOLS", () => {
  test("every tool has its own name, and requires only what it has", () => {
    const names = ONLINE_TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const tool of ONLINE_TOOLS) {
      const properties = Object.keys(tool.parameters.properties as object)
      for (const key of tool.parameters.required as string[]) expect(properties, tool.name).toContain(key)
    }
  })

  test("is the on-device list, with a longer go_to_page, and more after it", () => {
    for (const [index, tool] of TOOLS.entries()) {
      if (tool.name === "go_to_page") expect(ONLINE_TOOLS[index].name).toBe("go_to_page")
      else expect(ONLINE_TOOLS[index]).toBe(tool)
    }
    expect(ONLINE_PAGES.slice(0, ASSISTANT_PAGES.length)).toEqual([...ASSISTANT_PAGES])
  })

  test("the checks take the list they're given", () => {
    const calls = [{ name: "open_record", arguments: { kind: "quote", number: "Q-0001" } }]
    expect(checkCalls(calls)).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls(calls, ONLINE_TOOLS)).toEqual({ calls, dropped: 0 })
    const boolean = { name: "t", description: "", parameters: { type: "object", properties: { on: { type: "boolean" } }, required: ["on"] } }
    for (const [given, on] of [[true, true], ["false", false]]) {
      expect(checkCalls([{ name: "t", arguments: { on: given } }], [boolean]).calls).toEqual([{ name: "t", arguments: { on } }])
    }
  })

  test("the on-device list is what it was", () => {
    expect(TOOLS.map(({ name, parameters }) => ({ name, parameters }))).toMatchSnapshot()
  })
})
