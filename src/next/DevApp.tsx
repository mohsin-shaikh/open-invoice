import { booksFrom } from "../db/connect.ts"
import { exportDatabase } from "../db/open.ts"
import { issueDocument, saveDraft } from "../db/repos/documents.ts"
import { saveItem, listItems } from "../db/repos/items.ts"
import { listParties, saveParty } from "../db/repos/parties.ts"
import { listTaxGroups, saveTaxGroup, saveTaxRate } from "../db/repos/taxes.ts"
import type { Store } from "../db/store.ts"
import { browserFiles } from "./browserFile.ts"
import { NextApp } from "./NextApp.tsx"

const BATCH = 100

const files = browserFiles()
const books = booksFrom(files.source)

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** Makes `count` issued invoices. */
async function seed(store: Store, count: number) {
  const { clients, item, tax } = await store.write((db, actor) => {
    if (!listParties(db, { role: "client" }).length) {
      for (let n = 1; n <= 20; n++) saveParty(db, { name: `Sample client ${n}`, is_client: true }, actor)
    }
    const prices = [{ currency: "USD", unit_price: "120" }]
    return {
      clients: listParties(db, { role: "client" }).map((client) => client.id),
      item:
        listItems(db)[0]?.id ??
        saveItem(db, { type: "service", name: "Consulting", prices }, actor),
      tax:
        listTaxGroups(db)[0]?.id ??
        saveTaxGroup(
          db,
          { name: "Sales tax", rate_ids: [saveTaxRate(db, { name: "State", rate: "6.25" }, actor)] },
          actor,
        ),
    }
  })
  for (let done = 0; done < count; done += BATCH) {
    await store.write((db, actor) => {
      for (let n = done; n < Math.min(done + BATCH, count); n++) {
        const age = n % 90
        const id = saveDraft(
          db,
          {
            type: "invoice",
            party_id: clients[n % clients.length],
            issue_date: day(-age),
            due_date: day(30 - age),
            lines: [
              {
                id: crypto.randomUUID(),
                item_id: item,
                name: "Consulting",
                quantity: String(1 + (n % 8)),
                unit_price: "120",
                tax_group_id: tax,
              },
            ],
          },
          actor,
        )
        issueDocument(db, id, actor)
      }
    })
    // Lets the page paint and the file save between batches.
    await new Promise((resolve) => setTimeout(resolve))
  }
}

/** Milliseconds to export the database, and to write those bytes to the file. */
async function timeSave(store: Store) {
  await store.flush()
  const start = performance.now()
  const bytes = await store.query({ key: "export", areas: [], read: exportDatabase })
  const exported = performance.now()
  await files.current()!.write(bytes)
  return { export: exported - start, write: performance.now() - exported }
}

function expose(store: Store | null) {
  Object.assign(window, {
    books: store
      ? {
          store,
          seed: (count: number) => seed(store, count),
          timeSave: () => timeSave(store),
        }
      : undefined,
  })
}

export default function DevApp() {
  return <NextApp books={books} onStore={expose} />
}
