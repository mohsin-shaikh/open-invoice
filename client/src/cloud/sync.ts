// Keeps the server right about what was sent, and brings its events into the books. Books that
// aren't with an account make no request from here.

import type { Database } from "sql.js"
import type { Store } from "../db/store.ts"
import {
  applyEvents,
  getCloudSetting,
  hasEventsToApply,
  lastEventNumber,
  markGone,
  markTold,
  pendingTells,
  saveEvents,
  type Tell,
} from "../db/repos/cloud.ts"
import { cloudApi, CloudError, type CloudApi } from "./api.ts"

export const DEBOUNCE_MS = 1500
export const EVERY_MS = 5 * 60_000

export const OTHER_ACCOUNT = "This browser is signed in to another account. Check Settings → Cloud."

export type SyncState = {
  /** The server said nobody is signed in: nothing is asked until someone signs in. */
  signedOut: boolean
  /** When it last did all it had to. */
  lastOk: number | null
  problem: string | null
}

const START: SyncState = { signedOut: false, lastOk: null, problem: null }

/** Thrown to end a run that has nothing more it may do. */
class Stop extends Error {}

function createSync(store: Store, api: CloudApi) {
  let state = START
  const listeners = new Set<() => void>()
  let started = 0
  // One at a time: sync runs and whatever else changes the server's copies.
  let lane: Promise<unknown> = Promise.resolve()
  let queued: { at: number; done: Promise<void> } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryAt = 0

  function set(next: Partial<SyncState>) {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  function exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = lane.then(run, run)
    lane = next.catch(() => {})
    return next
  }

  const read = <T>(run: (db: Database) => T) => store.query({ key: "cloud:sync", areas: [], read: run })

  // Books that closed, or a session that stopped, take no more writes.
  const write = <T>(at: number, run: (db: Database, actor: string) => T) => {
    if (at !== started) throw new Stop()
    return store.write(run)
  }

  /** Whether the signed-in account is still the one these books are with. */
  async function sameAccount(businessId: string) {
    const status = await api.status()
    if (!status.on) throw new CloudError("cloud_off")
    if (status.email === null) throw new CloudError("not_signed_in")
    if (status.business_id !== businessId) {
      set({ problem: OTHER_ACCOUNT })
      throw new Stop()
    }
  }

  async function tell(at: number, businessId: string, one: Tell) {
    if (at !== started) throw new Stop()
    try {
      // Settled first: voiding says nothing about what was paid.
      if (one.settled !== null) {
        await api.tellSettled(one.document_id, one.settled)
        await write(at, (db, actor) => markTold(db, one.id, { settled: one.settled! }, actor))
      }
      if (one.void) {
        await api.tellVoid(one.document_id)
        await write(at, (db, actor) => markTold(db, one.id, { void: true }, actor))
      }
    } catch (error) {
      if (!(error instanceof CloudError) || error.code !== "not_found") throw error
      // Another account's cookie answers the same way, so make sure it's ours first.
      await sameAccount(businessId)
      await write(at, (db, actor) => markGone(db, one.id, actor))
    }
  }

  async function events(at: number, businessId: string) {
    for (;;) {
      const after = await read((db) => lastEventNumber(db, businessId))
      const page = await api.events(after)
      const fresh = page.events.some((event) => event.number > after)
      if (!fresh) return
      // Another tab may have signed in to another account while this was asked.
      await sameAccount(businessId)
      await write(at, (db, actor) => saveEvents(db, businessId, page.events, actor))
      if (!page.more) return
    }
  }

  async function once(at: number) {
    if (at !== started) return
    const businessId = (await read(getCloudSetting)).business_id
    if (!businessId) return set(START)
    // An invoice that turned up, say from a restore, takes the events that waited for it.
    if (await read((db) => hasEventsToApply(db, businessId))) {
      await write(at, (db, actor) => applyEvents(db, businessId, actor))
    }
    if (state.signedOut || Date.now() < retryAt) return
    await sameAccount(businessId)
    let problem: string | null = null
    for (const one of await read((db) => pendingTells(db, businessId))) {
      try {
        await tell(at, businessId, one)
      } catch (error) {
        // One invoice the server refuses mustn't hold up the rest.
        const refused = ["invalid_request", "business_stopped", "invoice_void", "internal"]
        if (!(error instanceof CloudError) || !refused.includes(error.code)) throw error
        problem = error.message
      }
    }
    await events(at, businessId)
    set({ problem, ...(problem === null && { lastOk: Date.now() }) })
  }

  async function attempt(at: number) {
    try {
      await once(at)
    } catch (error) {
      if (error instanceof Stop || at !== started) return
      if (!(error instanceof CloudError)) {
        // Such as books being restored. The next occasion tries again.
        set({ problem: "The books couldn't be updated. The app will try again." })
        return
      }
      if (error.code === "not_signed_in") return set({ signedOut: true, problem: null })
      if (error.retryAfter) {
        retryAt = Date.now() + error.retryAfter * 1000
        schedule(error.retryAfter * 1000)
      }
      set({ problem: error.message })
    }
  }

  /** Runs as soon as the lane is free. Asking again before it starts is the same run. */
  function run(): Promise<void> {
    if (queued?.at !== started) {
      const next = { at: started, done: Promise.resolve() }
      queued = next
      next.done = exclusive(() => {
        if (queued === next) queued = null
        return attempt(next.at)
      })
    }
    return queued!.done
  }

  function schedule(delay = DEBOUNCE_MS) {
    if (!started) return
    clearTimeout(timer)
    timer = setTimeout(() => void run(), delay)
  }

  let generation = 0

  return {
    api,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    run,
    exclusive,
    /** Someone signed in, here or in another tab. */
    signedIn: () => set({ signedOut: false }),
    signedOut: () => set({ signedOut: true, problem: null }),
    /** The books' account changed, so what was said about the last one doesn't hold. */
    reset() {
      retryAt = 0
      set(START)
    },
    /** Watches the books and the browser until the returned function is called. */
    start() {
      started = ++generation
      const soon = () => schedule()
      const back = () => {
        if (document.visibilityState === "visible") schedule(0)
      }
      // The books' own writes here are to other areas, so a run never asks for the next.
      const unsubscribe = store.subscribe(["documents", "payments"], soon)
      window.addEventListener("online", back)
      window.addEventListener("focus", back)
      document.addEventListener("visibilitychange", back)
      const every = setInterval(() => void run(), EVERY_MS)
      void run()
      return () => {
        started = 0
        unsubscribe()
        window.removeEventListener("online", back)
        window.removeEventListener("focus", back)
        document.removeEventListener("visibilitychange", back)
        clearInterval(every)
        clearTimeout(timer)
      }
    },
  }
}

export type CloudSync = ReturnType<typeof createSync>

const syncs = new WeakMap<Store, CloudSync>()

/** The one sync of these books. Tests give their own `api` the first time. */
export function syncFor(store: Store, api: CloudApi = cloudApi) {
  let found = syncs.get(store)
  if (!found) syncs.set(store, (found = createSync(store, api)))
  return found
}
