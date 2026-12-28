import { afterEach, expect, test, vi } from "vitest"
import { CloudError, createCloudApi } from "./api.ts"

afterEach(() => void vi.restoreAllMocks())

const answering = (body: unknown, status = 200, headers?: Record<string, string>) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers }))

const failure = async (run: Promise<unknown>) => {
  const error = await run.then(
    () => null,
    (thrown: unknown) => thrown
  )
  expect(error).toBeInstanceOf(CloudError)
  return error as CloudError
}

test("asks the app's own address, with its cookie", async () => {
  const fetcher = answering({ due: 5 })
  await createCloudApi({ fetcher }).tellSettled("a/b", 1)
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/cloud/invoices/a%2Fb/settled",
    expect.objectContaining({ method: "PUT", credentials: "same-origin", body: '{"amount":1}' })
  )
})

test.each([
  ["invalid_request", 400],
  ["unsupported_version", 400],
  ["not_signed_in", 401],
  ["wrong_code", 401],
  ["foreign_origin", 403],
  ["business_stopped", 403],
  ["not_found", 404],
  ["invoice_changed", 409],
  ["number_taken", 409],
  ["invoice_void", 409],
  ["too_large", 413],
  ["cloud_off", 503],
  ["bad_config", 500],
  ["internal", 500],
])("%s is one sentence about what happened and what to do", async (code, status) => {
  const api = createCloudApi({ fetcher: answering({ error: code, message: "secret detail" }, status) })
  const error = await failure(api.tellVoid("x"))
  expect(error.code).toBe(code)
  expect(error.message).toMatch(/\.$/)
  expect(error.message).not.toMatch(/secret|!/)
})

test("a number taken says the books may be an older copy", async () => {
  const api = createCloudApi({ fetcher: answering({ error: "number_taken" }, 409) })
  expect((await failure(api.tellVoid("x"))).message).toMatch(/older copy/)
})

test("a code's answer must have its request and label", async () => {
  const good = { ok: true, request: "a".repeat(43), label: "KXTR" }
  expect(await createCloudApi({ fetcher: answering(good, 200) }).requestCode("a@b.test")).toEqual(good)
  for (const bad of [{ ok: true }, { ...good, request: "short" }, { ...good, label: "kx" }, { ...good, ok: false }])
    expect((await failure(createCloudApi({ fetcher: answering(bad, 200) }).requestCode("a@b.test"))).code).toBe("reply")
})

test("too many requests says how long to wait", async () => {
  const api = createCloudApi({ fetcher: answering({ error: "rate_limited" }, 429, { "retry-after": "600" }) })
  const error = await failure(api.requestCode("a@b.test"))
  expect(error).toMatchObject({ code: "rate_limited", retryAfter: 600 })
  expect(error.message).toBe("Too many tries. Wait 10 minutes, then try again.")
})

test("no network, no answer and no sense are told apart", async () => {
  const broken = vi.fn(async () => {
    throw new TypeError("failed")
  })
  expect((await failure(createCloudApi({ fetcher: broken }).status())).code).toBe("unreachable")
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  expect((await failure(createCloudApi({ fetcher: broken }).status())).code).toBe("offline")
  const hangs = vi.fn(() => new Promise<Response>(() => {}))
  expect((await failure(createCloudApi({ fetcher: hangs, timeout: 5 }).status())).code).toBe("timeout")
  expect((await failure(createCloudApi({ fetcher: answering("<html>", 200) }).status())).code).toBe("reply")
  expect((await failure(createCloudApi({ fetcher: answering("<html>", 404) }).status())).code).toBe("reply")
})

test.each([
  [{ on: true, email: null }],
  [{ on: "yes", email: null, business_id: null }],
])("a status of the wrong shape is refused: %j", async (body) => {
  expect((await failure(createCloudApi({ fetcher: answering(body) }).status())).code).toBe("reply")
})

test("a link must be an address a browser opens as a page", async () => {
  const api = createCloudApi({ fetcher: answering({ url: "javascript:alert(1)" }) })
  expect((await failure(api.newLink("x"))).code).toBe("reply")
})

test("an event of the wrong shape is refused", async () => {
  const event = { number: 0, type: "viewed", document_id: "a", data: {}, created_at: "2026-01-01T00:00:00Z" }
  const api = createCloudApi({ fetcher: answering({ events: [event], more: false }) })
  expect((await failure(api.events(0))).code).toBe("reply")
})
