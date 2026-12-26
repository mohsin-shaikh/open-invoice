import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { getDocument, issueDocument, saveDraft, voidDocument } from "../db/repos/documents.ts"
import {
  countUnknownEvents,
  getCloudDocument,
  getCloudSetting,
  lastEventNumber,
  pendingTells,
  saveCloudSetting,
} from "../db/repos/cloud.ts"
import { listDocumentPayments, recordPayment, reversePayment } from "../db/repos/payments.ts"
import { books } from "../db/repos/testing.ts"
import { rows } from "../db/query.ts"
import { replayChanges, readChanges } from "../db/replay.ts"
import { createDatabase, exportDatabase } from "../db/open.ts"
import { loadSql } from "../db/testing.ts"
import { createStore, type Store } from "../db/store.ts"
import { memoryFolder } from "../test/folder.ts"
import { receiptsIn } from "../db/receipts.ts"
import { fakeCloud, viewed } from "../test/cloud.ts"
import { chooseAccount, closeLink, newLink, sendInvoice, turnOff } from "./actions.ts"
import { DEBOUNCE_MS, EVERY_MS, OTHER_ACCOUNT, syncFor } from "./sync.ts"

const A = "11111111-1111-4111-8111-111111111111"
const B = "22222222-2222-4222-8222-222222222222"
const stops: (() => void)[] = []

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Books with one client, and invoices of $100 that aren't issued yet. */
async function setup({ account = "business-a" } = {}) {
  const seeded = await books()
  const folder = memoryFolder()
  folder.access = "ready"
  const receipts = receiptsIn(folder.folder)
  const store = createStore({ db: seeded.db, file: { name: "books.db", write: async () => {} }, receipts })
  const cloud = fakeCloud()
  const sync = syncFor(store, cloud.api)
  const invoice = (id: string) =>
    store.write((db) => {
      const lines = [{ id: `${id}-1`, name: "Work", quantity: "1", unit_price: "100" }]
      saveDraft(db, { id, type: "invoice", party_id: seeded.client, issue_date: "2026-01-01", due_date: "2026-02-01", lines })
      issueDocument(db, id)
    })
  if (account) await store.write((db) => saveCloudSetting(db, { business_id: account }))
  const start = () => stops.push(sync.start())
  const get = <T>(read: (db: typeof seeded.db) => T) => store.write(read)
  const pay = (id: string, amount: number) =>
    store.write((db) => recordPayment(db, { document_id: id, amount, paid_on: "2026-01-05", method: "Check" }))
  const send = (id: string) => sendInvoice(store, id, "ap@globex.test", "")
  return { ...seeded, store, cloud, sync, invoice, start, get, pay, send }
}

const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 3)
const history = (store: Store, id: string) =>
  store.write((db) =>
    rows<{ type: string }>(db, "SELECT type FROM events WHERE document_id = ? ORDER BY created_at, sort_order", [id])
      .map(({ type }) => type)
  )

test("books with no account make no request, whatever happens", async () => {
  const global = vi.spyOn(globalThis, "fetch")
  const { cloud, start, invoice, pay, store } = await setup({ account: "" })
  start()
  await invoice(A)
  await pay(A, 2000)
  await store.write((db) => voidDocument(db, A)).catch(() => {})
  window.dispatchEvent(new Event("focus"))
  window.dispatchEvent(new Event("online"))
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(EVERY_MS * 2)
  expect(cloud.server.requests).toEqual([])
  expect(global).not.toHaveBeenCalled()
})

describe("sending", () => {
  test("uploads, tells what's settled before handing over the link, then records both", async () => {
    const { send, invoice, pay, get, cloud, store } = await setup()
    await invoice(A)
    await pay(A, 4000)
    const sent = await send(A)
    expect(sent).toEqual({ url: "https://pay.test/i/token-1", warning: null })
    expect(cloud.calls()).toEqual([`PUT /invoices/${A}`, `PUT /invoices/${A}/settled`])
    expect(cloud.server.invoices.get(A)!.settled).toBe(4000)
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({
      url: sent.url,
      told_settled: 4000,
      client_email: "ap@globex.test",
      payment_link: null,
    })
    expect(await history(store, A)).toContain("sent")
    expect(await get((db) => pendingTells(db, "business-a"))).toEqual([])
  })

  test("says so when the settled amount can't be told, and tells it later", async () => {
    const { send, invoice, pay, cloud, sync, get } = await setup()
    await invoice(A)
    await pay(A, 4000)
    cloud.server.fail = (call) => (call.endsWith("/settled") ? "offline" : null)
    expect((await send(A)).warning).toMatch(/wrong amount due/)
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({ told_settled: null })
    cloud.server.fail = null
    await sync.run()
    expect(cloud.server.invoices.get(A)!.settled).toBe(4000)
  })

  test("can be done again after a lost reply, or after the books couldn't note it", async () => {
    const { send, invoice, cloud, store, get } = await setup()
    await invoice(A)
    cloud.server.fail = (call) => (call === `PUT /invoices/${A}` ? "offline" : null)
    await expect(send(A)).rejects.toThrow("can't be reached")
    cloud.server.fail = null

    const write = vi.spyOn(store, "write").mockRejectedValueOnce(new Error("The database is closed"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(send(A)).rejects.toThrow("Send it again")
    write.mockRestore()
    expect((await send(A)).url).toBe("https://pay.test/i/token-1")
    expect(await get((db) => getCloudDocument(db, "business-a", A))).not.toBeNull()
  })

  test("says why an invoice can't be sent, and uploads nothing", async () => {
    const { send, store, client, cloud } = await setup()
    await store.write((db) => saveDraft(db, { id: A, type: "invoice", party_id: client, lines: [] }))
    await expect(send(A)).rejects.toThrow("draft invoice can't be sent")
    expect(cloud.calls()).toEqual([])
  })

  test("never goes to another account", async () => {
    const { send, invoice, cloud } = await setup()
    await invoice(A)
    cloud.server.business = "business-b"
    await expect(send(A)).rejects.toThrow(OTHER_ACCOUNT)
    expect(cloud.calls()).toEqual([])
  })

  test("waits for a sync that's running, so the two never cross", async () => {
    const { send, invoice, sync, cloud, pay } = await setup()
    await invoice(A)
    await send(A)
    await pay(A, 100)
    cloud.server.requests.length = 0
    await Promise.all([sync.run(), send(A)])
    expect(cloud.server.requests.map(({ call }) => call.replace(/\/invoices\/[^/]+/, "/invoice"))).toEqual([
      "GET /status",
      "PUT /invoice/settled",
      "GET /events?after=0",
      "GET /status",
      "PUT /invoice",
      "PUT /invoice/settled",
    ])
  })
})

describe("keeping the server right", () => {
  async function sentOne() {
    const made = await setup()
    await made.invoice(A)
    await made.send(A)
    made.cloud.server.requests.length = 0
    return made
  }
  const tells = (calls: string[]) => calls.filter((call) => !call.startsWith("GET"))

  test("tells a change once, shortly after it, and then settles", async () => {
    const { pay, start, cloud } = await sentOne()
    start()
    await settle()
    cloud.server.requests.length = 0
    await pay(A, 2000)
    await pay(A, 500)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100)
    expect(cloud.server.requests).toEqual([])
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 10)
    expect(cloud.calls()).toEqual([`PUT /invoices/${A}/settled`, "GET /events?after=0"])
    expect(cloud.server.requests.find(({ body }) => body)!.body).toEqual({ amount: 2500 })
  })

  test("records what was sent, not what the books say by the answer", async () => {
    const { pay, sync, cloud, store, get } = await sentOne()
    await pay(A, 2000)
    cloud.server.fail = (call) => {
      // Paid while the request is on its way.
      if (call.endsWith("/settled")) {
        cloud.server.fail = null
        void store.write((db) => recordPayment(db, { document_id: A, amount: 1000, paid_on: "2026-01-06", method: "Check" }))
      }
      return null
    }
    await sync.run()
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({ told_settled: 2000 })
    await sync.run()
    expect(cloud.server.invoices.get(A)!.settled).toBe(3000)
  })

  test("a void made offline is told later, after what's settled", async () => {
    const { pay, sync, cloud, store, get } = await sentOne()
    await pay(A, 2000)
    await sync.run()
    await store.write((db) => {
      const [payment] = listDocumentPayments(db, A)
      reversePayment(db, payment.id)
      voidDocument(db, A)
    })
    cloud.server.requests.length = 0
    cloud.server.fail = () => "offline"
    await sync.run()
    expect(sync.getState().problem).toMatch("can't be reached")
    cloud.server.fail = null
    await sync.run()
    expect(tells(cloud.calls())).toEqual([`PUT /invoices/${A}/settled`, `POST /invoices/${A}/void`])
    expect(cloud.server.invoices.get(A)).toMatchObject({ settled: 0, void: true })
    cloud.server.requests.length = 0
    await sync.run()
    expect(tells(cloud.calls())).toEqual([])
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({ told_void: true })
  })

  test("an invoice the server no longer has is marked, not asked about again", async () => {
    const { pay, sync, cloud, get } = await sentOne()
    cloud.server.invoices.clear()
    await pay(A, 2000)
    await sync.run()
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({ url: null })
    expect((await get((db) => getCloudDocument(db, "business-a", A)))!.gone_at).not.toBeNull()
    cloud.server.requests.length = 0
    await sync.run()
    expect(tells(cloud.calls())).toEqual([])
  })

  test("waits as long as a 429 says", async () => {
    const { pay, cloud, start } = await sentOne()
    start()
    await settle()
    cloud.server.fail = (call) =>
      call.endsWith("/settled") ? { status: 429, error: "rate_limited", retryAfter: 3600 } : null
    await pay(A, 2000)
    await settle()
    cloud.server.requests.length = 0
    cloud.server.fail = null
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2)
    expect(cloud.server.requests).toEqual([])
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(cloud.server.invoices.get(A)!.settled).toBe(2000)
  })

  test("asks nothing more once signed out, until someone signs in", async () => {
    const { sync, cloud } = await sentOne()
    cloud.server.email = null
    await sync.run()
    expect(sync.getState().signedOut).toBe(true)
    cloud.server.requests.length = 0
    await sync.run()
    expect(cloud.server.requests).toEqual([])
    cloud.server.email = "ada@example.com"
    sync.signedIn()
    await sync.run()
    expect(cloud.server.requests.length).toBeGreaterThan(0)
  })

  test("another account's events never come in", async () => {
    const { sync, cloud, get } = await sentOne()
    cloud.server.events = [viewed(1, A)]
    cloud.server.fail = (call) => {
      // Another tab signs in as someone else after the run has checked.
      if (call.startsWith("GET /events")) cloud.server.business = "business-b"
      return null
    }
    await sync.run()
    expect(await get((db) => lastEventNumber(db, "business-a"))).toBe(0)
    expect(sync.getState().problem).toBe(OTHER_ACCOUNT)
  })

  test("writes nothing once the books are closed", async () => {
    const { pay, start, cloud, store } = await sentOne()
    start()
    await settle()
    await pay(A, 2000)
    let closed: Promise<boolean> | undefined
    cloud.server.fail = (call) => {
      if (call.endsWith("/settled")) {
        for (const stop of stops.splice(0)) stop()
        closed = store.close()
      }
      return null
    }
    const write = vi.spyOn(store, "write")
    cloud.server.requests.length = 0
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 3)
    await closed
    expect(write).not.toHaveBeenCalled()
    expect(cloud.calls()).toEqual([`PUT /invoices/${A}/settled`])
  })
})

describe("events", () => {
  test("come page by page, apply once, and unknown types wait", async () => {
    const { sync, cloud, invoice, send, get, store } = await setup()
    await invoice(A)
    await send(A)
    cloud.server.pageSize = 2
    cloud.server.events = [viewed(1, A), { ...viewed(2, A), type: "paid" }, viewed(3, B)]
    await sync.run()
    await sync.run()
    expect(await history(store, A)).toEqual(["issued", "sent", "viewed"])
    expect(await get((db) => lastEventNumber(db, "business-a"))).toBe(3)
    expect(await get((db) => countUnknownEvents(db, "business-a"))).toBe(1)

    // Delivered again, as after a lost reply.
    await store.write((db) => db.run("DELETE FROM inbox WHERE number = 3"))
    await sync.run()
    expect((await history(store, A)).filter((type) => type === "viewed")).toHaveLength(1)
  })

  test("that an earlier version left waiting are applied: bounced and marked as spam", async () => {
    const { sync, cloud, invoice, send, store } = await setup()
    await invoice(A)
    await send(A)
    await store.write((db) => {
      for (const [number, type, data] of [
        [1, "bounced", '{"bounce":"hard"}'],
        [2, "complained", "{}"],
      ])
        db.run(
          `INSERT INTO inbox (business_id, number, type, document_id, data, created_at)
           VALUES ('business-a', ?, ?, ?, ?, ?)`,
          [number, type, A, data, new Date().toISOString()],
        )
    })
    cloud.server.requests.length = 0
    await sync.run()
    expect(await history(store, A)).toEqual(["issued", "sent", "bounced", "complained"])
  })

  test("for an invoice that turns up later is applied then", async () => {
    const { sync, cloud, invoice, store, get } = await setup()
    cloud.server.events = [viewed(1, B)]
    await sync.run()
    expect(await history(store, B)).toEqual([])
    await invoice(B)
    await sync.run()
    expect(await history(store, B)).toContain("viewed")
    expect(await get((db) => countUnknownEvents(db, "business-a"))).toBe(0)
  })
})

test("a restored older backup asks for the missing events and says again what's settled", async () => {
  const { store, sync, cloud, invoice, send, pay, get } = await setup()
  await invoice(A)
  await send(A)
  await store.backups.make()
  expect(store.backups.problem.get()).toBeNull()
  await pay(A, 2000)
  cloud.server.events = [viewed(1, A)]
  await sync.run()
  expect(cloud.server.invoices.get(A)!.settled).toBe(2000)

  const [backup] = await store.backups.list()
  await store.backups.restore(backup.name)
  expect(await get((db) => getDocument(db, A)!.balance)).toBe(10000)
  expect(await get((db) => lastEventNumber(db, "business-a"))).toBe(0)
  await sync.run()
  expect(cloud.server.invoices.get(A)!.settled).toBe(0)
  expect(await history(store, A)).toContain("viewed")
})

test("the history of sent invoices replays", async () => {
  const { store, invoice, send, pay, sync } = await setup()
  await invoice(A)
  await send(A)
  await pay(A, 100)
  await sync.run()
  const copy = createDatabase(await loadSql())
  await store.write((db) => {
    exportDatabase(db)
    replayChanges(copy, readChanges(db))
    expect(rows(copy, "SELECT * FROM cloud_documents")).toEqual(rows(db, "SELECT * FROM cloud_documents"))
  })
})

describe("links", () => {
  test("can be replaced and closed, and history says so", async () => {
    const { store, invoice, send, get } = await setup()
    await invoice(A)
    await send(A)
    await newLink(store, A)
    expect((await get((db) => getCloudDocument(db, "business-a", A)))!.url).toBe("https://pay.test/i/token-2")
    await closeLink(store, A)
    expect((await get((db) => getCloudDocument(db, "business-a", A)))!.url).toBeNull()
    expect(await history(store, A)).toEqual(["issued", "sent", "link_replaced", "link_closed"])
  })

  test("turning off changes nothing when the server can't do it, and forgets the links when it can", async () => {
    const { store, cloud, invoice, send, get } = await setup()
    await invoice(A)
    await send(A)
    cloud.server.fail = (call) => (call === "DELETE /invoices" ? "offline" : null)
    await expect(turnOff(store)).rejects.toThrow("can't be reached")
    expect((await get((db) => getCloudDocument(db, "business-a", A)))!.url).not.toBeNull()
    expect((await get(getCloudSetting)).business_id).toBe("business-a")

    cloud.server.fail = null
    await turnOff(store)
    expect(await get((db) => getCloudDocument(db, "business-a", A))).toMatchObject({ url: null })
    expect((await get(getCloudSetting)).business_id).toBe("")
    expect(await history(store, A)).toContain("link_closed")
  })

  test("sent with one account counts as not sent with another, and is found again on going back", async () => {
    const { store, cloud, invoice, send, get } = await setup()
    await invoice(A)
    await send(A)
    cloud.server.business = "business-b"
    await chooseAccount(store, "business-b")
    expect(await get((db) => getCloudDocument(db, "business-b", A))).toBeNull()
    cloud.server.business = "business-a"
    await chooseAccount(store, "business-a")
    expect(await get((db) => getCloudDocument(db, "business-a", A))).not.toBeNull()
  })
})
