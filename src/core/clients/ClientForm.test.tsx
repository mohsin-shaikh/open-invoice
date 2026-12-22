import { act, screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { getParty, listParties } from "../../db/repos/parties"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string) => screen.getByRole("button", { name })

test("a new client is saved with contacts, addresses and exemptions", async () => {
  const { user, router, store } = await renderRoutes(routes, "clients/new")
  await user.type(await screen.findByRole("textbox", { name: "Client name" }), "Initech")
  await user.type(field("Payment terms (days)"), "15")

  await user.click(button("Add contact"))
  expect(document.activeElement).toBe(field("Contact 1 name"))
  await user.type(field("Contact 1 name"), "Bill")
  await user.click(button("Add contact"))
  await user.type(field("Contact 2 name"), "Peter")
  await user.click(screen.getByRole("radio", { name: "Peter" }))
  await user.click(button("Add contact"))
  await user.click(button("Remove contact 3"))
  expect(screen.queryByRole("textbox", { name: "Contact 3 name" })).toBeNull()
  expect(document.activeElement).toBe(button("Remove contact 2"))

  await user.type(field("Billing address line 1"), "4120 Freidrich Ln")
  await user.type(field("Billing city"), "Austin")

  await user.click(button("Add exemption"))
  await user.click(screen.getByRole("combobox", { name: "Exemption 1 state" }))
  await user.click(await screen.findByRole("option", { name: "Texas" }))
  await user.type(field("Exemption 1 certificate number"), "TX-9")
  await user.click(button("Add exemption"))
  await user.click(button("Remove exemption 2"))

  await user.click(button("Save"))
  await screen.findByRole("heading", { level: 1, name: "Initech" })
  const [id] = (await store.write((db) => listParties(db)))
    .filter((party) => party.name === "Initech")
    .map((party) => party.id)
  expect(router.state.location.pathname).toBe(`/next/clients/${id}`)
  expect(await screen.findByText("Added Initech")).toBeTruthy()

  const saved = (await store.write((db) => getParty(db, id)))!
  expect(saved).toMatchObject({ is_client: true, terms_days: 15, currency: null })
  expect(saved.contacts.map((c) => [c.name, c.is_primary])).toEqual([
    ["Peter", true],
    ["Bill", false],
  ])
  expect(saved.addresses).toMatchObject([
    { kind: "billing", line1: "4120 Freidrich Ln", city: "Austin", country_code: "US" },
  ])
  expect(saved.exemptions).toMatchObject([{ state: "TX", certificate_number: "TX-9" }])
})

test("problems are listed, linked to their fields and nothing is saved", async () => {
  const { user, store } = await renderRoutes(routes, "clients/new")
  await user.type(await screen.findByRole("textbox", { name: "Payment terms (days)" }), "soon")
  await user.click(button("Add contact"))
  await user.click(button("Add exemption"))
  await user.click(button("Save"))

  const summary = screen.getByRole("heading", { name: "4 problems to fix" }).parentElement!
  expect(document.activeElement).toBe(summary)
  expect(field("Client name").getAttribute("aria-invalid")).toBe("true")
  await user.click(within(summary).getByRole("link", { name: "Contact 1 name is required" }))
  expect(document.activeElement).toBe(field("Contact 1 name"))
  await user.click(within(summary).getByRole("link", { name: "Exemption 1 state is required" }))
  expect(document.activeElement).toBe(
    screen.getByRole("combobox", { name: "Exemption 1 state" }),
  )
  expect(await store.write((db) => listParties(db))).toHaveLength(1)
})

test("editing keeps the stored rows and can add a ship-to address", async () => {
  const { user, store, client, router } = await renderRoutes(routes, "clients")
  const before = (await store.write((db) => getParty(db, client)))!
  await router.navigate(`/next/clients/${client}/edit`)
  await screen.findByRole("heading", { name: "Edit Globex" })
  await user.click(screen.getByRole("checkbox", { name: "Ship to the billing address" }))
  await user.type(field("Ship-to city"), "Dallas")
  await user.click(button("Save"))
  await screen.findByRole("heading", { level: 1, name: "Globex" })

  const after = (await store.write((db) => getParty(db, client)))!
  expect(after.contacts).toEqual(before.contacts)
  expect(after.exemptions).toEqual(before.exemptions)
  expect(after.addresses).toMatchObject([
    { id: before.addresses[0].id, kind: "billing" },
    { kind: "shipping", city: "Dallas" },
  ])
})

test("leaving with unsaved changes asks first", async () => {
  const { user, router } = await renderRoutes(routes, "clients/new")
  const name = await screen.findByRole("textbox", { name: "Client name" })
  await user.type(name, "Half done")
  await user.click(button("Cancel"))

  const dialog = await screen.findByRole("alertdialog", { name: "Leave without saving?" })
  await user.click(within(dialog).getByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(router.state.location.pathname).toBe("/next/clients/new")
  expect(document.activeElement).toBe(button("Cancel"))

  await user.click(button("Cancel"))
  await user.click(await screen.findByRole("button", { name: "Leave" }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/clients"))
})

test("an untouched form leaves without asking", async () => {
  const { user, router } = await renderRoutes(routes, "clients/new")
  await user.click(await screen.findByRole("button", { name: "Cancel" }))
  expect(router.state.location.pathname).toBe("/next/clients")
})

test("a client that doesn't exist says so", async () => {
  const { router } = await renderRoutes(routes, "clients/nope")
  await screen.findByRole("heading", { level: 1, name: "Client not found" })
  await act(() => router.navigate("/next/clients/nope/edit"))
  await screen.findByRole("link", { name: "Go to Clients" })
})

test("an agent can add a client", async () => {
  const agent = createAgent()
  const { store } = await renderRoutes(routes, "clients/new")
  await screen.findByRole("textbox", { name: "Client name" })
  const entries = agent
    .snapshot()
    .filter((entry) => !entry.offPage && !["more", "closed"].includes(entry.component))
  for (const entry of entries) {
    expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
  }
  const result = await agent.act({
    steps: [
      { ref: "Client name", action: "setValue", args: ["Hooli"] },
      { ref: "Client email", action: "setValue", args: ["ap@hooli.test"] },
      { ref: "Add contact", action: "press" },
      { ref: "Contact 1 name", action: "setValue", args: ["Gavin"] },
      { ref: "Save", action: "press" },
    ],
  })
  expect(result.ok, result.error?.message).toBe(true)
  await screen.findByRole("heading", { level: 1, name: "Hooli" })
  const names = (await store.write((db) => listParties(db))).map((party) => party.name)
  expect(names).toContain("Hooli")
})
