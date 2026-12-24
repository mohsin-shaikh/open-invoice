import { expect, test } from "vitest"
import { removeOldKeys } from "./oldKeys"

test("removes the keys nothing reads any more, and keeps the rest", () => {
  const old = ["assistant:keep-offline", "assistant:needle-3:avoid-webgpu", "assistant:needle-3:single-thread"]
  for (const key of [...old, "assistant:model", "assistant:access-code"]) localStorage.setItem(key, "1")
  removeOldKeys()
  for (const key of old) expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem("assistant:model")).toBe("1")
  expect(localStorage.getItem("assistant:access-code")).toBe("1")
})
