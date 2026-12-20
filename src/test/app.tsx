import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import initSqlJs from "sql.js"
import { expect } from "vitest"
import App from "../app/App"
import { blankClient, type Client } from "../clients/client"
import { allInvoices, listClients, openInvoiceDb, putClient, putInvoice } from "../storage/db"
import { blankInvoice, type Invoice } from "../invoices/invoice"
import { disk } from "./disk"

export async function seed(...invoices: Partial<Invoice>[]) {
  return (await seedWith({ invoices })).invoices
}

export async function seedWith({
  clients = [],
  invoices = [],
}: {
  clients?: Partial<Client>[]
  invoices?: Partial<Invoice>[]
}) {
  const db = openInvoiceDb(await initSqlJs())
  const made = {
    clients: clients.map((start) => blankClient(start)),
    invoices: invoices.map((start) => blankInvoice(start)),
  }
  made.clients.forEach((client) => putClient(db, client))
  made.invoices.forEach((invoice) => putInvoice(db, invoice))
  disk.put(db.export())
  return made
}

export async function savedClients() {
  return listClients(openInvoiceDb(await initSqlJs(), disk.bytes!))
}

export async function savedInvoices() {
  return allInvoices(openInvoiceDb(await initSqlJs(), disk.bytes!))
}

export async function renderApp(path = "/invoices") {
  window.history.replaceState(null, "", path)
  const user = userEvent.setup()
  const view = render(<App />)
  if (!disk.bytes) {
    await user.click(await screen.findByRole("button", { name: "Create database…" }))
  }
  await waitFor(() => expect(document.querySelector("main .page-head, main .empty")).toBeTruthy())
  return { user, ...view }
}
