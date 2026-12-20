import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, test } from "vitest"
import { renderApp, savedInvoices, seed } from "../test/app"
import { planWithNeedle } from "./needle/planner"
import { runCommand, type Bridge, type Planner } from "./runner"

let bridge: Bridge
beforeAll(async () => {
  bridge = (await import("../agent/agent")).agent as unknown as Bridge
})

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

describe("runCommand", () => {
  test("creates an invoice across two pages from one call", async () => {
    await renderApp("/invoices")
    const model = needle([{ name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: "₹5,000" } }])
    const result = await runCommand("make an invoice for Acme, logo at 5000", { bridge, planner: model.planner })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ toName: "Acme" }))
    expect((await savedInvoices())[0].items[0]).toMatchObject({ description: "logo", rate: 5000 })
    // Asked again with what's done; the repeated call is dropped, so there's one invoice.
    expect(model.queries).toHaveLength(2)
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("a line item asked for on the dashboard makes a new invoice, with a lone amount as the rate", async () => {
    await renderApp("/")
    const model = needle([{ name: "add_line_item", arguments: { description: "logo design", quantity: 5000, rate: null } }])
    const result = await runCommand("invoice for Acme, logo design 5000", { bridge, planner: model.planner })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ toName: "Acme" }))
    expect((await savedInvoices())[0].items).toMatchObject([{ description: "logo design", quantity: 1, rate: 5000 }])
  })

  test("no call changes nothing", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    await renderApp("/invoices")
    const before = await savedInvoices()
    const result = await runCommand("tell me a joke", { bridge, planner: needle([]).planner })
    expect(result.status).toBe("said")
    expect(await savedInvoices()).toEqual(before)
  })

  test("marks an invoice paid from the list", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    await renderApp("/invoices")
    const result = await runCommand("mark INV-0001 paid", {
      bridge,
      planner: needle([{ name: "mark_paid", arguments: { number: "INV-0001" } }]).planner,
    })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0].status).toBe("paid"))
  })

  test("find_invoice opens the invoice and says what it found", async () => {
    await seed({ number: "INV-0001", toName: "Initech", status: "sent" })
    await renderApp("/invoices")
    const result = await runCommand("what's INV-0001?", {
      bridge,
      planner: needle([{ name: "find_invoice", arguments: { number: "INV-0001" } }]).planner,
    })
    expect(result.status, result.message).toBe("said")
    expect(result.message).toMatch(/INV-0001/)
    expect(window.location.pathname).toMatch(/^\/invoices\//)
  })

  test("a reply with only an unknown function answers that it can't, and runs nothing", async () => {
    await renderApp("/invoices")
    const before = await savedInvoices()
    const result = await runCommand("email it", { bridge, planner: needle([{ name: "send_email", arguments: {} }]).planner })
    expect(result).toMatchObject({ status: "said", message: "I can't do that here yet.", done: [] })
    expect(await savedInvoices()).toEqual(before)
  })

  test("a delete waits for the person, who can refuse", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    const { user } = await renderApp("/invoices")
    const model = needle([{ name: "delete_invoice", arguments: { number: "INV-0001" } }])
    const pending = runCommand("delete INV-0001", { bridge, planner: model.planner })
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" })
    await user.click(screen.getByRole("button", { name: "Don't allow" }))
    const result = await pending
    expect(result.status).toBe("failed")
    expect(await savedInvoices()).toHaveLength(1)
  })
})
