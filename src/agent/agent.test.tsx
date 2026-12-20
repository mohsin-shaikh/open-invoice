import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, test } from "vitest"
import { renderApp, savedInvoices, seed } from "../test/app"

type Tool = { name: string; execute: (input: object) => unknown }
const tools = new Map<string, Tool>()

beforeAll(async () => {
  Object.assign(document, {
    modelContext: {
      registerTool: async (tool: Tool) => {
        tools.set(tool.name, tool)
      },
    },
  })
  await import("./agent")
})

const call = (name: string, input: object = {}) => tools.get(name)!.execute(input) as Promise<any>
const deleteInvoice = { steps: [{ ref: "Delete INV-0001", action: "press", args: ["Delete"] }] }

describe("WebMCP", () => {
  test("registers snapshot, query and act", () => {
    expect([...tools.keys()].sort()).toEqual(["act", "query", "snapshot"])
  })

  test("a browser agent creates an invoice", async () => {
    await renderApp()

    expect((await call("act", { steps: [{ ref: "New invoice", action: "press" }] })).ok).toBe(true)
    await screen.findByRole("heading", { name: "New invoice" })

    const result = await call("act", {
      steps: [
        { ref: "Client name", action: "setValue", args: ["Initech"] },
        { ref: "Item 1 rate", action: "setValue", args: [250] },
        { ref: "Create invoice", action: "press" },
      ],
    })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/invoices"))
    expect(JSON.stringify(await call("snapshot"))).toContain("Edit INV-0001")
    expect((await savedInvoices())[0]).toMatchObject({ toName: "Initech" })
  })

  test("deleting an invoice waits for the person, who can refuse", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    const { user } = await renderApp()

    const pending = call("act", deleteInvoice)
    const question = await screen.findByRole("alertdialog", {
      name: "Allow the assistant to do this?",
    })
    expect(question.textContent).toContain("Deletes invoice INV-0001 from invoices.db")
    expect(JSON.stringify(await call("snapshot"))).not.toContain("Don't allow")

    await user.click(screen.getByRole("button", { name: "Don't allow" }))
    const refused = await pending
    expect(refused.ok).not.toBe(true)
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("deleting an invoice runs once the person allows it", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    const { user } = await renderApp()

    const pending = call("act", deleteInvoice)
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" })
    await user.click(screen.getByRole("button", { name: "Allow" }))
    const allowed = await pending
    expect(allowed.ok, JSON.stringify(allowed)).toBe(true)
    await waitFor(async () => expect(await savedInvoices()).toHaveLength(0))
  })
})
