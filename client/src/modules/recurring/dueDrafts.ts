import { useSyncExternalStore } from "react"
import { today } from "../../core/read"
import { useStore } from "../../db/hooks"
import { dueSchedules, type DueDrafts } from "../../db/repos/schedules"
import type { Query, Store } from "../../db/store"

export type Due = { day: string; ids: string[] }

/** The schedules `createDueDrafts` would run today. */
export const dueQuery: Query<Due> = {
  key: "due-schedules",
  areas: ["schedules", "parties", "settings"],
  daily: true,
  read: (db) => {
    const day = today()
    return { day, ids: dueSchedules(db, day) }
  },
}

type Status = { failed: DueDrafts["failed"]; attempt: number }

/** What the last run couldn't create. It isn't stored, so opening the file tries again. */
function createState() {
  let status: Status = { failed: [], attempt: 0 }
  let tried: { day: string; ids: Set<string> } | null = null
  const listeners = new Set<() => void>()
  const set = (next: Status) => {
    status = next
    for (const listener of listeners) listener()
  }

  return {
    get: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** False when all that's due has already failed today. */
    worthRunning: ({ day, ids }: Due) =>
      !(tried?.day === day && ids.every((id) => tried!.ids.has(id))),
    ran(day: string, ids: string[], failed: DueDrafts["failed"]) {
      tried = { day, ids: new Set(ids) }
      set({ ...status, failed })
    },
    /** Lets the next change try the failed ones again, as saving one should. */
    forget() {
      tried = null
    },
    retry() {
      tried = null
      set({ ...status, attempt: status.attempt + 1 })
    },
    clear() {
      tried = null
      if (status.failed.length) set({ ...status, failed: [] })
    },
  }
}

const states = new WeakMap<Store, ReturnType<typeof createState>>()

export function dueState(store: Store) {
  let state = states.get(store)
  if (!state) states.set(store, (state = createState()))
  return state
}

export function useDueState() {
  const state = dueState(useStore())
  const status = useSyncExternalStore(state.subscribe, state.get)
  return { ...status, state }
}

const readable = (message: string) =>
  message.replace(/lines\[(\d+)\]\./g, (_, index) => `line ${Number(index) + 1} `)

/** Why this schedule's draft couldn't be created, while it's still waiting for one. */
export function failureOf(
  failed: DueDrafts["failed"],
  schedule: { id: string; state: string; next_date: string | null },
) {
  if (schedule.state !== "active" || schedule.next_date! > today()) return
  const found = failed.find((failure) => failure.schedule_id === schedule.id)
  return found && readable(found.message)
}
