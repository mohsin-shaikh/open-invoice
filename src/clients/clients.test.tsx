import { screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { describe, expect, test } from "vitest"
import { renderApp, savedClients, savedInvoices, seedWith } from "../test/app"

let approve = false
const agent = createAgent({ allow: (step) => !step.confirm || approve })

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const heading = () => document.querySelector("main .page-head h2, main .empty h2")?.textContent
const names = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent)

const someClients = [
  { name: "Globex Corporation", email: "accounts@globex.example", address: "500 Industrial Way" },
  { name: "Initech LLC", email: "ap@initech.example" },
  { name: "Umbrella Health", email: "finance@umbrella.example" },
]

describe("clients page", () => {
  test("lists clients by name and searches by name or email", async () => {
    await seedWith({ clients: someClients })
    const { user } = await renderApp()
    await user.click(screen.getByRole("link", { name: "Clients" }))

    expect(heading()).toBe("Clients")
    expect(screen.getByRole("link", { name: "Clients" }).getAttribute("aria-current")).toBe("page")
    expect(names()).toEqual(["Globex Corporation", "Initech LLC", "Umbrella Health"])

    await user.type(screen.getByRole("searchbox", { name: "Search clients" }), "umbrella")
    expect(names()).toEqual(["Umbrella Health"])
    await user.clear(screen.getByRole("searchbox", { name: "Search clients" }))
    await user.type(screen.getByRole("searchbox", { name: "Search clients" }), "initech.example")
    expect(names()).toEqual(["Initech LLC"])
    await user.type(screen.getByRole("searchbox", { name: "Search clients" }), "zzz")
    expect(screen.getByText("No client matches “initech.examplezzz”.")).toBeTruthy()
  })

  test("adds a client, and refuses a name already used", async () => {
    await seedWith({ clients: someClients })
    const { user } = await renderApp("/clients/new")

    await user.type(field("Name"), "initech llc")
    await user.click(screen.getByRole("button", { name: "Add client" }))
    expect(await screen.findByText("You already have a client called initech llc")).toBeTruthy()

    await user.clear(field("Name"))
    await user.type(field("Name"), "Stark Industries")
    await user.type(field("Email"), "payables@stark.example")
    await user.click(screen.getByRole("button", { name: "Add client" }))

    await waitFor(() => expect(heading()).toBe("Clients"))
    expect(names()).toContain("Stark Industries")
    expect((await savedClients()).map((client) => client.name)).toContain("Stark Industries")
  })

  test("editing a client leaves invoices already made as they were", async () => {
    const { clients } = await seedWith({ clients: [someClients[0]] })
    const [globex] = clients
    await seedWith({
      clients: [globex],
      invoices: [{ number: "INV-0001", clientId: globex.id, toName: globex.name }],
    })
    const { user } = await renderApp(`/clients/${globex.id}`)

    expect(heading()).toBe("Edit Globex Corporation")
    expect(screen.getByRole("link", { name: "Open INV-0001" })).toBeTruthy()
    await user.clear(field("Name"))
    await user.type(field("Name"), "Globex Group")
    await user.click(screen.getByRole("button", { name: "Save changes" }))

    expect(await screen.findByText("Changes saved")).toBeTruthy()
    expect(heading()).toBe("Edit Globex Group")
    expect((await savedClients())[0].name).toBe("Globex Group")
    expect((await savedInvoices())[0].toName).toBe("Globex Corporation")
  })

  test("deleting a client asks first and keeps its invoices", async () => {
    const globex = { id: "globex", ...someClients[0] }
    await seedWith({
      clients: [globex],
      invoices: [{ number: "INV-0001", clientId: "globex", toName: globex.name }],
    })
    const { user } = await renderApp("/clients")

    await user.click(screen.getByRole("button", { name: "Delete Globex Corporation" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete client Globex Corporation?",
    })
    expect(dialog.textContent).toContain("Its 1 invoice keeps its billing details")
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))

    expect(await screen.findByText("Client deleted")).toBeTruthy()
    await waitFor(async () => expect(await savedClients()).toEqual([]))
    expect((await savedInvoices())[0]).toMatchObject({
      clientId: null,
      toName: "Globex Corporation",
    })
  })

  test("an agent needs a person to delete a client", async () => {
    await seedWith({ clients: someClients })
    await renderApp("/clients")
    const remove = { steps: [{ ref: "Delete Initech LLC", action: "press", args: ["Delete"] }] }

    approve = false
    expect((await agent.act(remove)).ok).toBe(false)
    expect(names()).toContain("Initech LLC")

    approve = true
    expect((await agent.act(remove)).ok).toBe(true)
    approve = false
    expect(names()).not.toContain("Initech LLC")
  })
})

describe("choosing a client on an invoice", () => {
  test("searching by email and choosing fills in the billing details", async () => {
    await seedWith({ clients: someClients })
    const { user } = await renderApp("/invoices/new")

    const picker = screen.getByRole("combobox", { name: "Saved client" })
    await user.type(picker, "finance@")
    await screen.findByRole("option", { name: "Umbrella Health" })
    const options = screen
      .getAllByRole("option")
      .filter((option) => !option.textContent?.startsWith("Add"))
    expect(options.map((option) => option.textContent)).toEqual([
      "Umbrella Health finance@umbrella.example",
    ])
    await user.click(options[0])

    expect(field("Client name").value).toBe("Umbrella Health")
    expect(field("Client email").value).toBe("finance@umbrella.example")

    await user.click(screen.getByRole("button", { name: "Create invoice" }))
    await waitFor(() => expect(heading()).toBe("Invoices"))
    const [invoice] = await savedInvoices()
    const umbrella = (await savedClients()).find((client) => client.name === "Umbrella Health")!
    expect(invoice.clientId).toBe(umbrella.id)
    expect(umbrella.invoiceCount).toBe(1)
  })

  test("an agent chooses a client by name", async () => {
    await seedWith({ clients: someClients })
    await renderApp("/invoices/new")

    const result = await agent.act({
      steps: [{ ref: "Saved client", action: "setValue", args: ["Globex Corporation"] }],
    })
    expect(result.ok, result.error?.message).toBe(true)
    expect(field("Client address").value).toBe("500 Industrial Way")
  })

  test("adds a client you haven't saved yet, then clearing unlinks it", async () => {
    await seedWith({ clients: someClients })
    const { user } = await renderApp("/invoices/new")

    await user.type(screen.getByRole("combobox", { name: "Saved client" }), "Hooli")
    await user.click(await screen.findByRole("option", { name: "Add “Hooli” as a client" }))

    expect(await screen.findByText("Client added")).toBeTruthy()
    expect(field("Client name").value).toBe("Hooli")
    expect((await savedClients()).map((client) => client.name)).toContain("Hooli")

    await user.click(screen.getByRole("button", { name: "Clear client" }))
    expect(field("Client name").value).toBe("")
  })
})
