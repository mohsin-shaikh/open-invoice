import { describe, expect, test } from "vitest"
import { pageFromSnapshot } from "../page"
import { planWithNeedle } from "./planner"
import { amountsIn, clientIn, pageAskedFor } from "./tools"

const today = new Date(2026, 11, 20)
const dashboard = { path: "/", labels: ["New client: press", "New invoice: press", "Currency: setValue"] }
const reply = (calls: unknown[]) => `<think>ok</think><tool_call>${JSON.stringify(calls)}</tool_call>`

// Answers each query with the next scripted reply (the last one again when they run out).
function scripted(replies: string[]) {
  const queries: string[] = []
  const complete = async (_system: string, _tools: unknown, query: string) => {
    queries.push(query)
    return replies[Math.min(queries.length - 1, replies.length - 1)]
  }
  return { complete, queries }
}

describe("amountsIn", () => {
  test.each([
    ["invoice for Acme, logo design 5000", { quantity: 1, rate: 5000 }],
    ["bill Acme ₹5,000 for logo design", { quantity: 1, rate: 5000 }],
    ["add line logo 1 x 300", { quantity: 1, rate: 300 }],
    ["design, 3 at 120", { quantity: 3, rate: 120 }],
    ["3 hours of design at 120 each", {}],
    ["open INV-0003", {}],
    ["set tax to 18%", {}],
    ["due in 14 days", {}],
  ])("%s", (command, want) => expect(amountsIn(command)).toEqual(want))
})

describe("clientIn", () => {
  test.each([
    ["invoice for Acme, logo design 5000", "Acme"],
    ["bill Acme 5000 for logo design", "Acme"],
    ["Please bill Initech for 3 hours", "Initech"],
    ["new invoice for Acme Corp", "Acme Corp"],
    ["add a line item: logo design, 5000", undefined],
    ["invoice for the logo", undefined],
  ])("%s", (command, want) => expect(clientIn(command)).toBe(want))
})

describe("pageAskedFor", () => {
  test.each([
    ["Can you show me my clients?", "clients"],
    ["clients", "clients"],
    ["go to clients", "clients"],
    ["show all invoices", "invoices"],
    ["take me back to the dashboard please", "dashboard"],
    ["show me my customers", "clients"],
    ["add a client called Hooli", undefined],
    ["open INV-0003", undefined],
    ["delete invoices", undefined],
  ])("%s", (command, want) => expect(pageAskedFor(command)).toBe(want))
})

const clientsPage = {
  path: "/clients",
  labels: ["New client: press", "Search clients: setValue", "Edit Initech: press", "Edit example client: press"],
}
const steps = (planned: Awaited<ReturnType<typeof planWithNeedle>>) =>
  planned.read.ok && "steps" in planned.read.plan ? planned.read.plan.steps : planned.read

describe("planWithNeedle", () => {
  test("asking to see a page goes there without asking Needle", async () => {
    const needle = scripted([reply([{ name: "open_invoice", arguments: { number: "clients" } }])])
    const planned = await planWithNeedle("Can you show me my clients?", pageFromSnapshot("/invoices", []), needle.complete, { today })
    expect(steps(planned)).toEqual([{ ref: "Clients", action: "press" }])
    expect(needle.queries).toHaveLength(0)
  })

  test("open_invoice with a page name goes to that page, and with no number does nothing", async () => {
    const page = pageFromSnapshot("/invoices", [])
    const toClients = scripted([reply([{ name: "open_invoice", arguments: { number: "clients" } }])])
    expect(steps(await planWithNeedle("bring up my client list", page, toClients.complete, { today }))).toEqual([
      { ref: "Clients", action: "press" },
    ])
    const nonsense = scripted([reply([{ name: "delete_invoice", arguments: { number: "the old one" } }])])
    expect(steps(await planWithNeedle("delete the old one", page, nonsense.complete, { today }))).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: that isn't an invoice number." },
    })
  })

  test("update_client changes the named client's email", async () => {
    const needle = scripted([
      reply([{ name: "update_client", arguments: { client: "Initech", email: "billing@initech.com" } }]),
    ])
    const planned = await planWithNeedle("update Initech's email to billing@initech.com", clientsPage, needle.complete, {
      today,
    })
    expect(steps(planned)).toEqual([
      { ref: "Edit Initech", action: "press" },
      { ref: "Email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save changes", action: "press" },
    ])
  })

  test("update_client treats a name argument as the client to change, unless the command renames", async () => {
    const needle = scripted([
      reply([{ name: "update_client", arguments: { name: "Initech", address: "billing@initech.com" } }]),
    ])
    const planned = await planWithNeedle("change the email of Initech to billing@initech.com", clientsPage, needle.complete, {
      today,
    })
    expect(steps(planned)).toEqual([
      { ref: "Edit Initech", action: "press" },
      { ref: "Email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save changes", action: "press" },
    ])
  })

  test("add_client on a change request edits the client the words name", async () => {
    const needle = scripted([reply([{ name: "add_client", arguments: { name: "billing@initech.com" } }])])
    const planned = await planWithNeedle("update Initech's email to billing@initech.com", clientsPage, needle.complete, { today })
    expect(steps(planned)).toEqual([
      { ref: "Edit Initech", action: "press" },
      { ref: "Email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save changes", action: "press" },
    ])
  })

  test("a change with no client named edits the one the conversation was last about", async () => {
    // Live on 2026-12-20: "update email to example@client.com" made a client named after the email.
    const needle = scripted([reply([{ name: "add_client", arguments: { name: "example@client.com" } }])])
    const planned = await planWithNeedle("update email to example@client.com", dashboard, needle.complete, {
      today,
      lastClient: "example client",
    })
    expect(steps(planned)).toEqual([
      { ref: "Clients", action: "press" },
      { ref: "Edit example client", action: "press" },
      { ref: "Email", action: "setValue", args: ["example@client.com"] },
      { ref: "Save changes", action: "press" },
    ])
    const lost = scripted([reply([{ name: "add_client", arguments: { name: "example@client.com" } }])])
    expect(steps(await planWithNeedle("update email to example@client.com", dashboard, lost.complete, { today }))).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: say which client to change, or open it first." },
    })
  })

  test("on a client's own page a change fills its form and saves", async () => {
    const needle = scripted([reply([{ name: "add_client", arguments: { name: "Initech", email: "ap@initech.com" } }])])
    const planned = await planWithNeedle("change the email to ap@initech.com", { path: "/clients/:id", labels: [] }, needle.complete, {
      today,
    })
    expect(steps(planned)).toEqual([
      { ref: "Email", action: "setValue", args: ["ap@initech.com"] },
      { ref: "Save changes", action: "press" },
    ])
  })

  test("a line item asked for off the invoice form starts a new invoice, and a lone amount is the rate", async () => {
    // The replies Needle gave in the browser on 2026-12-20: only add_line_item, with 5000 as the quantity.
    const needle = scripted([
      reply([{ name: "add_line_item", arguments: { description: "logo design", quantity: 5000, rate: null } }]),
      reply([{ name: "add_line_item", arguments: { description: "logo design", quantity: 5000 } }]),
    ])
    const planned = await planWithNeedle("invoice for Acme, logo design 5000", dashboard, needle.complete, { today })
    expect(planned.read).toEqual({
      ok: true,
      plan: {
        steps: [
          { ref: "New invoice", action: "press" },
          { ref: "Client name", action: "setValue", args: ["Acme"] },
          { ref: "Item 1 description", action: "setValue", args: ["logo design"] },
          { ref: "Item 1 quantity", action: "setValue", args: [1] },
          { ref: "Item 1 rate", action: "setValue", args: [5000] },
          { ref: "Create invoice", action: "press" },
        ],
      },
    })
    // The second reply only repeats the first ({rate: null} is the same as no rate), so it stops there.
    expect(needle.queries).toHaveLength(2)
  })

  test("create_invoice after a line item fills the same new invoice", async () => {
    const needle = scripted([
      reply([
        { name: "add_line_item", arguments: { description: "logo design", rate: 5000 } },
        { name: "create_invoice", arguments: { client: "Acme", description: "logo design", rate: 5000 } },
      ]),
      reply([]),
    ])
    const planned = await planWithNeedle("bill Acme 5000 for logo design", dashboard, needle.complete, { today })
    expect(planned.read.ok && "steps" in planned.read.plan && planned.read.plan.steps.map((step) => step.ref)).toEqual([
      "New invoice",
      "Client name",
      "Item 1 description",
      "Item 1 rate",
      "Client name",
      "Create invoice",
    ])
  })

  test("tells Needle what couldn't be done, and says why when nothing could", async () => {
    const list = pageFromSnapshot("/invoices", [])
    const needle = scripted([reply([{ name: "save_invoice", arguments: {} }]), reply([{ name: "save_invoice", arguments: {} }])])
    const planned = await planWithNeedle("save it", list, needle.complete, { today, feedback: true })
    expect(needle.queries[1]).toContain("Couldn't do: save_invoice: no invoice is open to save.")
    expect(planned.read).toEqual({ ok: true, plan: { say: "I couldn't do that: no invoice is open to save." } })
  })

  test("a reply that only calls functions we don't have says it can't, safely", async () => {
    const needle = scripted([reply([{ name: "get_weather", arguments: {} }])])
    const planned = await planWithNeedle("what's the weather today?", pageFromSnapshot("/invoices", []), needle.complete, { today })
    expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
  })

  test.each(["set inv-0003 to paid", "Please remove invoice INV-0003", "whats the wether"])(
    "a stray line item on %j doesn't make a new invoice",
    async (command) => {
      const needle = scripted([reply([{ name: "add_line_item", arguments: { description: "paid" } }])])
      const planned = await planWithNeedle(command, pageFromSnapshot("/invoices", []), needle.complete, { today })
      expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
    },
  )

  test("the follow-up query is worded as before unless feedback is on", async () => {
    const calls = [{ name: "create_invoice", arguments: { client: "Acme" } }]
    const plain = scripted([reply(calls), reply([])])
    await planWithNeedle("make an invoice for Acme", dashboard, plain.complete, { today })
    expect(plain.queries[1]).toBe(
      'make an invoice for Acme\nAlready done: create_invoice({"client":"Acme"}). If that covers it, call no function.',
    )
  })

})
