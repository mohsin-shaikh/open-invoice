import { afterEach, describe, expect, test, vi } from "vitest"
import { createChoice } from "./choice"
import { assistantEnabled, assistantShown } from "./flag"

afterEach(() => vi.restoreAllMocks())

describe("the choice", () => {
  test("is kept in this browser, and starts unchosen", () => {
    const choice = createChoice()
    expect(choice.getState()).toEqual({ model: null, code: "", keepOffline: false })
    expect(choice.getState()).toBe(choice.getState())
    choice.setModel("online")
    choice.setCode("  abc  ")
    choice.setKeepOffline(true)
    expect(createChoice().getState()).toEqual({ model: "online", code: "abc", keepOffline: true })
  })

  test("lasts for the visit when storage is blocked", () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError")
    }
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked)
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked)
    const choice = createChoice()
    choice.setModel("device")
    expect(choice.getState().model).toBe("device")
  })
})

describe("whether the assistant shows", () => {
  const at = (query: string) => window.history.replaceState(null, "", `/next${query}`)

  test("on /next by default, in the old app only when switched on", () => {
    expect(assistantShown()).toBe(true)
    expect(assistantEnabled()).toBe(false)
    at("?assistant=off")
    expect(assistantShown()).toBe(false)
    at("")
    expect(assistantShown()).toBe(false)
    at("?assistant")
    expect(assistantShown()).toBe(true)
    expect(assistantEnabled()).toBe(true)
  })
})
