// The real panel over the real books, with a fake server and a stand-in for Needle.

import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { agent } from "../agent/agent"
import { closeBooks, renderBooks, savedInvoices, seedBooks } from "../test/books"
import { assistantChat } from "./chat"
import { assistantChoice } from "./choice"

const needle = vi.hoisted(() => ({ reply: "", asked: 0, loads: 0, state: "idle", downloads: [] as string[] }))
vi.mock("./model", async () => {
  const { planWithNeedle } = await import("./needle/planner")
  const idle = { status: "idle" }
  const files = { status: "absent" }
  return {
    assistantModel: {
      name: "Needle 3",
      size: "64 MB",
      planner: (command: string, page: never, { today }: { today: Date }) => {
        needle.asked++
        return planWithNeedle(command, page, async () => needle.reply, { today })
      },
      subscribe: () => () => {},
      getState: () => idle,
      getFiles: () => files,
      checkDownloaded: async () => false,
      download: () => needle.downloads.push("download"),
      removeDownload: async () => needle.downloads.push("remove"),
      load: () => needle.loads++,
      loadWhenIdle: () => {
        needle.loads++
        return () => {}
      },
      takeLog: () => [],
    },
  }
})

const create = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 5000 } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const status = {
  on: true,
  provider: "Example AI",
  termsUrl: "https://example.com/terms",
  version: 1,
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
  assistantChoice.setModel(null)
  assistantChat.clear()
  assistantChat.setOpen(true)
  Object.assign(needle, { asked: 0, loads: 0, downloads: [] })
  needle.reply = `<tool_call>${JSON.stringify([create])}</tool_call>`
  calls = async () => json({ calls: [create] })
  fetcher.mockClear()
  vi.stubGlobal("fetch", fetcher)
})

afterEach(async () => {
  await closeBooks()
  vi.unstubAllGlobals()
})

function online() {
  assistantChoice.setCode("right")
  assistantChoice.setModel("online")
}

describe("before a choice", () => {
  test("starts collapsed, then shows the choice without loading or sending a command", async () => {
    localStorage.removeItem("assistant:panel")
    const { createChat } = await import("./chat")
    const fresh = createChat({ model: {} as never, bridge: {} as never })
    expect(fresh.getState().open).toBe(false)

    const { user } = await renderBooks()
    const online = await screen.findByRole("radio", { name: "Online" })
    expect(screen.queryByRole("textbox", { name: "Message the assistant" })).toBeNull()
    await within(panel()).findByRole("link", { name: "Example AI's terms" })
    expect(within(panel()).getByText(/Never sent: your books/)).toBeTruthy()
    expect(needle.loads).toBe(0)

    await user.click(online)
    const code = await within(panel()).findByLabelText("Access code")
    await user.type(code, "wrong")
    await user.click(within(panel()).getByRole("button", { name: "Turn on Online" }))
    await within(panel()).findByText("That access code isn't right.")
    expect(assistantChoice.getState()).toMatchObject({ model: null, code: "" })

    await user.clear(code)
    await user.type(code, "right{Enter}")
    const input = await box()
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(assistantChoice.getState()).toMatchObject({ model: "online", code: "right" })
    expect(commandsSent()).toHaveLength(0)
    expect(needle.loads).toBe(0)
  })

  test("Online can't be picked when the server can't be reached", async () => {
    vi.stubGlobal("fetch", async () => new Response("<!doctype html>"))
    await renderBooks()
    await screen.findByText("Online isn't available: the server can't be reached.")
    expect(screen.getByRole("radio", { name: "Online" }).getAttribute("aria-disabled")).toBe("true")
  })

  test("choosing this computer loads Needle and sends no command", async () => {
    const { user } = await renderBooks()
    await user.click(await screen.findByRole("radio", { name: "On this computer" }))
    await user.click(screen.getByRole("button", { name: "Use this computer" }))
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).getByText("Planned on this computer")).toBeTruthy()
    expect(within(conversation()).getByText("Check the amounts before you issue it.")).toBeTruthy()
    expect(needle.loads).toBeGreaterThan(0)
    expect(commandsSent()).toHaveLength(0)
  }, 15_000)
})

describe("the warning about amounts", () => {
  const warning = "Check the amounts before you issue it."

  test("isn't shown for the online model's invoice", async () => {
    assistantChoice.setCode("right")
    assistantChoice.setModel("online")
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).queryByText(warning)).toBeNull()
  }, 15_000)

  test("isn't shown when the on-device model did something else", async () => {
    assistantChoice.setModel("device")
    needle.reply = `<tool_call>${JSON.stringify([{ name: "add_client", arguments: { name: "Hooli" } }])}</tool_call>`
    const { user } = await renderBooks()
    await user.type(await box(), "add a client called Hooli{Enter}")
    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).queryByText(warning)).toBeNull()
  }, 15_000)
})

describe("online", () => {
  test("sends no client name from the page, and leaves Needle alone", async () => {
    await seedBooks({ clients: [{ name: "Initech" }, { name: "Hooli" }] })
    online()
    calls = async () => json({ calls: [] })
    const { user } = await renderBooks("/next/clients")
    await screen.findAllByText("Initech")
    await user.type(await box(), "what is new{Enter}")
    await within(conversation()).findByText("I can't do that here yet.")
    const [, init] = commandsSent()[0]
    const day = new Date()
    const two = (n: number) => String(n).padStart(2, "0")
    expect(init!.body).toBe(
      `{"version":1,"command":"what is new","page":"/next/clients","today":"${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}"}`,
    )
    expect(within(conversation()).getByText("Planned by Example AI")).toBeTruthy()
    expect(needle.asked + needle.loads).toBe(0)
  }, 15_000)

  test("a server that fails makes one invoice, and says who did it", async () => {
    online()
    calls = async () => json({}, 500)
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("Done.", {}, { timeout: 8000 })
    expect(within(conversation()).getByText("The server had a problem, so the on-device model did this.")).toBeTruthy()
    await waitFor(async () => expect(await savedInvoices()).toHaveLength(1))
    expect(needle.asked).toBe(1)
  }, 15_000)

  test("a server that answers late makes no second invoice", async () => {
    online()
    let answer!: (response: Response) => void
    calls = () => new Promise((resolve) => (answer = resolve))
    const { user } = await renderBooks()
    await user.type(await box(), "make an invoice for Acme{Enter}")
    await within(conversation()).findByText("Done.", {}, { timeout: 15_000 })
    expect(within(conversation()).getByText(/took too long/)).toBeTruthy()
    answer(json({ calls: [create] }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await savedInvoices()).toHaveLength(1)
    expect(within(conversation()).getAllByText("Done.")).toHaveLength(1)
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
    expect(needle.asked).toBe(0)
  }, 15_000)

  test("offers to reload when the versions differ", async () => {
    online()
    calls = async () => json({}, 409)
    needle.reply = "no idea"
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
  test("changes the code and keeps the offline model", async () => {
    online()
    assistantChat.setOpen(false)
    const { user } = await renderBooks("/next/settings/assistant")
    const keep = await screen.findByRole("switch", { name: "Keep the offline model on this computer" })
    expect(screen.getByText("Not downloaded.")).toBeTruthy()
    await user.click(keep)
    expect(needle.downloads).toEqual(["download"])
    expect(assistantChoice.getState().keepOffline).toBe(true)
    await user.click(keep)
    expect(needle.downloads).toEqual(["download", "remove"])

    const code = screen.getByLabelText("Access code") as HTMLInputElement
    expect(code.type).toBe("password")
    await user.clear(code)
    await user.type(code, "wrong{Enter}")
    await screen.findByText("That access code isn't right.")
    expect(assistantChoice.getState().code).toBe("right")
    await user.click(screen.getByRole("button", { name: "Remove code" }))
    expect(assistantChoice.getState().code).toBe("")

    await user.click(screen.getByRole("radio", { name: "On this computer" }))
    await user.click(screen.getByRole("button", { name: "Use this computer" }))
    expect(assistantChoice.getState().model).toBe("device")
    expect(screen.queryByRole("switch", { name: /offline model/ })).toBeNull()
  }, 15_000)

  test("no agent can see or change any of it", async () => {
    online()
    await renderBooks("/next/settings/assistant")
    await screen.findByRole("switch", { name: /offline model/ })
    const seen = JSON.stringify(agent.snapshot())
    for (const hidden of ["Access code", "On this computer", "Which model", "offline model", "Remove code", "Save code"])
      expect(seen).not.toContain(hidden)
    expect(seen).not.toContain("right")
    const result = await agent.act({ steps: [{ ref: "On this computer", action: "press" }] })
    expect(result.ok).toBeFalsy()
    expect(assistantChoice.getState().model).toBe("online")
  }, 15_000)
})
