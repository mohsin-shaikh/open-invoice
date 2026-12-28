// A stand-in for the server's cloud routes, for tests.

import type { CloudEvent, EmailAnswer } from "@open-invoice/shared"
import { createCloudApi, type CloudApi } from "../cloud/api"

type Sent = { settled: number; void: boolean; url: string | null }
type Failure = { status: number; error: string; retryAfter?: number }

export function fakeCloud() {
  const server = {
    email: "ada@example.com" as string | null,
    business: "business-a",
    events: [] as CloudEvent[],
    invoices: new Map<string, Sent>(),
    /** Every request, as "METHOD /path" and its body. */
    requests: [] as { call: string; body: Record<string, unknown> | undefined }[],
    /** Answers instead of the route, when it returns something. */
    fail: null as null | ((call: string) => Failure | "offline" | null),
    pageSize: 100,
    /** Each email_id asked for, and how it's answered. A repeated one gets the same answer. */
    emails: new Map<string, EmailAnswer>(),
    /** How the next new one goes. */
    emailAnswer: { status: "sent", pdf: true, error: null } as EmailAnswer,
  }
  let links = 0
  let codes = 0
  const link = () => `https://pay.test/i/token-${++links}`
  const reply = (body: unknown, status = 200, headers?: Record<string, string>) =>
    new Response(JSON.stringify(body), { status, headers })
  const refuse = ({ status, error, retryAfter }: Failure) =>
    reply({ error, message: "no" }, status, retryAfter ? { "retry-after": String(retryAfter) } : undefined)

  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const path = String(input).replace("/api/v1/cloud", "")
    const call = `${init.method} ${path}`
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    server.requests.push({ call, body })
    const failure = server.fail?.(call)
    if (failure === "offline") throw new TypeError("offline")
    if (failure) return refuse(failure)

    const signedIn = server.email !== null
    if (path === "/status") {
      return reply({ on: true, email: server.email, business_id: signedIn ? server.business : null })
    }
    if (path === "/code") {
      // Each one new, as the server's are.
      const request = String(++codes).padStart(43, "r")
      return reply({ ok: true, request, label: codes === 1 ? "KXTR" : "MWHA" })
    }
    if (path === "/sign-in") {
      server.email = body.email
      return reply({ email: body.email })
    }
    if (path === "/sign-out") {
      server.email = null
      return reply({ ok: true })
    }
    if (!signedIn) return refuse({ status: 401, error: "not_signed_in" })
    if (path === "/account") {
      server.email = null
      server.invoices.clear()
      return reply({ ok: true })
    }
    if (call === "DELETE /invoices") {
      server.invoices.clear()
      return reply({ ok: true })
    }
    if (path.startsWith("/events")) {
      const after = Number(new URLSearchParams(path.split("?")[1]).get("after"))
      const found = server.events.filter((event) => event.number > after)
      return reply({ events: found.slice(0, server.pageSize), more: found.length > server.pageSize })
    }
    const [, , id, action] = path.split("/")
    if (!action) {
      const known = server.invoices.get(id)
      const url = known?.url ?? link()
      server.invoices.set(id, { settled: known?.settled ?? 0, void: false, url })
      return reply({ url, due: body.invoice.total - (known?.settled ?? 0) }, known ? 200 : 201)
    }
    const found = server.invoices.get(id)
    if (!found) return refuse({ status: 404, error: "not_found" })
    if (action === "email") {
      const answer = server.emails.get(body.email_id) ?? server.emailAnswer
      server.emails.set(body.email_id, answer)
      return reply(answer)
    }
    if (action === "settled") {
      found.settled = body.amount
      return reply({ due: 0 })
    }
    if (action === "void") found.void = true
    else found.url = init.method === "DELETE" ? null : link()
    return reply(init.method === "POST" && action === "link" ? { url: found.url } : { ok: true })
  }) as typeof fetch

  const api: CloudApi = createCloudApi({ fetcher })
  const calls = (skip = /^GET \/status/) =>
    server.requests.map((request) => request.call).filter((call) => !skip.test(call))
  return { server, api, fetcher, calls }
}

export const viewed = (number: number, document_id: string): CloudEvent => ({
  number,
  type: "viewed",
  document_id,
  data: {},
  created_at: new Date().toISOString(),
})
