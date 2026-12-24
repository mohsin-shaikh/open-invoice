import { describe, expect, test } from "vitest"
import { pageFromSnapshot } from "../page"
import { planWithNeedle } from "./planner"
import { amountsIn, clientIn, pageAskedFor } from "./tools"

const today = new Date(2026, 11, 20)
const dashboard = { path: "/next", labels: ["New client: press", "New invoice: press", "Currency: setValue"] }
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
    ["take me back to the dashboard please", "home"],
    ["show me my customers", "clients"],
    ["show me my payments", "payments"],
    ["home", "home"],
    ["add a client called Hooli", undefined],
    ["open INV-0003", undefined],
    ["delete invoices", undefined],
  ])("%s", (command, want) => expect(pageAskedFor(command)).toBe(want))
})

const clientsPage = {
  path: "/next/clients",
  labels: ["New client: press", "Search clients: setValue", "Actions for Initech: press", "Actions for example client: press"],
}
const goTo = (label: string) => [
  { ref: "Commands", action: "setOpen", args: [true] },
  { ref: "Search commands", action: "run", args: [label] },
]
const choose = (name: string) => [
  { ref: "Client", action: "setOpen", args: [true] },
  { ref: "Client", action: "setQuery", args: [name] },
  { ref: "Client", action: "setValue", args: [name] },
  { ref: "Client", action: "setOpen", args: [false] },
]
const steps = (planned: Awaited<ReturnType<typeof planWithNeedle>>) =>
  planned.read.ok && "steps" in planned.read.plan ? planned.read.plan.steps : planned.read

describe("planWithNeedle", () => {
  test("asking to see a page goes there without asking Needle", async () => {
    const needle = scripted([reply([{ name: "open_invoice", arguments: { number: "clients" } }])])
    const planned = await planWithNeedle("Can you show me my clients?", pageFromSnapshot("/next/invoices", []), needle.complete, { today })
    expect(steps(planned)).toEqual(goTo("Clients"))
    expect(needle.queries).toHaveLength(0)
  })

  test("open_invoice with a page name goes to that page, and with no number does nothing", async () => {
    const page = pageFromSnapshot("/next/invoices", [])
    const toClients = scripted([reply([{ name: "open_invoice", arguments: { number: "clients" } }])])
    expect(steps(await planWithNeedle("bring up my client list", page, toClients.complete, { today }))).toEqual(goTo("Clients"))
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
      { ref: "Actions for Initech", action: "press", args: ["Edit"] },
      { ref: "Client email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save", action: "press" },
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
      { ref: "Actions for Initech", action: "press", args: ["Edit"] },
      { ref: "Client email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save", action: "press" },
    ])
  })

  test("add_client on a change request edits the client the words name", async () => {
    const needle = scripted([reply([{ name: "add_client", arguments: { name: "billing@initech.com" } }])])
    const planned = await planWithNeedle("update Initech's email to billing@initech.com", clientsPage, needle.complete, { today })
    expect(steps(planned)).toEqual([
      { ref: "Actions for Initech", action: "press", args: ["Edit"] },
      { ref: "Client email", action: "setValue", args: ["billing@initech.com"] },
      { ref: "Save", action: "press" },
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
      ...goTo("Clients"),
      { ref: "Search clients", action: "setValue", args: ["example client"] },
      { ref: "Actions for example client", action: "press", args: ["Edit"] },
      { ref: "Client email", action: "setValue", args: ["example@client.com"] },
      { ref: "Save", action: "press" },
    ])
    const lost = scripted([reply([{ name: "add_client", arguments: { name: "example@client.com" } }])])
    expect(steps(await planWithNeedle("update email to example@client.com", dashboard, lost.complete, { today }))).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: say which client to change, or open it first." },
    })
  })

  test("on a client's own page a change fills its form and saves", async () => {
    const needle = scripted([reply([{ name: "add_client", arguments: { name: "Initech", email: "ap@initech.com" } }])])
    const planned = await planWithNeedle("change the email to ap@initech.com", { path: "/next/clients/:id/edit", labels: [] }, needle.complete, {
      today,
    })
    expect(steps(planned)).toEqual([
      { ref: "Client email", action: "setValue", args: ["ap@initech.com"] },
      { ref: "Save", action: "press" },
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
          ...choose("Acme"),
          { ref: "Line 1 > Name", action: "setValue", args: ["logo design"] },
          { ref: "Line 1 > Quantity", action: "setValue", args: [1] },
          { ref: "Line 1 > Unit price", action: "setValue", args: [5000] },
          { ref: "Done", action: "press" },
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
      "Client",
      "Client",
      "Client",
      "Client",
      "Line 1 > Name",
      "Line 1 > Unit price",
      "Client",
      "Client",
      "Client",
      "Client",
      "Done",
    ])
  })

  test("tells Needle what couldn't be done, and says why when nothing could", async () => {
    const list = pageFromSnapshot("/next/invoices", [])
    const needle = scripted([reply([{ name: "save_invoice", arguments: {} }]), reply([{ name: "save_invoice", arguments: {} }])])
    const planned = await planWithNeedle("save it", list, needle.complete, { today, feedback: true })
    expect(needle.queries[1]).toContain("Couldn't do: save_invoice: no invoice is open to save.")
    expect(planned.read).toEqual({ ok: true, plan: { say: "I couldn't do that: no invoice is open to save." } })
  })

  test("a reply that only calls functions we don't have says it can't, safely", async () => {
    const needle = scripted([reply([{ name: "get_weather", arguments: {} }])])
    const planned = await planWithNeedle("what's the weather today?", pageFromSnapshot("/next/invoices", []), needle.complete, { today })
    expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
  })

  test.each(["set inv-0003 to paid", "Please remove invoice INV-0003", "whats the wether"])(
    "a stray line item on %j doesn't make a new invoice",
    async (command) => {
      const needle = scripted([reply([{ name: "add_line_item", arguments: { description: "paid" } }])])
      const planned = await planWithNeedle(command, pageFromSnapshot("/next/invoices", []), needle.complete, { today })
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

  const plan = async (command: string, page: { path: string; labels: string[] }, calls: unknown[]) =>
    steps(await planWithNeedle(command, page, scripted([reply(calls), reply([])]).complete, { today }))

  test("deleting an issued invoice opens its Void question, whose button asks the person", async () => {
    const list = { path: "/next/invoices", labels: ["Actions for INV-0003: press"] }
    expect(await plan("delete inv-0003", list, [{ name: "delete_invoice", arguments: { number: "3" } }])).toEqual([
      { ref: "Actions for INV-0003", action: "press", args: ["Void…"] },
      { ref: "Void INV-0003?", action: "press", args: ["Void invoice"] },
    ])
  })

  test("a row that isn't on the list as shown is searched for, past any filter", async () => {
    const list = { path: "/next/invoices", labels: ["Actions for INV-0099: press"] }
    expect(await plan("open INV-0003", list, [{ name: "open_invoice", arguments: { number: "INV-0003" } }])).toEqual([
      { ref: "Filter invoices", action: "setValue", args: ["all"] },
      { ref: "Search invoices", action: "setValue", args: ["INV-0003"] },
      { ref: "Actions for INV-0003", action: "press", args: ["Open"] },
    ])
  })

  test("a tax goes on every line, and a discount is an amount unless the words say percent", async () => {
    const form = { path: "/next/invoices/new", labels: ["Remove line 1: press", "Remove line 2: press"] }
    expect(await plan("tax 18 percent", form, [{ name: "set_tax", arguments: { percent: 18 } }])).toEqual([
      { ref: "Line 1 > Tax", action: "setValue", args: [{ tax: "18%" }] },
      { ref: "Line 2 > Tax", action: "setValue", args: [{ tax: "18%" }] },
    ])
    const discount = [{ name: "set_discount", arguments: { amount: 10 } }]
    expect(await plan("discount 10", form, discount)).toMatchObject([{ args: ["fixed"] }, { args: ["10"] }])
    expect(await plan("10% discount", form, discount)).toMatchObject([{ args: ["percent"] }, { args: ["10"] }])
  })

  test("an invoice that's only being viewed isn't changed, and no new one is started", async () => {
    const view = { path: "/next/invoices/:id", labels: ["Copy: press"] }
    expect(await plan("add a line: logo, 1 at 300", view, [{ name: "add_line_item", arguments: { description: "logo", rate: 300 } }])).toMatchObject({
      plan: { say: expect.stringContaining("isn't open for editing") },
    })
  })

  test.each([
    ["initech invoice: design, 3 x 120", "update_client", { name: "initech", address: "3 x 120" }],
    ["Make Acme an invoice for logo design, ₹5,000", "add_client", { name: "Acme", address: "" }],
    ["change the invoice for Initech to 3 x 120", "add_client", { name: "Initech", address: "3 x 120" }],
  ])("%j never adds or changes a client", async (command, name, args) => {
    expect(await plan(command, clientsPage, [{ name, arguments: args }])).toMatchObject({
      plan: { say: expect.stringContaining("I left your clients alone") },
    })
  })

  test.each([
    ["add a client called Bill", "add_client", { name: "Bill" }],
    ["change Bill's name to William", "update_client", { client: "Bill", name: "William" }],
    ["set the invoice email for Initech to ap@initech.com", "update_client", { client: "Initech", email: "ap@initech.com" }],
  ])("%j is still about a client", async (command, name, args) => {
    expect(await plan(command, clientsPage, [{ name, arguments: args }])).toContainEqual({ ref: "Save", action: "press" })
  })

  test("on the old pages it says where it works, without asking Needle", async () => {
    const needle = scripted([reply([])])
    const planned = await planWithNeedle("make an invoice for Acme", { path: "/invoices", labels: [] }, needle.complete, { today })
    expect(planned.read).toMatchObject({ plan: { say: expect.stringContaining("/next") } })
    expect(needle.queries).toHaveLength(0)
  })
})
