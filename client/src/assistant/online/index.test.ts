import { describe, expect, test } from "vitest"
import { ONLINE_TOOLS, TOOLS } from "@open-invoice/shared"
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
})
