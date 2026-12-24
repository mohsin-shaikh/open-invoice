import { render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { agent } from "../agent/agent"
import { closeBooks, renderBooks, savedInvoices } from "../test/books"
import AssistantPanel from "./AssistantPanel"
import { assistantChat, createChat, lastClientIn, type ChatMessage } from "./chat"
import type { PlanStep } from "./plan"
import type { Bridge, Planner } from "./runner"
import { assistantSetup } from "./setup"

// A stand-in server: every command gets the calls in `script`.
const script = vi.hoisted(() => ({ calls: [] as unknown[], fails: undefined as number | undefined }))
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const server = async (url: string) => {
  if (url === "/api/v1/assistant/status") return json({ on: true, provider: "Example AI", termsUrl: null, version: 3 })
  return script.fails ? json({}, script.fails) : json({ calls: script.calls })
}

const panel = () => screen.getByRole("complementary", { name: "Assistant" })
const conversation = () => within(panel()).getByRole("log", { name: "Conversation" })
const message = () => within(panel()).getByRole<HTMLTextAreaElement>("textbox", { name: "Message the assistant" })

beforeEach(() => {
  assistantSetup.turnOn("right")
  assistantChat.clear()
  assistantChat.setOpen(true)
  Object.assign(script, { calls: [], fails: undefined })
  localStorage.setItem("assistant", "on")
  vi.stubGlobal("fetch", server)
})

afterEach(async () => {
  await closeBooks()
  vi.unstubAllGlobals()
})

describe("assistant panel", () => {
  test("runs a command, and the conversation stays when the page changes", async () => {
    script.calls = [{ name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 5000 } }]
    const { user } = await renderBooks("/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "make an invoice for Acme{Enter}")

    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).getByText("make an invoice for Acme")).toBeTruthy()
    expect(within(conversation()).getByText(/^Ran \d+ steps$/)).toBeTruthy()
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ party_name: "Acme", status: "draft" }))
    expect(message().value).toBe("")

    await user.click(screen.getByRole("link", { name: "Clients" }))
    await waitFor(() => expect(window.location.pathname).toBe("/clients"))
    expect(within(conversation()).getByText("make an invoice for Acme")).toBeTruthy()
    expect(within(conversation()).getByText("Done.")).toBeTruthy()
  }, 15_000)

  test("Shift+Enter starts a new line instead of sending", async () => {
    const { user } = await renderBooks("/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "first{Shift>}{Enter}{/Shift}second")
    expect(message().value).toBe("first\nsecond")
    expect(assistantChat.getState().messages).toHaveLength(0)
  })

  test("shows why a plan couldn't be used", async () => {
    script.calls = ["INV-0001", "INV-0002"].map((number) => ({ name: "delete_invoice", arguments: { number } }))
    const { user } = await renderBooks("/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "void 1 and 2{Enter}")
    await within(conversation()).findByText(/couldn't work out how to do that/)
    expect(within(conversation()).getByText(/A plan can delete one thing at most/)).toBeTruthy()
    // It answered, so the box isn't filled again.
    expect(message().value).toBe("")
  })

  test("an unanswered command goes back in the box, ready to send again", async () => {
    script.fails = 500
    const { user } = await renderBooks("/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("The assistant's server had a problem. Try again in a moment.")
    await waitFor(() => expect(message().value).toBe("make an invoice for Acme"))

    script.fails = undefined
    await user.click(message())
    await user.keyboard("{Enter}")
    await within(conversation()).findByText("I can't do that here yet.")
    expect(message().value).toBe("")
  })

  test("Escape collapses it to a button that remembers, and opening it again keeps the chat", async () => {
    const { user, unmount } = await renderBooks("/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "hi{Enter}")
    await within(conversation()).findByText("I can't do that here yet.")

    await user.keyboard("{Escape}")
    const launcher = await screen.findByRole("button", { name: "Open assistant" })
    expect(document.activeElement).toBe(launcher)
    expect(screen.queryByRole("complementary", { name: "Assistant" })).toBeNull()
    expect(localStorage.getItem("assistant:panel")).toBe("closed")

    unmount()
    const again = await renderBooks("/clients")
    await again.user.click(await screen.findByRole("button", { name: "Open assistant" }))
    expect(document.activeElement).toBe(message())
    expect(within(conversation()).getByText("hi")).toBeTruthy()
  })

  test("the agent bridge can't see the panel", async () => {
    await renderBooks("/invoices")
    await screen.findByRole("textbox", { name: "Message the assistant" })
    const labels = agent.snapshot().map((entry) => entry.label)
    expect(labels).not.toContain("Message the assistant")
    expect(labels).not.toContain("New chat")
  })
})

describe("chat store", () => {
  test("knows the client the conversation was last about", () => {
    const reply = (done: PlanStep[]): ChatMessage => ({ id: "r", role: "assistant", status: "done", text: "Done.", done })
    expect(
      lastClientIn([
        reply([{ ref: "New client", action: "press" }, { ref: "Client name", action: "setValue", args: ["example client"] }]),
        { id: "u", role: "user", text: "open INV-0003", page: "/" },
        reply([{ ref: "Actions for INV-0003", action: "press", args: ["Open"] }]),
      ]),
    ).toBe("example client")
    expect(lastClientIn([reply([{ ref: "Actions for Initech", action: "press", args: ["Edit"] }])])).toBe("Initech")
    expect(lastClientIn([])).toBeUndefined()
  })

  const bridge = { snapshot: () => [], act: async () => ({ ok: true }) } as unknown as Bridge

  test("keeps the conversation across a reload, and a run cut off by it reads as stopped", async () => {
    let finish = () => {}
    const planner: Planner = () =>
      new Promise((resolve) => {
        finish = () => resolve({ read: { ok: true, plan: { say: "Hi" } } })
      })
    const chat = createChat({ planner, bridge, path: () => "/" })
    const sent = chat.send("hello")
    await waitFor(() => expect(chat.getState().busy).toBe(true))

    const reloaded = createChat({ planner, bridge, path: () => "/" })
    expect(reloaded.getState().messages.map((entry) => entry.role === "assistant" ? entry.status : entry.text)).toEqual([
      "hello",
      "stopped",
    ])
    finish()
    await sent
    expect(chat.getState().messages[1]).toMatchObject({ status: "said", text: "Hi" })
  })

  test("loads chats saved with an on-device model's messages", async () => {
    const old = { role: "assistant", status: "done", text: "Done.", done: [], replies: ["<think>"], cost: "1 turn" }
    localStorage.setItem(
      "assistant:chat",
      JSON.stringify([
        { ...old, id: "a", by: "device" },
        { ...old, id: "b", by: "device", fallback: "version" },
      ]),
    )
    const chat = createChat({ planner: {} as never, bridge, path: () => "/" })
    chat.setOpen(true)
    render(<AssistantPanel chat={chat} />)
    expect(await screen.findAllByText("Done.")).toHaveLength(2)
    expect(document.querySelector(".assistant-by")).toBeNull()
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  })

  test("Stop ends a run before its plan can run", async () => {
    let finish = () => {}
    const planner: Planner = () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({ read: { ok: true, plan: { steps: [{ ref: "New invoice", action: "press" }] } } })
      })
    const act = vi.fn(async () => ({ ok: true }))
    const chat = createChat({ planner, bridge: { snapshot: () => [], act }, path: () => "/" })
    const sent = chat.send("make an invoice")
    chat.stop()
    finish()
    await sent
    expect(act).not.toHaveBeenCalled()
    expect(chat.getState()).toMatchObject({ busy: false, messages: [{ text: "make an invoice" }, { status: "stopped" }] })
  })
})
