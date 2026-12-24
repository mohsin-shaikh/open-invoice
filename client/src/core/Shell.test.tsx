import { screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { afterEach, describe, expect, test, vi } from "vitest"
import { navItems, presets } from "./modules"
import { Shell } from "./Shell"
import { renderAt, stubNarrowScreen, testModules } from "./test-utils"

const agent = createAgent()
const run = vi.fn()
const commands = [
  {
    label: "Go to",
    commands: [
      { id: "invoices", label: "Invoices", run: () => run("invoices") },
      { id: "clients", label: "Clients", run: () => run("clients") },
    ],
  },
  {
    label: "Create",
    commands: [{ id: "new", label: "New invoice", hint: "Draft", run: () => run("new") }],
  },
]

const shell = (path = "/next") =>
  renderAt(
    <Shell nav={navItems(testModules, presets.both)} commands={commands} footer="books.db">
      Body
    </Shell>,
    path,
  )

afterEach(() => {
  run.mockReset()
  vi.unstubAllGlobals()
})

describe("shell", () => {
  test("marks the current page, including its subpages", () => {
    shell("/next/invoices/42")
    const nav = screen.getByRole("navigation", { name: "Main" })
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(current.map((link) => link.textContent)).toEqual(["Invoices"])
    expect(screen.getByText("books.db")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Theme" })).toBeTruthy()
  })

  test("skip link focuses the main content", async () => {
    const { user, router } = shell()
    await user.tab()
    await user.keyboard("{Enter}")
    expect(document.activeElement).toBe(screen.getByRole("main"))
    expect(router.state.location.hash).toBe("")
  })
})

describe("command menu", () => {
  test("Ctrl+K opens it, typing filters, arrows move and Enter runs", async () => {
    const { user } = shell()
    await user.keyboard("{Control>}k{/Control}")
    const input = await screen.findByRole("combobox", { name: "Search commands" })
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(screen.getAllByRole("option")).toHaveLength(3)

    await user.keyboard("invoice")
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Invoices",
      "New invoiceDraft",
    ])
    await user.keyboard("{ArrowDown}{Enter}")
    expect(run.mock.calls).toEqual([["new"]])
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull())
  })

  test("Escape closes it and returns focus to the button", async () => {
    const { user } = shell()
    const button = screen.getByRole("button", { name: /Commands/ })
    button.focus()
    await user.keyboard("{Enter}")
    await screen.findByRole("combobox", { name: "Search commands" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(run).not.toHaveBeenCalled()
  })
})

describe("drawer on a narrow screen", () => {
  test("opens from the top bar, closes, and returns focus", async () => {
    stubNarrowScreen()
    const { user } = shell()
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()

    const trigger = screen.getByRole("button", { name: "Open menu" })
    await user.click(trigger)
    await screen.findByRole("navigation", { name: "Main" })
    await user.click(screen.getByRole("button", { name: "Close menu" }))
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  test("closes after navigating", async () => {
    stubNarrowScreen()
    const { user, router } = shell()
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    await user.click(await screen.findByRole("link", { name: "Stock" }))
    expect(router.state.location.pathname).toBe("/next/stock")
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull())
  })
})

test("an agent can find every control and open the command menu", async () => {
  shell()
  const entries = agent
    .snapshot()
    .filter((entry) => !entry.offPage && !["more", "closed"].includes(entry.component))
  for (const entry of entries) {
    expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
  }
  const names = entries.map((entry) => entry.label)
  for (const name of ["Main", "Theme"]) expect(names).toContain(name)
  expect(names.some((name) => name?.includes("Commands"))).toBe(true)

  const result = await agent.act({ steps: [{ ref: "Commands", action: "open" }] })
  expect(result.ok, result.error?.message).toBe(true)
  expect(await screen.findByRole("combobox", { name: "Search commands" })).toBeTruthy()
})
