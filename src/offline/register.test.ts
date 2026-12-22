import { afterEach, expect, test, vi } from "vitest"
import { registerServiceWorker } from "./register.ts"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test("registers the service worker and asks it to cache the loaded app", async () => {
  const postMessage = vi.fn()
  const worker = { postMessage }
  const register = vi.fn(async () => ({ active: worker }))
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register,
      ready: Promise.resolve({ active: worker }),
      controller: worker,
    },
  })

  registerServiceWorker()

  await vi.waitFor(() => expect(register).toHaveBeenCalledWith("/sw.js"))
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalled())
  const message = postMessage.mock.calls[0]?.[0] as { type: string; urls: string[] }
  expect(message.type).toBe("open-invoice-cache")
  expect(message.urls.some((url) => url.includes("sql-wasm") || url.endsWith(".wasm"))).toBe(true)
  expect(message.urls.some((url) => url.includes("huggingface.co") || url.endsWith(".onnx") || url.endsWith(".cact"))).toBe(
    false,
  )
})

test("does nothing when the browser has no service worker", () => {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: undefined,
  })
  expect(() => registerServiceWorker()).not.toThrow()
})
