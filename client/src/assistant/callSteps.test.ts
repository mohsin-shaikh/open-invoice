import { type ToolCall } from "@open-invoice/shared"
import { describe, expect, test } from "vitest"
import { amountsIn, clientIn, pageAskedFor, startCursor, stepsFor, UnknownCall } from "./callSteps"
import { planWithHosted } from "./hosted"
import { pageFromSnapshot, type PageContext } from "./page"

const today = new Date(2026, 11, 20)
const dashboard = { path: "/", labels: ["New client: press", "New invoice: press", "Currency: setValue"] }
type Page = PageContext

// Plans a command as the app does, with a model that answers these calls.
const planWith = (command: string, page: Page, calls: ToolCall[], { lastClient }: { lastClient?: string } = {}) =>
  planWithHosted(command, page, async () => calls, { today, lastClient })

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
  path: "/clients",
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
// The steps without what the runner resolves them with, or why there are none.
const steps = (planned: Awaited<ReturnType<typeof planWith>>) =>
  planned.read.ok && "steps" in planned.read.plan
    ? planned.read.plan.steps.map(({ ref, action, args }) => (args ? { ref, action, args } : { ref, action }))
    : planned.read
const plan = async (command: string, page: Page, calls: ToolCall[], options?: { lastClient?: string }) =>
  steps(await planWith(command, page, calls, options))
const addClient = (args: Record<string, unknown>) => ({ name: "add_client", arguments: args })

describe("calls to steps", () => {
  test("asking to see a page goes there without asking a model", async () => {
    let asked = 0
    const planned = await planWithHosted(
      "Can you show me my clients?",
      pageFromSnapshot("/invoices", []),
      async () => {
        asked++
        return [{ name: "open_invoice", arguments: { number: "clients" } }]
      },
      { today },
    )
    expect(steps(planned)).toEqual(goTo("Clients"))
    expect(asked).toBe(0)
  })

  test("open_invoice with a page name goes to that page, and with no number does nothing", async () => {
    const page = pageFromSnapshot("/invoices", [])
    const toClients = [{ name: "open_invoice", arguments: { number: "clients" } }]
    expect(await plan("bring up my client list", page, toClients)).toEqual(goTo("Clients"))
    const nonsense = [{ name: "delete_invoice", arguments: { number: "the old one" } }]
    expect(await plan("delete the old one", page, nonsense)).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: that isn't an invoice number." },
    })
  })

  const editInitech = [
    { ref: "Actions for Initech", action: "press", args: ["Edit"] },
    { ref: "Client email", action: "setValue", args: ["billing@initech.com"] },
    { ref: "Save", action: "press" },
  ]

  test("update_client changes the named client's email", async () => {
    const calls = [{ name: "update_client", arguments: { client: "Initech", email: "billing@initech.com" } }]
    expect(await plan("update Initech's email to billing@initech.com", clientsPage, calls)).toEqual(editInitech)
  })

  test("update_client treats a name argument as the client to change, unless the command renames", async () => {
    const calls = [{ name: "update_client", arguments: { name: "Initech", address: "billing@initech.com" } }]
    expect(await plan("change the email of Initech to billing@initech.com", clientsPage, calls)).toEqual(editInitech)
  })

  test("add_client on a change request edits the client the words name", async () => {
    const calls = [addClient({ name: "billing@initech.com" })]
    expect(await plan("update Initech's email to billing@initech.com", clientsPage, calls)).toEqual(editInitech)
  })

  test("a change with no client named edits the one the conversation was last about", async () => {
    // Seen on 2026-12-20: "update email to example@client.com" made a client named after the email.
    const calls = [addClient({ name: "example@client.com" })]
    expect(await plan("update email to example@client.com", dashboard, calls, { lastClient: "example client" })).toEqual([
      ...goTo("Clients"),
      { ref: "Search clients", action: "setValue", args: ["example client"] },
      { ref: "Actions for example client", action: "press", args: ["Edit"] },
      { ref: "Client email", action: "setValue", args: ["example@client.com"] },
      { ref: "Save", action: "press" },
    ])
    expect(await plan("update email to example@client.com", dashboard, calls)).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: say which client to change, or open it first." },
    })
  })

  test("on a client's own page a change fills its form and saves", async () => {
    const calls = [addClient({ name: "Initech", email: "ap@initech.com" })]
    expect(await plan("change the email to ap@initech.com", { path: "/clients/:id/edit", labels: [] }, calls)).toEqual([
      { ref: "Client email", action: "setValue", args: ["ap@initech.com"] },
      { ref: "Save", action: "press" },
    ])
  })

  test("a line item asked for off the invoice form starts a new invoice, and a lone amount is the rate", async () => {
    // Only add_line_item, with 5000 as the quantity.
    const calls = [{ name: "add_line_item", arguments: { description: "logo design", quantity: 5000, rate: null } }]
    expect(await plan("invoice for Acme, logo design 5000", dashboard, calls)).toEqual([
      { ref: "New invoice", action: "press" },
      ...choose("Acme"),
      { ref: "Line 1 > Name", action: "setValue", args: ["logo design"] },
      { ref: "Line 1 > Quantity", action: "setValue", args: [1] },
      { ref: "Line 1 > Unit price", action: "setValue", args: [5000] },
      { ref: "Done", action: "press" },
    ])
  })

  test("create_invoice after a line item fills the same new invoice", async () => {
    const planned = await planWith("bill Acme 5000 for logo design", dashboard, [
      { name: "add_line_item", arguments: { description: "logo design", rate: 5000 } },
      { name: "create_invoice", arguments: { client: "Acme", description: "logo design", rate: 5000 } },
    ])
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

  test("says why when nothing could be done", async () => {
    const list = pageFromSnapshot("/invoices", [])
    expect(await plan("save it", list, [{ name: "save_invoice", arguments: {} }])).toEqual({
      ok: true,
      plan: { say: "I couldn't do that: no invoice is open to save." },
    })
  })

  test("calls only for functions we don't have say it can't, safely", async () => {
    const calls = [{ name: "get_weather", arguments: {} }]
    expect(await plan("what's the weather today?", pageFromSnapshot("/invoices", []), calls)).toEqual({
      ok: true,
      plan: { say: "I can't do that here yet." },
    })
  })

  test("a call for a function we don't have is skipped, and the rest still run", async () => {
    const page = { path: "/", labels: ["New client: press", "New invoice: press"] }
    expect(() => stepsFor({ name: "send_email", arguments: {} }, startCursor(page))).toThrow(UnknownCall)
    const planned = await planWith("add a client called Acme", page, [
      { name: "send_email", arguments: {} },
      addClient({ name: "Acme", email: "info@therateacme.com", address: "dummy", phone: "1" }),
    ])
    expect(planned.skipped).toEqual(['No function "send_email".'])
    expect(planned.read.ok && "steps" in planned.read.plan && planned.read.plan.steps.map((step) => step.ref)).toEqual([
      "New client",
      "Client name",
      "Client email",
      "Billing address line 1",
      "Save",
    ])
  })

  test.each(["set inv-0003 to paid", "Please remove invoice INV-0003", "whats the wether"])(
    "a stray line item on %j doesn't make a new invoice",
    async (command) => {
      const calls = [{ name: "add_line_item", arguments: { description: "paid" } }]
      expect(await plan(command, pageFromSnapshot("/invoices", []), calls)).toEqual({
        ok: true,
        plan: { say: "I can't do that here yet." },
      })
    },
  )

  test("deleting an issued invoice opens its Void question, whose button asks the person", async () => {
    const list = { path: "/invoices", labels: ["Actions for INV-0003: press"] }
    expect(await plan("delete inv-0003", list, [{ name: "delete_invoice", arguments: { number: "3" } }])).toEqual([
      { ref: "Actions for INV-0003", action: "press", args: ["Void…"] },
      { ref: "Void INV-0003?", action: "press", args: ["Void invoice"] },
    ])
  })

  test("a row that isn't on the list as shown is searched for, past any filter", async () => {
    const list = { path: "/invoices", labels: ["Actions for INV-0099: press"] }
    expect(await plan("open INV-0003", list, [{ name: "open_invoice", arguments: { number: "INV-0003" } }])).toEqual([
      { ref: "Filter invoices", action: "setValue", args: ["all"] },
      { ref: "Search invoices", action: "setValue", args: ["INV-0003"] },
      { ref: "Actions for INV-0003", action: "press", args: ["Open"] },
    ])
  })

  test("a tax goes on every line, and a discount is an amount unless the words say percent", async () => {
    const form = { path: "/invoices/new", labels: ["Remove line 1: press", "Remove line 2: press"] }
    expect(await plan("tax 18 percent", form, [{ name: "set_tax", arguments: { percent: 18 } }])).toEqual([
      { ref: "Line 1 > Tax", action: "setValue", args: [{ tax: "18%" }] },
      { ref: "Line 2 > Tax", action: "setValue", args: [{ tax: "18%" }] },
    ])
    const discount = [{ name: "set_discount", arguments: { amount: 10 } }]
    expect(await plan("discount 10", form, discount)).toMatchObject([{ args: ["fixed"] }, { args: ["10"] }])
    expect(await plan("10% discount", form, discount)).toMatchObject([{ args: ["percent"] }, { args: ["10"] }])
  })

  test("an invoice that's only being viewed isn't changed, and no new one is started", async () => {
    const view = { path: "/invoices/:id", labels: ["Copy: press"] }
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
})
