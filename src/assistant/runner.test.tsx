import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, test } from "vitest"
import { renderApp, savedInvoices, seed } from "../test/app"
import type { ChatMessage } from "./prompt"
import { runCommand, type Bridge, type Generate } from "./runner"

let bridge: Bridge
beforeAll(async () => {
  bridge = (await import("../agent/agent")).agent as unknown as Bridge
})

// A stand-in model that gives scripted replies and records what it was asked.
function scripted(...replies: string[]) {
  const asked: ChatMessage[][] = []
  const generate: Generate = async (messages) => {
    asked.push(messages)
    return replies[Math.min(asked.length - 1, replies.length - 1)]
  }
  return { generate, asked }
}

describe("runCommand", () => {
  test("creates an invoice across two pages from one plan", async () => {
    await renderApp("/invoices")
    const model = scripted(
      '{"steps":[{"ref":"New invoice","action":"press"},{"ref":"Client name","action":"setValue","args":["Acme"]},{"ref":"Item 1 rate","action":"setValue","args":["₹5,000"]},{"ref":"Create invoice","action":"press"}]}',
    )
    const result = await runCommand("make an invoice for Acme at 5000", { bridge, generate: model.generate })
    expect(result.status, result.message).toBe("done")
    await waitFor(async () => expect((await savedInvoices())[0]).toMatchObject({ toName: "Acme" }))
    expect((await savedInvoices())[0].items[0].rate).toBe(5000)
    // The prompt carries the page's labels, never invoice content.
    expect(model.asked[0].at(-1)?.content).toContain("New invoice: press")
  })

  test("gives the model one more try after a reply that isn't JSON", async () => {
    await renderApp("/invoices/new")
    const model = scripted("Sure, setting the tax.", '{"steps":[{"ref":"Tax rate","action":"setValue","args":["18%"]}]}')
    const result = await runCommand("tax 18%", { bridge, generate: model.generate })
    expect(result.status).toBe("done")
    expect(result.replies).toHaveLength(2)
    expect(model.asked[1].at(-1)?.content).toContain("That can't run")
  })

  test("a say changes nothing", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    await renderApp("/invoices")
    const before = await savedInvoices()
    const result = await runCommand("mark INV-0001 paid", {
      bridge,
      generate: scripted('{"say":"Invoices don\'t have a paid status yet."}').generate,
    })
    expect(result).toMatchObject({ status: "said", message: "Invoices don't have a paid status yet." })
    expect(await savedInvoices()).toEqual(before)
  })

  test("a delete waits for the person, and a refusal ends the run without a retry", async () => {
    await seed({ number: "INV-0001", toName: "Initech" })
    const { user } = await renderApp("/invoices")
    const model = scripted('{"steps":[{"ref":"Delete INV-0001","action":"press","args":["Delete"]}]}')
    const pending = runCommand("delete INV-0001", { bridge, generate: model.generate })
    await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" })
    await user.click(screen.getByRole("button", { name: "Don't allow" }))
    const result = await pending
    expect(result.status).toBe("failed")
    expect(model.asked).toHaveLength(1)
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("a failed step goes back to the model once, with the bridge's error", async () => {
    await renderApp("/invoices/new")
    const model = scripted(
      '{"steps":[{"ref":"Client name","action":"setValue","args":["Acme"]},{"ref":"Item 2 quantity","action":"setValue","args":[3]}]}',
      '{"steps":[{"ref":"Item 1 quantity","action":"setValue","args":[3]}]}',
    )
    const result = await runCommand("Acme, 3 of them", { bridge, generate: model.generate })
    expect(result.status, result.message).toBe("done")
    expect(result.done.map((step) => step.ref)).toEqual(["Client name", "Item 1 quantity"])
  })
})
