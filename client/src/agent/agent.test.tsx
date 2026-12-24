import { screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, test } from "vitest"
import { closeBooks, renderBooks, savedInvoices, seedBooks } from "../test/books"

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
const deleteDraft = { steps: [{ ref: "Delete", action: "press" }] }

afterEach(closeBooks)

async function openDraft() {
  const { ids } = await seedBooks({ clients: [{ name: "Initech" }], drafts: [{ client: "Initech" }] })
  return renderBooks(`/invoices/${ids.draft}`)
}

describe("WebMCP", () => {
  test("registers snapshot, query and act", () => {
    expect([...tools.keys()].sort()).toEqual(["act", "query", "snapshot"])
  })

  test("a browser agent creates an invoice", async () => {
    // An empty list has two New invoice buttons, so there's one invoice already.
    await seedBooks({ clients: [{ name: "Initech" }, { name: "Globex" }], issued: [{ client: "Globex" }] })
    await renderBooks()

    const opened = await call("act", { steps: [{ ref: "New invoice", action: "press" }] })
    expect(opened.ok, JSON.stringify(opened)).toBe(true)
    await screen.findByRole("heading", { name: "New invoice" })

    const result = await call("act", {
      steps: [
        { ref: "Client", action: "setOpen", args: [true] },
        { ref: "Client", action: "setQuery", args: ["Initech"] },
        { ref: "Client", action: "setValue", args: ["Initech"] },
        { ref: "Client", action: "setOpen", args: [false] },
        { ref: "Name", action: "setValue", args: ["Work"] },
        { ref: "Unit price", action: "setValue", args: [250] },
        { ref: "Done", action: "press" },
      ],
    })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/invoices"))
    await waitFor(async () =>
      expect(await savedInvoices()).toContainEqual(expect.objectContaining({ party_name: "Initech", status: "draft" })),
    )
  })

  test("deleting an invoice waits for the person, who can refuse", async () => {
    const { user } = await openDraft()

    const pending = call("act", deleteDraft)
    const question = await screen.findByRole("alertdialog", {
      name: "Allow the assistant to do this?",
    })
    expect(question.textContent).toContain("Deletes this draft")
    expect(JSON.stringify(await call("snapshot"))).not.toContain("Don't allow")

    await user.click(screen.getByRole("button", { name: "Don't allow" }))
    const refused = await pending
    expect(refused.ok).not.toBe(true)
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("deleting an invoice runs once the person allows it", async () => {
    const { user } = await openDraft()

    const pending = call("act", deleteDraft)
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" })
    await user.click(screen.getByRole("button", { name: "Allow" }))
    const allowed = await pending
    expect(allowed.ok, JSON.stringify(allowed)).toBe(true)
    await waitFor(async () => expect(await savedInvoices()).toHaveLength(0))
  })
})
