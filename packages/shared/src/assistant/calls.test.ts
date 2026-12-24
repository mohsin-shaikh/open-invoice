import { describe, expect, test } from "vitest"
import { CALLS_MAX, checkCalls, COMMAND_MAX, readCallsRequest } from "./calls.ts"
import { TOOLS_VERSION } from "./tools.ts"

const good = { version: TOOLS_VERSION, command: "bill Initech 3 hours of design at 120", page: "/", today: "2026-12-24" }

describe("readCallsRequest", () => {
  test("accepts the request as the browser sends it, with the command trimmed", () => {
    expect(readCallsRequest({ ...good, command: "  bill Initech  " })).toEqual({
      ok: true,
      request: { ...good, command: "bill Initech" },
    })
  })

  test("refuses anything that isn't a plain object", () => {
    for (const raw of [null, undefined, "bill", 3, [good], new Date(), () => good]) {
      expect(readCallsRequest(raw)).toMatchObject({ ok: false, reason: "invalid" })
    }
  })

  test("a different version is its own reason, even when other fields are wrong", () => {
    expect(readCallsRequest({ ...good, version: TOOLS_VERSION + 1 })).toEqual({ ok: false, reason: "version" })
    expect(readCallsRequest({ version: 0, command: "", extra: true })).toEqual({ ok: false, reason: "version" })
  })

  test("a version that isn't a number is invalid, not a version change", () => {
    expect(readCallsRequest({ ...good, version: String(TOOLS_VERSION) })).toMatchObject({ ok: false, reason: "invalid" })
    expect(readCallsRequest({ ...good, version: undefined })).toMatchObject({ ok: false, reason: "invalid" })
  })

  test("refuses a key beyond the four, and a missing one", () => {
    expect(readCallsRequest({ ...good, client: "Initech" })).toMatchObject({ ok: false, reason: "invalid" })
    const { today: _today, ...missing } = good
    expect(readCallsRequest(missing)).toMatchObject({ ok: false, reason: "invalid" })
  })

  test("the command is text, trimmed, 1 to 500 characters", () => {
    expect(readCallsRequest({ ...good, command: 5 })).toMatchObject({ ok: false, reason: "invalid" })
    expect(readCallsRequest({ ...good, command: "   " })).toMatchObject({ ok: false, reason: "invalid" })
    expect(readCallsRequest({ ...good, command: "x".repeat(COMMAND_MAX + 1) })).toMatchObject({ ok: false, reason: "invalid" })
    expect(readCallsRequest({ ...good, command: `  ${"x".repeat(COMMAND_MAX)}  ` })).toMatchObject({
      ok: true,
      request: { command: "x".repeat(COMMAND_MAX) },
    })
  })

  test("the page is a slash and then lower-case segments or :id", () => {
    for (const page of ["/", "/invoices", "/invoices/:id", "/invoices/:id/edit", "/clients/:id", "/reports-by-month"]) {
      expect(readCallsRequest({ ...good, page })).toMatchObject({ ok: true, request: { page } })
    }
    for (const page of ["", "invoices", "//", "/invoices/", "//invoices", "/Invoices", "/invoices/12", "/:name", "/invoices?x=1", `/${"a".repeat(100)}`]) {
      expect(readCallsRequest({ ...good, page })).toMatchObject({ ok: false, reason: "invalid" })
    }
  })

  test("the date is a real calendar day written YYYY-MM-DD", () => {
    for (const today of ["2026-12-24", "2024-02-29", "2000-02-29"]) {
      expect(readCallsRequest({ ...good, today })).toMatchObject({ ok: true, request: { today } })
    }
    for (const today of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-00-10", "2026-12-00", "2026-2-4", "24-12-2026", "2026-12-24T00:00", "0050-02-30"]) {
      expect(readCallsRequest({ ...good, today })).toMatchObject({ ok: false, reason: "invalid" })
    }
  })

  test("a problem never repeats what the person typed", () => {
    const secret = "send the secret invoice to Acme"
    const results = [
      readCallsRequest({ ...good, command: `${secret}${"x".repeat(COMMAND_MAX)}` }),
      readCallsRequest({ ...good, page: `/${secret}` }),
      readCallsRequest({ ...good, today: secret }),
      readCallsRequest({ ...good, [secret]: 1 }),
    ]
    for (const result of results) {
      expect(result).toMatchObject({ ok: false, reason: "invalid" })
      if (!result.ok && result.reason === "invalid") expect(result.problem).not.toContain("secret")
    }
  })
})

describe("checkCalls", () => {
  test("anything that isn't a list gives no calls and one dropped", () => {
    for (const raw of [null, undefined, "create_invoice", 1, { name: "save_invoice", arguments: {} }]) {
      expect(checkCalls(raw)).toEqual({ calls: [], dropped: 1 })
    }
  })

  test("an empty list gives nothing and drops nothing", () => {
    expect(checkCalls([])).toEqual({ calls: [], dropped: 0 })
  })

  test("keeps a call to a known tool and drops one to an unknown tool", () => {
    expect(
      checkCalls([
        { name: "save_invoice", arguments: {} },
        { name: "delete_everything", arguments: {} },
      ]),
    ).toEqual({ calls: [{ name: "save_invoice", arguments: {} }], dropped: 1 })
  })

  test("names that are object properties never count as tools", () => {
    const raw = JSON.parse('[{"name":"__proto__","arguments":{}},{"name":"constructor","arguments":{}},{"name":"toString","arguments":{}}]')
    expect(checkCalls(raw)).toEqual({ calls: [], dropped: 3 })
  })

  test("drops arguments the tool doesn't have and keeps the rest", () => {
    expect(checkCalls([{ name: "add_client", arguments: { name: "Acme", fax: "123" } }])).toEqual({
      calls: [{ name: "add_client", arguments: { name: "Acme" } }],
      dropped: 0,
    })
  })

  test("an argument named __proto__ is dropped, not copied", () => {
    const raw = JSON.parse('[{"name":"add_client","arguments":{"__proto__":"x","name":"Acme"}}]')
    const { calls } = checkCalls(raw)
    expect(calls).toEqual([{ name: "add_client", arguments: { name: "Acme" } }])
    expect(Object.getPrototypeOf(calls[0].arguments)).toBe(Object.prototype)
  })

  test("null, undefined and empty text count as left out", () => {
    expect(checkCalls([{ name: "add_client", arguments: { name: "Acme", email: null, address: undefined } }])).toEqual({
      calls: [{ name: "add_client", arguments: { name: "Acme" } }],
      dropped: 0,
    })
    expect(checkCalls([{ name: "add_client", arguments: { name: "Acme", email: "" } }]).calls[0].arguments).toEqual({ name: "Acme" })
  })

  test("a required argument that is left out drops the whole call", () => {
    expect(checkCalls([{ name: "add_client", arguments: { email: "a@b.co" } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "add_client", arguments: { name: null } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "add_client", arguments: { name: "   " } }])).toEqual({ calls: [], dropped: 1 })
  })

  test("a text argument must be text, trimmed, at most 500 characters", () => {
    expect(checkCalls([{ name: "add_client", arguments: { name: 42 } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "add_client", arguments: { name: ["Acme"] } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "add_client", arguments: { name: "  Acme  " } }]).calls[0].arguments).toEqual({ name: "Acme" })
    expect(checkCalls([{ name: "add_client", arguments: { name: "x".repeat(501) } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "add_client", arguments: { name: "x".repeat(500) } }]).calls[0].arguments).toEqual({
      name: "x".repeat(500),
    })
    expect(checkCalls([{ name: "add_client", arguments: { name: "Acme", address: "y".repeat(501) } }]).calls[0].arguments).toEqual({
      name: "Acme",
    })
  })

  test("a number argument is a finite number, or a plain decimal string", () => {
    const rate = (value: unknown) => checkCalls([{ name: "add_line_item", arguments: { description: "d", rate: value } }]).calls[0]?.arguments.rate
    expect(rate(120)).toBe(120)
    expect(rate(-5)).toBe(-5)
    expect(rate("120")).toBe(120)
    expect(rate("62.50")).toBe(62.5)
    expect(rate(" 7 ")).toBe(7)
    expect(rate("abc")).toBeUndefined()
    expect(rate("1e3")).toBeUndefined()
    expect(rate("120 USD")).toBeUndefined()
    expect(rate(Number.NaN)).toBeUndefined()
    expect(rate(Number.POSITIVE_INFINITY)).toBeUndefined()
    expect(rate("Infinity")).toBeUndefined()
    expect(rate(true)).toBeUndefined()
    expect(rate([120])).toBeUndefined()
  })

  test("a wrong number is left out, and a required one then drops the call", () => {
    expect(checkCalls([{ name: "set_due_date", arguments: { days_from_today: "soon" } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "set_tax", arguments: { percent: "eighteen", name: "GST" } }])).toEqual({
      calls: [{ name: "set_tax", arguments: { name: "GST" } }],
      dropped: 0,
    })
  })

  test("an enum argument must be one of its values", () => {
    expect(checkCalls([{ name: "go_to_page", arguments: { page: "clients" } }]).calls).toEqual([
      { name: "go_to_page", arguments: { page: "clients" } },
    ])
    expect(checkCalls([{ name: "go_to_page", arguments: { page: "Clients" } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "go_to_page", arguments: { page: "nowhere" } }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "go_to_page", arguments: { page: 1 } }])).toEqual({ calls: [], dropped: 1 })
  })

  test("arguments must be an object when given; missing or null means none", () => {
    expect(checkCalls([{ name: "save_invoice" }])).toEqual({ calls: [{ name: "save_invoice", arguments: {} }], dropped: 0 })
    expect(checkCalls([{ name: "save_invoice", arguments: null }])).toEqual({
      calls: [{ name: "save_invoice", arguments: {} }],
      dropped: 0,
    })
    expect(checkCalls([{ name: "save_invoice", arguments: "now" }])).toEqual({ calls: [], dropped: 1 })
    expect(checkCalls([{ name: "save_invoice", arguments: [] }])).toEqual({ calls: [], dropped: 1 })
  })

  test("items that aren't call objects are dropped", () => {
    expect(checkCalls([null, "save_invoice", 4, [], { arguments: {} }, { name: 9, arguments: {} }])).toEqual({ calls: [], dropped: 6 })
  })

  test("at most CALLS_MAX calls are kept, and the rest are counted", () => {
    const many = Array.from({ length: CALLS_MAX + 2 }, () => ({ name: "save_invoice", arguments: {} }))
    const result = checkCalls(many)
    expect(result.calls).toHaveLength(CALLS_MAX)
    expect(result.dropped).toBe(2)
  })

  test("invalid calls don't use up the limit", () => {
    const mixed = [
      ...Array.from({ length: CALLS_MAX }, () => ({ name: "nope", arguments: {} })),
      { name: "save_invoice", arguments: {} },
    ]
    expect(checkCalls(mixed)).toEqual({ calls: [{ name: "save_invoice", arguments: {} }], dropped: CALLS_MAX })
  })

  test("never throws, even on a call whose fields throw when read", () => {
    const hostile = {
      get name(): string {
        throw new Error("boom")
      },
    }
    expect(checkCalls([hostile, { name: "save_invoice", arguments: {} }])).toEqual({
      calls: [{ name: "save_invoice", arguments: {} }],
      dropped: 1,
    })
  })
})
