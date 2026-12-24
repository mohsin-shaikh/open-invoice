// The real panel over the real books, with a fake server.

import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { agent } from "../agent/agent"
import { closeBooks, renderBooks, savedInvoices, seedBooks } from "../test/books"
import { assistantChat } from "./chat"
import { assistantSetup } from "./setup"

const create = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 5000 } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const status = {
  on: true,
  provider: "Example AI",
  termsUrl: "https://example.com/terms",
  version: 3,
}

let calls: () => Promise<Response>
const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/v1/assistant/status") {
    const sent = new Headers(init?.headers).get("authorization")
    return json({ ...status, ...(sent ? { access: sent === "Bearer right" } : {}) })
  }
  return calls()
})
const commandsSent = () => fetcher.mock.calls.filter(([url]) => url.endsWith("/calls"))

const panel = () => screen.getByRole("complementary", { name: "Assistant" })
const conversation = () => within(panel()).getByRole("log", { name: "Conversation" })
const box = () => screen.findByRole("textbox", { name: "Message the assistant" })

beforeEach(() => {
  assistantSetup.turnOff()
  assistantChat.clear()
  assistantChat.setOpen(true)
  calls = async () => json({ calls: [create] })
  fetcher.mockClear()
  vi.stubGlobal("fetch", fetcher)
})

afterEach(async () => {
  await closeBooks()
  vi.unstubAllGlobals()
})

const online = () => assistantSetup.turnOn("right")

describe("before it's turned on", () => {
  test("starts collapsed, then shows what's sent without sending a command", async () => {
    localStorage.removeItem("assistant:panel")
    const { createChat } = await import("./chat")
    const fresh = createChat({ planner: {} as never, bridge: {} as never })
    expect(fresh.getState().open).toBe(false)

    const { user } = await renderBooks()
    const code = await screen.findByLabelText("Access code")
    expect(screen.queryByRole("textbox", { name: "Message the assistant" })).toBeNull()
    await within(panel()).findByRole("link", { name: "Example AI's terms" })
    expect(within(panel()).getByText(/Never sent: your books/)).toBeTruthy()

    await user.type(code, "wrong")
    await user.click(within(panel()).getByRole("button", { name: "Turn on the assistant" }))
    await within(panel()).findByText("That access code isn't right.")
    expect(assistantSetup.getState()).toEqual({ on: false, code: "" })

    await user.clear(code)
    await user.type(code, "right{Enter}")
    const input = await box()
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(assistantSetup.getState()).toEqual({ on: true, code: "right" })
    expect(commandsSent()).toHaveLength(0)
  })

  test("can't be turned on when the server can't be reached", async () => {
    vi.stubGlobal("fetch", async () => new Response("<!doctype html>"))
    await renderBooks()
    await screen.findByText("The assistant isn't available: the server can't be reached.")
    expect(screen.queryByRole("button", { name: "Turn on the assistant" })).toBeNull()
  })
})

describe("online", () => {
  test("sends no client name from the page, and says who planned", async () => {
    await seedBooks({ clients: [{ name: "Initech" }, { name: "Hooli" }] })
    online()
    calls = async () => json({ calls: [] })
    const { user } = await renderBooks("/clients")
    await screen.findAllByText("Initech")
    await user.type(await box(), "what is new{Enter}")
    await within(conversation()).findByText("I can't do that here yet.")
    const [, init] = commandsSent()[0]
    const day = new Date()
    const two = (n: number) => String(n).padStart(2, "0")
    expect(init!.body).toBe(
      `{"version":3,"command":"what is new","page":"/clients","today":"${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}"}`,
    )
    expect(within(conversation()).getByText("Planned by Example AI")).toBeTruthy()
  }, 15_000)

  test("a server that fails changes nothing, and gives the command back", async () => {
    online()
    calls = async () => json({}, 500)
    const { user } = await renderBooks()
    const input = (await box()) as HTMLTextAreaElement
    await user.type(input, "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("The assistant's server had a problem. Try again in a moment.")
    await waitFor(() => expect(input.value).toBe("make an invoice for Acme"))
    expect(await savedInvoices()).toHaveLength(0)
  }, 15_000)

  test("what's typed while it waits isn't replaced", async () => {
    online()
    let answer!: (response: Response) => void
    calls = () => new Promise((resolve) => (answer = resolve))
    const { user } = await renderBooks()
    const input = (await box()) as HTMLTextAreaElement
    await user.type(input, "make an invoice for Acme{Enter}")
    await user.type(input, "something else")
    answer(json({}, 500))
    await within(conversation()).findByText(/had a problem/)
    expect(input.value).toBe("something else")
  }, 15_000)

  test("a server that answers late makes no invoice", async () => {
    online()
    let answer!: (response: Response) => void
    calls = () => new Promise((resolve) => (answer = resolve))
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText(/took too long/, {}, { timeout: 15_000 })
    answer(json({ calls: [create] }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await savedInvoices()).toHaveLength(0)
  }, 30_000)

  test("Stop runs nothing, even when the answer arrives afterwards", async () => {
    online()
    let answer!: (response: Response) => void
    calls = () => new Promise((resolve) => (answer = resolve))
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await user.click(await within(panel()).findByRole("button", { name: "Stop" }))
    answer(json({ calls: [create] }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(within(conversation()).getByText("Stopped.")).toBeTruthy()
    expect(await savedInvoices()).toHaveLength(0)
    // Stopped by the person, so the box stays empty.
    expect((screen.getByRole("textbox", { name: "Message the assistant" }) as HTMLTextAreaElement).value).toBe("")
  }, 15_000)

  test("offers to reload when the versions differ", async () => {
    online()
    calls = async () => json({}, 409)
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByRole("button", { name: "Reload" })
  }, 15_000)

  test("refuses a command that's too long and keeps it", async () => {
    online()
    const { user } = await renderBooks()
    const input = (await box()) as HTMLTextAreaElement
    await user.click(input)
    await user.paste("a".repeat(501))
    await user.keyboard("{Enter}")
    expect(within(panel()).getByRole("alert").textContent).toBe("That's too long. Keep it to 500 characters.")
    expect(input.value).toHaveLength(501)
    expect(assistantChat.getState().messages).toHaveLength(0)
    expect(commandsSent()).toHaveLength(0)
  })
})

describe("Settings → Assistant", () => {
  test("changes the code, and turns it off and on again", async () => {
    online()
    assistantChat.setOpen(false)
    const { user } = await renderBooks("/settings/assistant")
    const code = (await screen.findByLabelText("Access code")) as HTMLInputElement
    expect(code.type).toBe("password")
    expect(screen.getByText(/The assistant is on\./)).toBeTruthy()
    await user.clear(code)
    await user.type(code, "wrong{Enter}")
    await screen.findByText("That access code isn't right.")
    expect(assistantSetup.getState().code).toBe("right")

    await user.click(screen.getByRole("button", { name: "Turn off and remove code" }))
    expect(assistantSetup.getState()).toEqual({ on: false, code: "" })
    expect(screen.getByText(/The assistant is off\./)).toBeTruthy()

    await user.type(screen.getByLabelText("Access code"), "right")
    await user.click(await screen.findByRole("button", { name: "Turn on the assistant" }))
    await screen.findByRole("button", { name: "Save code" })
    expect(assistantSetup.getState()).toEqual({ on: true, code: "right" })
    expect(commandsSent()).toHaveLength(0)
  }, 15_000)

  test("no agent can see or change any of it", async () => {
    online()
    await renderBooks("/settings/assistant")
    await screen.findByRole("button", { name: "Save code" })
    const seen = JSON.stringify(agent.snapshot())
    for (const hidden of ["Access code", "Turn off and remove code", "Save code", "Never sent"])
      expect(seen).not.toContain(hidden)
    expect(seen).not.toContain("right")
    const result = await agent.act({ steps: [{ ref: "Turn off and remove code", action: "press" }] })
    expect(result.ok).toBeFalsy()
    expect(assistantSetup.getState().on).toBe(true)
  }, 15_000)
})
