import { readCallsRequest, TOOLS_VERSION, type CallsRequest, type ToolCall } from "@open-invoice/shared"
import { describe, expect, test } from "vitest"
import { callsRequest, planWithHosted } from "./hosted"

const today = new Date(2026, 11, 24, 12)
const page = {
  path: "/clients",
  labels: ["Search clients: setValue", "Actions for Initech: press", "Actions for Hooli: press", "New client: press"],
}
const create: ToolCall = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 100 } }

function fake(calls: ToolCall[]) {
  const asked: CallsRequest[] = []
  const ask = async (request: CallsRequest) => {
    asked.push(request)
    return calls
  }
  return { ask, asked }
}

describe("planWithHosted", () => {
  test("asks once, even when there are calls", async () => {
    const { ask, asked } = fake([create])
    const planned = await planWithHosted("bill Acme 100 for logo", page, ask, { today })
    expect(asked).toHaveLength(1)
    expect(planned.calls).toEqual([create])
    expect(planned.read.ok && "steps" in planned.read.plan).toBe(true)
  })

  test("sends the command, the kind of page, the date and the version, and nothing else", async () => {
    const { ask, asked } = fake([])
    await planWithHosted("  what's new?  ", page, ask, { today, lastClient: "Globex" })
    expect(JSON.stringify(asked[0])).toBe(
      `{"version":${TOOLS_VERSION},"command":"what's new?","page":"/clients","today":"2026-12-24"}`,
    )
    for (const name of ["Initech", "Hooli", "Globex"]) expect(JSON.stringify(asked[0])).not.toContain(name)
    expect(readCallsRequest(asked[0]).ok).toBe(true)
  })

  test("says it can't when the model calls nothing", async () => {
    const planned = await planWithHosted("tell me a joke", page, fake([]).ask, { today })
    expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
  })

  test("throws on what ask throws", async () => {
    const failure = new Error("offline")
    await expect(planWithHosted("bill Acme", page, () => Promise.reject(failure), { today })).rejects.toBe(failure)
  })

  test("asks nothing for a command that only asks for a page", async () => {
    const { ask, asked } = fake([])
    await planWithHosted("invoices", page, ask, { today })
    expect(asked).toHaveLength(0)
  })
})

describe("callsRequest", () => {
  const sent = (path: string) => callsRequest("x", { path, labels: [] }, today).page

  test("leaves out record IDs", () => {
    expect(sent("/")).toBe("/")
    expect(sent("//")).toBe("/")
    expect(sent("/invoices/")).toBe("/invoices")
    expect(sent("/invoices/new")).toBe("/invoices/new")
    expect(sent("/invoices/:id/edit")).toBe("/invoices/:id/edit")
    expect(sent("/invoices/3f2a9c1e-77b0-4d2a-9f10-aa00bb11cc22")).toBe("/invoices/:id")
    expect(sent("/clients/42/edit")).toBe("/clients/:id/edit")
    expect(sent("/clients/Initech")).toBe("/clients/:id")
  })

  test("sends only addresses the server accepts", () => {
    const paths = ["/", "//", "/invoices/", "/invoices/3f2a9c1e/edit", "/nothing//here", "/settings/files"]
    for (const path of paths) {
      expect(readCallsRequest(callsRequest("x", { path, labels: [] }, today))).toMatchObject({ ok: true })
    }
  })

  test("uses the local date on both sides of midnight", () => {
    const date = (when: Date) => callsRequest("x", page, when).today
    expect(date(new Date(2026, 11, 24, 23, 59, 59))).toBe("2026-12-24")
    expect(date(new Date(2026, 11, 25, 0, 0, 1))).toBe("2026-12-25")
  })
})
