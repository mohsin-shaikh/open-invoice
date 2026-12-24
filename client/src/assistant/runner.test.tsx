import { screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, test } from "vitest"
import { closeBooks, renderBooks, savedClients, savedInvoices, seedBooks } from "../test/books"
import { planWithNeedle } from "./needle/planner"
import { runCommand, type Bridge, type Planner } from "./runner"

let bridge: Bridge
beforeAll(async () => {
  bridge = (await import("../agent/agent")).agent as unknown as Bridge
})
afterEach(closeBooks)

const initech = { clients: [{ name: "Initech", email: "ap@initech.com" }] }

// A stand-in Needle that answers every query with the same scripted calls.
function needle(calls: unknown[]) {
  const queries: string[] = []
  const planner: Planner = (command, page, { today }) =>
    planWithNeedle(
      command,
      page,
      async (_system, _tools, query) => {
        queries.push(query)
        return `<think>ok</think><tool_call>${JSON.stringify(calls)}</tool_call>`
      },
      { today },
    )
  return { planner, queries }
}

const run = (command: string, name: string, args: Record<string, unknown>) =>
  runCommand(command, { bridge, planner: needle([{ name, arguments: args }]).planner })

describe("runCommand", () => {
  test("makes a draft for a new client from one call, and leaves issuing to the person", async () => {
    await renderBooks("/invoices")
    const model = needle([{ name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: "₹5,000" } }])
    const result = await runCommand("make an invoice for Acme, logo at 5000", { bridge, planner: model.planner })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ party_name: "Acme", status: "draft" }))
    expect((await savedInvoices())[0].lines).toMatchObject([{ name: "logo", unit_price: "5000" }])
    // Asked again with what's done; the repeated call is dropped, so there's one invoice.
    expect(model.queries).toHaveLength(2)
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("uses the saved client when there is one", async () => {
    await seedBooks(initech)
    await renderBooks("/")
    const result = await run("make an invoice for Initech", "create_invoice", { client: "Initech" })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ party_name: "Initech" }))
    expect(await savedClients()).toHaveLength(1)
  })

  test("adds a client from an empty list, where the button is there twice", async () => {
    await renderBooks("/clients")
    const result = await run("add a client called Hooli", "add_client", { name: "Hooli" })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect(await savedClients()).toMatchObject([{ name: "Hooli" }]))
  })

  test("no call changes nothing", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const before = await savedInvoices()
    const result = await runCommand("tell me a joke", { bridge, planner: needle([]).planner })
    expect(result.status).toBe("said")
    expect(await savedInvoices()).toEqual(before)
  })

  test("marks an invoice paid from another page", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    const { user } = await renderBooks("/clients")
    const pending = run("mark INV-0001 paid", "mark_paid", { number: "INV-0001" })
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" }, { timeout: 5000 })
    await user.click(screen.getByRole("button", { name: "Allow" }))
    const result = await pending
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0].state).toBe("paid"))
  })

  test("find_invoice opens the invoice and says what it found", async () => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const result = await run("what's INV-0001?", "find_invoice", { number: "INV-0001" })
    expect(result.status, result.message).toBe("said")
    expect(result.message).toMatch(/^INV-0001 for Initech is sent, due .+\. The total is \$100\.00, and \$100\.00 is owed\.$/)
    expect(window.location.pathname).toMatch(/^\/invoices\/.+/)
  })

  test("a tax that isn't set up is said, and nothing is changed", async () => {
    await renderBooks("/invoices/new")
    const result = await run("set tax to 7%", "set_tax", { percent: 7 })
    expect(result).toMatchObject({ status: "failed", done: [] })
    expect(result.message).toContain("There's no 7% tax")
  })

  test("a reply with only an unknown function answers that it can't, and runs nothing", async () => {
    await renderBooks("/invoices")
    const result = await run("email it", "send_email", {})
    expect(result).toMatchObject({ status: "said", message: "I can't do that here yet.", done: [] })
    expect(await savedInvoices()).toEqual([])
  })

  test.each([
    ["delete INV-0001", "delete_invoice", { number: "INV-0001" }],
    ["delete the draft for Initech", "delete_draft", { client: "Initech" }],
  ])("%s waits for the person, who can refuse", async (command, name, args) => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }], drafts: [{ client: "Initech" }] })
    const { user } = await renderBooks("/invoices")
    const before = await savedInvoices()
    const pending = run(command, name, args)
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" }, { timeout: 5000 })
    await user.click(screen.getByRole("button", { name: "Don't allow" }))
    const result = await pending
    expect(result.status).toBe("failed")
    // The on-device model's messages count the steps, as they always have.
    expect(result.message).toMatch(/^(I did \d+ steps?, then stopped|Nothing was changed)\. /)
    expect(await savedInvoices()).toEqual(before)
    const keep = screen.queryByRole("button", { name: "Keep it" })
    if (keep) await user.click(keep)
  })
})
