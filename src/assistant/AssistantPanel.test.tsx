import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { agent } from "../agent/agent"
import { closeBooks, renderBooks, savedInvoices } from "../test/books"
import { assistantChat, createChat, lastClientIn, type ChatMessage } from "./chat"
import { assistantChoice } from "./choice"
import type { PlanStep } from "./plan"
import type { Bridge, Planner } from "./runner"

// A stand-in for the Needle worker: every query gets `script.reply`.
const script = vi.hoisted(() => ({ reply: "" }))
vi.mock("./model", async () => {
  const { planWithNeedle } = await import("./needle/planner")
  const ready = { status: "ready", device: "wasm", loadMs: 1200, warmMs: 400, threads: 4, isolated: true } as const
  const planner: Planner = (command, page, { today }) =>
    planWithNeedle(command, page, async () => script.reply, { today })
  return {
    assistantModel: {
      name: "Needle 3",
      size: "64 MB",
      planner,
      subscribe: () => () => {},
      getState: () => ready,
      load() {},
      loadWhenIdle() {},
      takeLog: () => [],
    },
  }
})

const calls = (list: unknown[]) => `<think>ok</think><tool_call>${JSON.stringify(list)}</tool_call>`
const panel = () => screen.getByRole("complementary", { name: "Assistant" })
const conversation = () => within(panel()).getByRole("log", { name: "Conversation" })
const message = () => within(panel()).getByRole<HTMLTextAreaElement>("textbox", { name: "Message the assistant" })

beforeEach(() => {
  assistantChoice.setModel("device")
  assistantChat.clear()
  assistantChat.setOpen(true)
  script.reply = calls([])
  localStorage.setItem("assistant", "on")
})

afterEach(closeBooks)

describe("assistant panel", () => {
  test("runs a command, and the conversation stays when the page changes", async () => {
    script.reply = calls([{ name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: "5000" } }])
    const { user } = await renderBooks("/next/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "make an invoice for Acme{Enter}")

    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).getByText("make an invoice for Acme")).toBeTruthy()
    expect(within(conversation()).getByText(/^Ran \d+ steps$/)).toBeTruthy()
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ party_name: "Acme", status: "draft" }))
    expect(message().value).toBe("")

    await user.click(screen.getByRole("link", { name: "Clients" }))
    await waitFor(() => expect(window.location.pathname).toBe("/next/clients"))
    expect(within(conversation()).getByText("make an invoice for Acme")).toBeTruthy()
    expect(within(conversation()).getByText("Done.")).toBeTruthy()
  }, 15_000)

  test("Shift+Enter starts a new line instead of sending", async () => {
    const { user } = await renderBooks("/next/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "first{Shift>}{Enter}{/Shift}second")
    expect(message().value).toBe("first\nsecond")
    expect(assistantChat.getState().messages).toHaveLength(0)
  })

  test("shows why a reply couldn't be used, with the raw reply", async () => {
    script.reply = "I am not sure what you mean"
    const { user } = await renderBooks("/next/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "do the thing{Enter}")
    await within(conversation()).findByText(/couldn't work out how to do that/)
    expect(within(conversation()).getByText(/Why the reply couldn't be used/)).toBeTruthy()
    expect(within(conversation()).getAllByText(/Turn 1: I am not sure what you mean/).length).toBeGreaterThan(0)
  })

  test("Escape collapses it to a button that remembers, and opening it again keeps the chat", async () => {
    script.reply = "Hello there"
    const { user, unmount } = await renderBooks("/next/invoices")
    await user.type(await screen.findByRole("textbox", { name: "Message the assistant" }), "hi{Enter}")
    await within(conversation()).findByText(/couldn't work out/)

    await user.keyboard("{Escape}")
    const launcher = await screen.findByRole("button", { name: "Open assistant" })
    expect(document.activeElement).toBe(launcher)
    expect(screen.queryByRole("complementary", { name: "Assistant" })).toBeNull()
    expect(localStorage.getItem("assistant:panel")).toBe("closed")

    unmount()
    const again = await renderBooks("/next/clients")
    await again.user.click(await screen.findByRole("button", { name: "Open assistant" }))
    expect(document.activeElement).toBe(message())
    expect(within(conversation()).getByText("hi")).toBeTruthy()
  })

  test("the agent bridge can't see the panel", async () => {
    await renderBooks("/next/invoices")
    await screen.findByRole("textbox", { name: "Message the assistant" })
    const labels = agent.snapshot().map((entry) => entry.label)
    expect(labels).not.toContain("Message the assistant")
    expect(labels).not.toContain("New chat")
  })
})

describe("chat store", () => {
  test("knows the client the conversation was last about", () => {
    const reply = (done: PlanStep[]): ChatMessage => ({ id: "r", role: "assistant", status: "done", text: "Done.", done, replies: [] })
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
  const model = (planner: Planner) => ({ name: "Needle 3", planner, getState: () => ({ status: "ready" }), takeLog: () => [] })

  test("keeps the conversation across a reload, and a run cut off by it reads as stopped", async () => {
    let finish = () => {}
    const planner: Planner = () =>
      new Promise((resolve) => {
        finish = () => resolve({ read: { ok: true, plan: { say: "Hi" } }, replies: [], generateMs: [] })
      })
    const chat = createChat({ model: model(planner), bridge, path: () => "/" })
    const sent = chat.send("hello")
    await waitFor(() => expect(chat.getState().busy).toBe(true))

    const reloaded = createChat({ model: model(planner), bridge, path: () => "/" })
    expect(reloaded.getState().messages.map((entry) => entry.role === "assistant" ? entry.status : entry.text)).toEqual([
      "hello",
      "stopped",
    ])
    finish()
    await sent
    expect(chat.getState().messages[1]).toMatchObject({ status: "said", text: "Hi" })
  })

  test("Stop ends a run before its plan can run", async () => {
    let finish = () => {}
    const planner: Planner = () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({ read: { ok: true, plan: { steps: [{ ref: "New invoice", action: "press" }] } }, replies: [], generateMs: [] })
      })
    const act = vi.fn(async () => ({ ok: true }))
    const chat = createChat({ model: model(planner), bridge: { snapshot: () => [], act }, path: () => "/" })
    const sent = chat.send("make an invoice")
    chat.stop()
    finish()
    await sent
    expect(act).not.toHaveBeenCalled()
    expect(chat.getState()).toMatchObject({ busy: false, messages: [{ text: "make an invoice" }, { status: "stopped" }] })
  })
})
