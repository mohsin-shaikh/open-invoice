import { afterEach, describe, expect, test, vi } from "vitest"
import { assistantShown } from "./flag"
import { createSetup } from "./setup"

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("the setup", () => {
  test("is kept in this browser, and starts off", () => {
    const setup = createSetup()
    expect(setup.getState()).toEqual({ on: false, code: "" })
    expect(setup.getState()).toBe(setup.getState())
    setup.turnOn("  abc  ")
    expect(createSetup().getState()).toEqual({ on: true, code: "abc" })
    setup.turnOff()
    expect(createSetup().getState()).toEqual({ on: false, code: "" })
    expect(localStorage.length).toBe(0)
  })

  test.each([
    ["online with a code stays on", "online", "abc", true],
    ["the on-device choice is off", "device", "abc", false],
    ["online without a code is off", "online", null, false],
    ["a code alone is off", null, "abc", false],
  ])("from what's already stored: %s", (_, model, code, on) => {
    if (model) localStorage.setItem("assistant:model", model)
    if (code) localStorage.setItem("assistant:access-code", code)
    expect(createSetup().getState().on).toBe(on)
  })

  test("lasts for the visit when storage is blocked", () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError")
    }
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked)
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked)
    const setup = createSetup()
    setup.turnOn("abc")
    expect(setup.getState().on).toBe(true)
    setup.turnOff()
  })
})

describe("whether the assistant shows", () => {
  const at = (query: string) => window.history.replaceState(null, "", `/${query}`)

  test("by default, until it is hidden", () => {
    expect(assistantShown()).toBe(true)
    at("?assistant=off")
    expect(assistantShown()).toBe(false)
    at("")
    expect(assistantShown()).toBe(false)
    at("?assistant")
    expect(assistantShown()).toBe(true)
  })
})
