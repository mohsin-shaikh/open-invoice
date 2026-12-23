import { useRef, useState } from "react"
import type { Database } from "sql.js"
import { useStore } from "../../db/hooks"
import type { DocumentDraft, DraftLine } from "../../db/repos/documents"
import type { Touched } from "./defaults"
import { typingProblems, type DateKey, type DraftProblem } from "./draft"

export const isShipping = (line: DraftLine) => line.kind === "shipping"

/** Shipping lines are kept after the others, as the form and the paper show them. */
export const ordered = (lines: readonly DraftLine[]) => [
  ...lines.filter((line) => !isShipping(line)),
  ...lines.filter(isShipping),
]

/** A draft being edited. `onChange` is told of every edit, with what's typed but can't be saved. */
export function useDraft(
  initial: DocumentDraft,
  onChange?: (draft: DocumentDraft, problems: DraftProblem[]) => void,
) {
  const store = useStore()
  const [start] = useState(() => ({ ...initial, lines: ordered(initial.lines) }))
  const [draft, setDraft] = useState(start)
  const current = useRef(start)
  const incomplete = useRef(new Set<DateKey>())
  const [touched] = useState<Touched>(() => new Set())
  const [typing, setTyping] = useState<DraftProblem[]>([])

  const edit = (change: (draft: DocumentDraft) => DocumentDraft) => {
    const next = change(current.current)
    current.current = next
    const problems = typingProblems(next, incomplete.current)
    setDraft(next)
    setTyping(problems)
    onChange?.(next, problems)
  }

  return {
    draft,
    /** The draft now, for what runs after a wait. */
    latest: () => current.current,
    edit,
    set: (changes: Partial<DocumentDraft>) => edit((draft) => ({ ...draft, ...changes })),
    /** The fields set by hand, which a new client or date leaves alone. */
    touched,
    typing,
    partlyTyped(key: DateKey, partly: boolean) {
      if (partly) incomplete.current.add(key)
      else incomplete.current.delete(key)
      edit((draft) => ({ ...draft }))
    },
    ask: <T>(read: (db: Database) => T) => store.query({ key: "editor", areas: [], read }),
  }
}

export type DraftController = ReturnType<typeof useDraft>
