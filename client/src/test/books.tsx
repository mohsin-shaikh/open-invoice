import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Database } from "sql.js"
import { AppRoot } from "../app/AppRoot"
import { booksFrom, pickedFiles } from "../db/connect"
import { exportDatabase, openDatabase } from "../db/open"
import { getDocument, issueDocument, listDocuments, newInvoice, saveDraft } from "../db/repos/documents"
import { getParty, listParties, saveParty } from "../db/repos/parties"
import { updateOrganization } from "../db/repos/settings"
import { saveTaxGroup, saveTaxRate } from "../db/repos/taxes"
import { loadSql } from "../db/testing"
import { today } from "../core/read"
import { disk } from "./disk"

type Seed = {
  clients?: { name: string; email?: string }[]
  /** Numbered INV-0001, INV-0002… in order, for `client`, which has to be among the clients. */
  issued?: { client: string; currency?: string }[]
  drafts?: { client: string }[]
}

async function withBooks<T>(run: (db: Database) => T) {
  const db = openDatabase(await loadSql(), disk.read()!)
  try {
    return run(db)
  } finally {
    db.close()
  }
}

/** Books already set up, with a tax called "GST 18%", kept as the ones to reopen. */
export async function seedBooks({ clients = [], issued = [], drafts = [] }: Seed = {}) {
  await (await booksFrom(pickedFiles).create({ name: "Acme Studio" }))!.close()
  return withBooks((db) => {
    updateOrganization(db, { name: "Acme Studio" })
    saveTaxGroup(db, { name: "GST 18%", rate_ids: [saveTaxRate(db, { name: "GST", rate: "18" })] })
    const parties = new Map(clients.map((client) => [client.name, saveParty(db, { ...client, is_client: true })]))
    const draft = (client: string, currency = "USD") =>
      saveDraft(db, {
        ...newInvoice(db, { party_id: parties.get(client)!, today: today() }),
        id: crypto.randomUUID(),
        currency,
        lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100" }],
      }) as unknown as string
    const ids: Record<string, string> = {}
    for (const { client, currency } of issued) {
      const id = draft(client, currency)
      issueDocument(db, id)
      ids[getDocument(db, id)!.number!] = id
    }
    drafts.forEach(({ client }, i) => (ids[i ? `draft${i + 1}` : "draft"] = draft(client)))
    disk.put(exportDatabase(db))
    return { ids }
  })
}

/** Reads the books as they're saved. */
export const readBooks = <T,>(read: (db: Database) => T) => withBooks(read)

/** Adds to the seeded books, before the app opens them. */
export const changeBooks = <T,>(change: (db: Database) => T) =>
  withBooks((db) => {
    const result = change(db)
    disk.put(exportDatabase(db))
    return result
  })

export const savedInvoices = () =>
  withBooks((db) => listDocuments(db, { type: "invoice" }).map(({ id }) => getDocument(db, id)!))

export const savedClients = () =>
  withBooks((db) =>
    listParties(db, { role: "client", includeArchived: true }).map(({ id }) => getParty(db, id)!),
  )

/** The real app at one of its pages, over the seeded books. */
export async function renderBooks(path = "/invoices") {
  if (!disk.read()) await seedBooks()
  window.history.replaceState(null, "", path)
  const user = userEvent.setup()
  const view = render(<AppRoot />)
  await screen.findByRole("navigation", { name: "Main" }, { timeout: 5000 })
  await screen.findByRole("heading", { level: 1 })
  return { user, ...view }
}

/**
 * The open books outlive the page, so close them before the next test puts others on the disk.
 * Close any dialog first: it hides the page behind it.
 */
export async function closeBooks() {
  const button = screen.queryByRole("button", { name: "Close file" })
  if (button) {
    await userEvent.click(button)
    await screen.findByRole("heading", { name: "Open a database" }, { timeout: 5000 })
  }
  cleanup()
}
