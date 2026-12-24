// A list that's slow to be read is waited for: "couldn't find" is only said once it's true.

import { afterEach, describe, expect, test, vi } from "vitest"
import { saveParty } from "../../db/repos/parties"
import { changeBooks, renderBooks, seedBooks } from "../../test/books"
import { ask, call, leave } from "../../test/online"

const slow = vi.hoisted(() => ({ ms: 0 }))

vi.mock("../../db/store", async (original) => {
  const real = await original<typeof import("../../db/store")>()
  return {
    ...real,
    createStore(options: Parameters<typeof real.createStore>[0]) {
      const store = real.createStore(options)
      const query = store.query.bind(store)
      store.query = async (asked) => {
        if (asked.key.startsWith("parties:") && slow.ms) await new Promise((resolve) => setTimeout(resolve, slow.ms))
        return query(asked)
      }
      return store
    },
  }
})

afterEach(async () => {
  slow.ms = 0
  await leave()
})

// More than a page of them, so the one meant is only shown once the search is.
async function seed() {
  await seedBooks()
  await changeBooks((db) => {
    for (let i = 1; i <= 60; i++) saveParty(db, { name: `Client ${String(i).padStart(2, "0")}`, is_client: true })
  })
  await renderBooks("/invoices")
}

describe("a slow list", () => {
  test("is waited for, past the first page", async () => {
    await seed()
    slow.ms = 3500
    const result = await ask("open client 60", call("open_record", { kind: "client", name: "Client 60" }))
    expect(result.status, result.message).toBe("done")
  }, 30_000)

  test("says couldn't find only once it has been read", async () => {
    await seed()
    slow.ms = 3500
    const started = Date.now()
    const result = await ask("open globex", call("open_record", { kind: "client", name: "Globex" }))
    expect(result.message).toBe("I couldn't find a client for “Globex”.")
    expect(Date.now() - started).toBeGreaterThanOrEqual(3500)
  }, 30_000)
})
