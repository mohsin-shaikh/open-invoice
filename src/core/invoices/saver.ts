import { ValidationError, type Problem } from "../../db/repos/common"
import { getDocument, saveDraft, type DocumentDraft } from "../../db/repos/documents"
import type { Store } from "../../db/store"
import { namedProblem, type DraftProblem } from "./draft"

export const SAVE_DELAY = 600

export type Gone = "issued" | "void" | "deleted"

export type SaveState =
  | { kind: "clean" | "pending" | "saved" | "failed" }
  | { kind: "held"; problems: DraftProblem[] }
  | { kind: "gone"; reason: Gone }

class GoneError extends Error {
  readonly reason: Gone
  constructor(reason: Gone) {
    super(`The draft is ${reason}`)
    this.reason = reason
  }
}

type Options = { store: Store; id: string; initial: DocumentDraft; created: boolean }

/**
 * Saves one draft. The id is chosen up front and a write commits as soon as it's asked for, so
 * saves land in the order they were made and a new invoice is only ever created once.
 */
export function createSaver({ store, id, initial, created: exists }: Options) {
  let created = exists
  let latest = initial
  let saved = JSON.stringify(initial)
  let dirty = false
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: SaveState = { kind: exists ? "saved" : "clean" }
  let onCreated: (() => void) | null = null
  const listeners = new Set<() => void>()

  function set(next: SaveState) {
    if (state.kind === "gone") return
    state = next
    for (const listener of listeners) listener()
  }

  const goneFrom = (status: string | undefined): Gone | null =>
    status === "draft" ? null : status === "void" ? "void" : status ? "issued" : "deleted"

  function save(): Promise<boolean> {
    clearTimeout(timer)
    const draft = latest
    const first = !created
    dirty = false
    return store
      .write((db, actor) => {
        if (created) {
          const reason = goneFrom(getDocument(db, id)?.status)
          if (reason) throw new GoneError(reason)
        }
        saveDraft(db, { ...draft, id }, actor)
        created = true
        saved = JSON.stringify(draft)
      })
      .then(
        () => {
          if (!dirty) set({ kind: "saved" })
          if (first) onCreated?.()
          return true
        },
        (error: unknown) => {
          dirty = true
          if (error instanceof GoneError) set({ kind: "gone", reason: error.reason })
          else if (error instanceof ValidationError) {
            const problems = error.problems.map((problem: Problem) =>
              namedProblem(draft.lines, problem, draft.type),
            )
            set({ kind: "held", problems })
          } else {
            console.error(error)
            set({ kind: "failed" })
          }
          return false
        },
      )
  }

  function flush(): Promise<boolean> {
    clearTimeout(timer)
    if (stopped || state.kind === "gone") return Promise.resolve(false)
    if (!dirty) return Promise.resolve(true)
    // Only typing problems are known without trying.
    if (state.kind === "held" && state.problems.some((p) => p.path.startsWith("typed:"))) {
      return Promise.resolve(false)
    }
    return save()
  }

  return {
    id,
    get created() {
      return created
    },
    get dirty() {
      return dirty
    },
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    onCreated(listener: (() => void) | null) {
      onCreated = listener
    },
    change(draft: DocumentDraft, problems: DraftProblem[]) {
      if (stopped || state.kind === "gone") return
      clearTimeout(timer)
      latest = draft
      dirty = JSON.stringify(draft) !== saved
      if (problems.length) {
        dirty = true
        const typed = problems.map((p) => ({ ...p, path: `typed:${p.path}` }))
        set({ kind: "held", problems: typed })
      } else if (!dirty) {
        set({ kind: created ? "saved" : "clean" })
      } else {
        set({ kind: "pending" })
        timer = setTimeout(() => void save(), SAVE_DELAY)
      }
    },
    flush,
    /** Saves even an untouched new invoice, as issuing needs one. */
    ensure: () => (!created && !dirty && !stopped ? save() : flush()),
    /** Says when the draft stops being one by someone else's doing. */
    watch: () =>
      store.subscribe(["documents"], () => {
        if (!created || stopped) return
        void store
          .query({ key: `status:${id}`, areas: [], read: (db) => getDocument(db, id)?.status })
          .then((status) => {
            const reason = goneFrom(status)
            if (reason && !stopped) set({ kind: "gone", reason })
          })
      }),
    stop() {
      stopped = true
      clearTimeout(timer)
    },
    resume() {
      stopped = false
    },
  }
}

export type Saver = ReturnType<typeof createSaver>
