import { screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { describe, expect, test } from "vitest"
import { renderApp, savedInvoices, seed } from "../test/app"
import { colorScheme } from "../theme/colorScheme"

const agent = createAgent()
const nav = () => within(screen.getByRole("navigation", { name: "Main" }))
const current = () =>
  nav()
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent)

describe("navbar", () => {
  test("marks the section you're in, including its inner pages", async () => {
    const [invoice] = await seed({ number: "INV-0001" })
    const { user } = await renderApp("/")
    expect(
      nav()
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Dashboard", "Invoices", "Recurring", "Clients"])
    expect(current()).toEqual(["Dashboard"])

    await user.click(nav().getByRole("link", { name: "Invoices" }))
    expect(current()).toEqual(["Invoices"])
    await user.click(screen.getByRole("link", { name: "Edit INV-0001" }))
    expect(window.location.pathname).toBe(`/invoices/${invoice.id}`)
    expect(current()).toEqual(["Invoices"])

    await user.click(nav().getByRole("link", { name: "Recurring" }))
    expect(window.location.pathname).toBe("/invoices/recurring")
    expect(current()).toEqual(["Recurring"])

    await user.click(screen.getByRole("link", { name: "Open Invoice" }))
    expect(current()).toEqual(["Dashboard"])
  })

  test("an agent can open each section from the nav", async () => {
    await renderApp("/")
    const labels = agent.snapshot().map((entry) => entry.label)
    expect(labels).toEqual(expect.arrayContaining(["Dashboard", "Invoices", "Recurring", "Clients"]))

    const toClients = await agent.act({ steps: [{ ref: "Clients", action: "press" }] })
    expect(toClients.ok, toClients.error?.message).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/clients"))
    expect(current()).toEqual(["Clients"])

    const toInvoices = await agent.act({ steps: [{ ref: "Invoices", action: "press" }] })
    expect(toInvoices.ok, toInvoices.error?.message).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/invoices"))
    expect(current()).toEqual(["Invoices"])

    const toDashboard = await agent.act({ steps: [{ ref: "Dashboard", action: "press" }] })
    expect(toDashboard.ok, toDashboard.error?.message).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/"))
    expect(current()).toEqual(["Dashboard"])
  })

  test("an agent leaving a dirty invoice still asks first", async () => {
    const [invoice] = await seed({ number: "INV-0001", toName: "Globex" })
    const { user } = await renderApp(`/invoices/${invoice.id}`)
    await user.type(screen.getByRole("textbox", { name: "Client name" }), " Corp")

    const pending = agent.act({ steps: [{ ref: "Clients", action: "press" }] })
    await user.click(await screen.findByRole("button", { name: "Stay" }))
    expect((await pending).ok).toBe(true)
    expect(window.location.pathname).toBe(`/invoices/${invoice.id}`)
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Client name" }).value).toBe(
      "Globex Corp",
    )
  })

  test("shows the file and whether it's saved", async () => {
    await renderApp()
    expect(screen.getByRole("button", { name: "Database file" })).toBeTruthy()
    expect(screen.getByText("Saved")).toBeTruthy()
  })

  test("Change file goes back to the start screen", async () => {
    await seed({ number: "INV-0001" })
    const { user } = await renderApp()
    await user.click(screen.getByRole("button", { name: "Database file" }))
    await user.click(await screen.findByRole("menuitem", { name: "Change file…" }))

    expect(await screen.findByRole("button", { name: "Reopen invoices.db" })).toBeTruthy()
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()
  })

  test("Change file asks first when a page has unsaved changes", async () => {
    const [invoice] = await seed({ number: "INV-0001", toName: "Globex" })
    const { user } = await renderApp(`/invoices/${invoice.id}`)
    await user.type(screen.getByRole("textbox", { name: "Client name" }), " Corp")

    await user.click(screen.getByRole("button", { name: "Database file" }))
    await user.click(await screen.findByRole("menuitem", { name: "Change file…" }))
    await user.click(await screen.findByRole("button", { name: "Stay" }))
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Client name" }).value).toBe(
      "Globex Corp",
    )

    await user.click(screen.getByRole("button", { name: "Database file" }))
    await user.click(await screen.findByRole("menuitem", { name: "Change file…" }))
    await user.click(await screen.findByRole("button", { name: "Leave" }))
    expect(await screen.findByRole("button", { name: "Reopen invoices.db" })).toBeTruthy()
    expect((await savedInvoices())[0].toName).toBe("Globex")
  })

  test("the theme menu sets the page's color scheme", async () => {
    const { user } = await renderApp()
    const html = document.documentElement

    await user.click(screen.getByRole("button", { name: "Theme" }))
    await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }))
    expect(html.dataset.colorScheme).toBe("dark")

    const result = await agent.act({ steps: [{ ref: "Theme", action: "press", args: ["Light"] }] })
    expect(result.ok, result.error?.message).toBe(true)
    await waitFor(() => expect(html.dataset.colorScheme).toBe("light"))

    colorScheme.set("system")
  })
})
