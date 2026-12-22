import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { flushSync } from "react-dom"
import { Link, useNavigate, useSearchParams } from "react-router"
import type { Database } from "sql.js"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import {
  checkIssue,
  creditable,
  documentQuery,
  getDocument,
  issueDocument,
  type DocumentDraft,
  type DraftLine,
} from "../../db/repos/documents"
import { itemsQuery, type ItemWithPrices } from "../../db/repos/items"
import { applyCredit } from "../../db/repos/payments"
import { formatNumber, listSequences } from "../../db/repos/settings"
import { taxGroupsQuery } from "../../db/repos/taxes"
import type { Query } from "../../db/store"
import {
  CurrencySelect,
  DateField,
  PartyPicker,
  TextAreaField,
  TextField,
  undoToast,
  useLeaveGuard,
} from "../fields"
import { FieldRow, FormSection } from "../FormPage"
import { Money } from "../Money"
import { href } from "../modules"
import { PaperSheet } from "../paper"
import { today, useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { clientDefaults, repriced, withDefaults, withItem, type Touched } from "./defaults"
import { DiscountFields } from "./DiscountFields"
import {
  DOCUMENT_FIELDS,
  lineField,
  lineName,
  typingProblems,
  type DateKey,
  type DraftProblem,
} from "./draft"
import { findField } from "./findField"
import { IssueDialog, type Review } from "./IssueDialog"
import { kindOf } from "./kinds"
import { LineFields } from "./LineFields"
import { usePaper, usePreview } from "./paperHooks"
import { createSaver, type SaveState } from "./saver"

const allTaxes = taxGroupsQuery({ includeArchived: true })
const allItems = itemsQuery({ includeArchived: true })

const isShipping = (line: DraftLine) => line.kind === "shipping"

/** Shipping lines are kept after the others, as the form and the paper show them. */
const ordered = (lines: readonly DraftLine[]) => [
  ...lines.filter((line) => !isShipping(line)),
  ...lines.filter(isShipping),
]

function Preview({ draft }: { draft: DocumentDraft }) {
  const preview = usePreview(draft)
  return (
    <section className="nx-preview" aria-label="Preview">
      {preview && <PreviewPaper document={preview} />}
    </section>
  )
}

function PreviewPaper({ document }: { document: Parameters<typeof usePaper>[0] }) {
  const { ready: _, ...paper } = usePaper(document)
  return <PaperSheet {...paper} />
}

const leftToCredit = (invoice: string, note: string): Query<number | null> => ({
  key: `creditable:${invoice}:${note}`,
  areas: ["documents"],
  read: (db) => (invoice ? creditable(db, invoice, note) : null),
})

/** What a credit note takes from its invoice and can't change. */
function CreditFacts({ invoiceId, noteId }: { invoiceId: string; noteId: string }) {
  const invoice = useRead(documentQuery(invoiceId))
  const left = useRead(leftToCredit(invoiceId, noteId))
  if (!invoice) return null
  return (
    <dl className="nx-issue-facts">
      <div>
        <dt>Client</dt>
        <dd>{invoice.party_name}</dd>
      </div>
      <div>
        <dt>Currency</dt>
        <dd>{invoice.currency}</dd>
      </div>
      <div>
        <dt>Credit for</dt>
        <dd>
          <Link to={href(`invoices/${invoice.id}`)}>{invoice.number}</Link>
        </dd>
      </div>
      {left != null && (
        <div>
          <dt>Left to credit</dt>
          <dd>
            <Money amount={left} currency={invoice.currency} />
          </dd>
        </div>
      )}
    </dl>
  )
}

function SaveLine({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  const store = useStore()
  const file = useSyncExternalStore(store.saveStatus.subscribe, store.saveStatus.get)
  let text = ""
  let problem = true
  if (state.kind === "held") {
    text = `Not saved: ${state.problems[0].message}.`
  } else if (state.kind === "failed") {
    text = "Couldn't save this draft."
  } else if (file === "failed" && state.kind !== "clean") {
    text = "Couldn't save to the file."
  } else {
    problem = false
    if (state.kind === "pending" || (state.kind === "saved" && file === "saving")) text = "Saving…"
    else if (state.kind === "saved") text = "Saved"
    else text = "Not saved yet"
  }
  return (
    <div className="nx-save-line">
      <span role="status" data-problem={problem || undefined}>
        {text}
      </span>
      {state.kind === "failed" && <Button onClick={onRetry}>Retry</Button>}
    </div>
  )
}

const gone = (noun: string) => ({
  issued: `This ${noun} has been issued, so it can't be edited any more.`,
  void: `This ${noun} has been voided, so it can't be edited any more.`,
  deleted: "This draft has been deleted.",
})

export function Editor({
  initial,
  created,
  isNew,
}: {
  initial: DocumentDraft
  created: boolean
  isNew: boolean
}) {
  const store = useStore()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const heading = useHeadingFocus()
  const taxes = useRead(allTaxes)
  const items = useRead(allItems)

  const { type, source_document_id: sourceId } = initial
  const kind = kindOf(type)
  const isCredit = type === "credit_note"
  const [start] = useState(() => ({ ...initial, lines: ordered(initial.lines) }))
  const [saver] = useState(() => createSaver({ store, id: initial.id!, initial: start, created }))
  const state = useSyncExternalStore(saver.subscribe, saver.get)
  const [draft, setDraft] = useState(start)
  const current = useRef(start)
  const incomplete = useRef(new Set<DateKey>())
  const touched = useRef<Touched>(new Set())
  // The last whole issue date: retyping one passes through none.
  const lastIssued = useRef(start.issue_date)
  const [typing, setTyping] = useState<DraftProblem[]>([])
  const [announcement, setAnnouncement] = useState("")
  const [review, setReview] = useState<Review | null>(null)

  const edit = (change: (draft: DocumentDraft) => DocumentDraft) => {
    const next = change(current.current)
    current.current = next
    const problems = typingProblems(next, incomplete.current)
    setDraft(next)
    setTyping(problems)
    saver.change(next, problems)
  }
  const set = (changes: Partial<DocumentDraft>) => edit((draft) => ({ ...draft, ...changes }))
  const setLine = (id: string, change: (line: DraftLine) => DraftLine) =>
    edit((draft) => ({
      ...draft,
      lines: draft.lines.map((line) => (line.id === id ? change(line) : line)),
    }))

  const problems = state.kind === "held" ? state.problems : typing
  const problem = (id: string) => problems.find((found) => found.fieldId === id)?.message

  useEffect(() => {
    saver.resume()
    saver.onCreated(() => {
      if (isNew) setParams({ draft: saver.id }, { replace: true })
    })
    const unwatch = saver.watch()
    const hide = () => {
      if (document.visibilityState !== "hidden") return
      void saver.flush().then(() => store.flush())
    }
    const unload = (event: BeforeUnloadEvent) => {
      if (!saver.dirty) return
      event.preventDefault()
      void saver.flush()
    }
    document.addEventListener("visibilitychange", hide)
    window.addEventListener("beforeunload", unload)
    return () => {
      unwatch()
      document.removeEventListener("visibilitychange", hide)
      window.removeEventListener("beforeunload", unload)
      saver.onCreated(null)
      void saver.flush().catch(() => {})
      saver.stop()
    }
  }, [saver, store, isNew, setParams])

  const unsaveable = saver.dirty && (state.kind === "held" || state.kind === "failed")
  const guard = useLeaveGuard(unsaveable, `this ${kind.noun}`)

  const ask = <T,>(read: (db: Database) => T) =>
    store.query({ key: "editor", areas: [], read })

  const issuedOn = () => current.current.issue_date || today()

  const chooseClient = async (party_id: string | null) => {
    const before = current.current.party_id ?? null
    edit((draft) => ({ ...draft, party_id }))
    const next = await ask((db) =>
      withDefaults(
        db,
        current.current,
        clientDefaults(db, before, issuedOn()),
        clientDefaults(db, party_id, issuedOn()),
        touched.current,
      ),
    )
    edit(() => next)
  }

  const chooseIssueDate = async (issue_date: string) => {
    const before = lastIssued.current || today()
    edit((draft) => ({ ...draft, issue_date }))
    if (!issue_date || isCredit) return
    lastIssued.current = issue_date
    if (touched.current.has("due_date")) return
    const party = current.current.party_id ?? null
    const [was, next] = await ask((db) => [
      clientDefaults(db, party, before).due_date,
      clientDefaults(db, party, issue_date).due_date,
    ])
    if (current.current.due_date === was) set({ due_date: next })
  }

  const chooseCurrency = async (currency: string) => {
    touched.current.add("currency")
    const next = await ask((db) => repriced(db, current.current, currency, touched.current))
    edit(() => next)
  }

  const chooseItem = async (id: string, item: ItemWithPrices | null) => {
    const party = current.current.party_id ?? null
    const suggested = await ask((db) => clientDefaults(db, party, issuedOn()).tax)
    setLine(id, (line) =>
      withItem(
        line,
        item,
        items?.find((other) => other.id === line.item_id),
        current.current.currency!,
        suggested,
        touched.current,
      ),
    )
  }

  const lines = draft.lines
  const itemLines = lines.filter((line) => !isShipping(line))

  const addLine = async (kind: "item" | "shipping") => {
    const party = current.current.party_id ?? null
    const suggested = await ask((db) => clientDefaults(db, party, issuedOn()).tax)
    const previous = current.current.lines.filter((line) => !isShipping(line)).at(-1)
    const line: DraftLine = {
      id: crypto.randomUUID(),
      kind,
      name: kind === "shipping" ? "Shipping" : "",
      quantity: "1",
      unit_price: null,
      tax_group_id: previous ? (previous.tax_group_id ?? null) : suggested,
    }
    flushSync(() => edit((draft) => ({ ...draft, lines: ordered([...draft.lines, line]) })))
    findField(lineField(line.id, kind === "shipping" ? "price" : "item"))?.focus()
  }

  const removeLine = (line: DraftLine) => {
    const name = lineName(lines, line)
    const index = lines.indexOf(line)
    flushSync(() =>
      edit((draft) => ({ ...draft, lines: draft.lines.filter((other) => other.id !== line.id) })),
    )
    setAnnouncement(`${name} removed`)
    const next = current.current.lines[Math.min(index, current.current.lines.length - 1)]
    findField(next ? lineField(next.id, "remove") : "f-add-line")?.focus()
    undoToast(`Removed ${name.toLowerCase()}`, () => {
      flushSync(() =>
        edit((draft) => {
          const restored = [...draft.lines]
          restored.splice(index, 0, line)
          return { ...draft, lines: ordered(restored) }
        }),
      )
      setAnnouncement(`${name} restored`)
      findField(lineField(line.id, "remove"))?.focus()
    })
  }

  const moveLine = (line: DraftLine, by: -1 | 1) => {
    const from = current.current.lines.indexOf(line)
    const to = from + by
    if (to < 0 || to >= itemLines.length) return
    flushSync(() =>
      edit((draft) => {
        const moved = [...draft.lines]
        moved.splice(to, 0, ...moved.splice(from, 1))
        return { ...draft, lines: moved }
      }),
    )
    setAnnouncement(`Line moved to position ${to + 1} of ${itemLines.length}`)
    // The same button, unless the line can't go further that way.
    const stuck = to === 0 || to === itemLines.length - 1
    const direction = (by === -1) !== stuck ? "up" : "down"
    findField(lineField(line.id, direction))?.focus()
  }

  const openIssue = async () => {
    if (!(await saver.ensure())) {
      const found = saver.get()
      if (found.kind === "held") findField(found.problems[0].fieldId)?.focus()
      toast("Fix what couldn't be saved first")
      return
    }
    setReview(
      await ask((db) => {
        const document = getDocument(db, saver.id)!
        const sequence = listSequences(db).find((s) => s.document_type === type)!
        const { prefix, next_value, min_digits } = sequence
        const number = formatNumber(prefix, next_value, min_digits)
        const invoice = isCredit && sourceId ? getDocument(db, sourceId) : null
        const source = invoice && { number: invoice.number!, balance: invoice.balance }
        return { document, problems: checkIssue(db, saver.id), number, source }
      }),
    )
  }

  const issue = async (apply: boolean) => {
    if (!(await saver.flush())) return
    saver.stop()
    try {
      // One write, so a note is never left issued when applying it fails.
      const number = await store.write((db, actor) => {
        const issued = issueDocument(db, saver.id, actor)
        if (apply && sourceId) {
          const { total } = getDocument(db, saver.id)!
          const amount = Math.min(total, getDocument(db, sourceId)!.balance)
          if (amount > 0) {
            const source = { kind: "credit_note" as const, id: saver.id }
            applyCredit(db, source, [{ document_id: sourceId, amount }], actor)
          }
        }
        return issued
      })
      toast(`Issued ${number}`)
      void navigate(href(`${kind.path}/${saver.id}`))
    } catch (error) {
      saver.resume()
      console.error(error)
      toast(
        error instanceof ValidationError ? "It can't be issued yet" : `Couldn't issue the ${kind.noun}`,
      )
      if (error instanceof ValidationError) void openIssue()
    }
  }

  const issueNow = useRef(params.has("issue"))
  useEffect(() => {
    if (!issueNow.current) return
    issueNow.current = false
    setParams({}, { replace: true })
    void openIssue()
  })

  if (state.kind === "gone") {
    return (
      <div className="nx-page">
        <div className="nx-empty">
          <h1>{state.reason === "deleted" ? "Draft deleted" : "No longer a draft"}</h1>
          <p role="alert">{gone(kind.noun)[state.reason]}</p>
          <Button
            render={
              <Link
                to={href(state.reason === "deleted" ? kind.path : `${kind.path}/${saver.id}`)}
              />
            }
          >
            {state.reason === "deleted" ? `Go to ${kind.list}` : `View ${kind.noun}`}
          </Button>
        </div>
      </div>
    )
  }

  const taxOptions = (chosen: string | null | undefined) => [
    { value: "", label: "No tax" },
    ...(taxes ?? [])
      .filter((tax) => !tax.archived_at || tax.id === chosen)
      .map((tax) => ({ value: tax.id, label: tax.name })),
  ]

  const line = (entry: DraftLine) => (
    <LineFields
      key={entry.id}
      lines={lines}
      line={entry}
      taxes={taxOptions(entry.tax_group_id)}
      problems={problems}
      onChange={(changes) => {
        if ("unit_price" in changes) touched.current.add(`price:${entry.id}`)
        setLine(entry.id, (line) => ({ ...line, ...changes }))
      }}
      onTax={(tax_group_id) => {
        touched.current.add(`tax:${entry.id}`)
        setLine(entry.id, (line) => ({ ...line, tax_group_id }))
      }}
      onItem={(item) => void chooseItem(entry.id, item)}
      onRemove={() => removeLine(entry)}
      onMove={isShipping(entry) ? undefined : (by) => moveLine(entry, by)}
    />
  )

  const partlyTyped = (key: DateKey, partly: boolean) => {
    if (partly) incomplete.current.add(key)
    else incomplete.current.delete(key)
    edit((draft) => ({ ...draft }))
  }

  const issueDate = (
    <DateField
      label="Issue date"
      id={DOCUMENT_FIELDS.issue_date.id}
      value={draft.issue_date ?? ""}
      onValueChange={(value) => void chooseIssueDate(value)}
      onIncompleteChange={(partly) => partlyTyped("issue_date", partly)}
    />
  )

  return (
    <div
      className="nx-page nx-editor-page"
      onBlur={() => void saver.flush()}
    >
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          {isNew ? `New ${kind.noun}` : "Edit draft"}
        </h1>
        <div className="nx-head-actions">
          <SaveLine state={state} onRetry={() => void saver.flush()} />
          <Button
            render={
              <Link
                to={href(
                  saver.created
                    ? `${kind.path}/${saver.id}`
                    : // A new credit note was started from its invoice.
                      sourceId && isCredit
                      ? `invoices/${sourceId}`
                      : kind.path,
                )}
              />
            }
          >
            {saver.created || saver.dirty ? "Done" : "Cancel"}
          </Button>
          <Button id="nx-issue-button" data-variant="solid" onClick={() => void openIssue()}>
            Issue…
          </Button>
        </div>
      </div>

      <div className="nx-editor">
        <form
          className="nx-editor-form"
          aria-label={kind.name}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void saver.flush()
          }}
        >
          <FormSection title="Details">
            {isCredit ? (
              <>
                {sourceId && <CreditFacts invoiceId={sourceId} noteId={saver.id} />}
                {issueDate}
              </>
            ) : (
              <>
                <PartyPicker
                  id={DOCUMENT_FIELDS.party_id.id}
                  value={draft.party_id ?? null}
                  onValueChange={(id) => void chooseClient(id)}
                />
                <FieldRow>
                  {issueDate}
                  <DateField
                    label="Due date"
                    id={DOCUMENT_FIELDS.due_date.id}
                    value={draft.due_date ?? ""}
                    onValueChange={(due_date) => {
                      touched.current.add("due_date")
                      set({ due_date })
                    }}
                    onIncompleteChange={(partly) => partlyTyped("due_date", partly)}
                  />
                </FieldRow>
                <FieldRow>
                  <TextField
                    label="PO number"
                    autoComplete="off"
                    value={draft.po_number ?? ""}
                    onValueChange={(po_number) => set({ po_number })}
                  />
                  <CurrencySelect
                    value={draft.currency!}
                    onValueChange={(currency) => void chooseCurrency(currency)}
                  />
                </FieldRow>
              </>
            )}
          </FormSection>

          <FormSection title="Lines">
            {itemLines.map(line)}
            {lines.filter(isShipping).map(line)}
            <div className="nx-line-add">
              <Button id="f-add-line" onClick={() => void addLine("item")}>
                Add line
              </Button>
              {!lines.some(isShipping) && (
                <Button onClick={() => void addLine("shipping")}>Add shipping</Button>
              )}
            </div>
            <span className="nx-sr" aria-live="polite">
              {announcement}
            </span>
          </FormSection>

          <FormSection title="Totals">
            <DiscountFields
              label="Discount"
              id="f-discount"
              error={problem("f-discount")}
              value={draft.discount ?? null}
              onChange={(discount) => set({ discount })}
            />
            <Field className="nx-check">
              <Checkbox
                id={DOCUMENT_FIELDS.is_exempt.id}
                checked={draft.is_exempt ?? false}
                onCheckedChange={(checked) => {
                  touched.current.add("is_exempt")
                  set({ is_exempt: checked === true })
                }}
              >
                <CheckboxIndicator />
              </Checkbox>
              <FieldLabel>Tax exempt</FieldLabel>
            </Field>
          </FormSection>

          <FormSection title="Notes and terms">
            <TextAreaField
              label="Notes"
              value={draft.notes ?? ""}
              onValueChange={(notes) => set({ notes })}
            />
            <TextAreaField
              label="Terms"
              value={draft.terms ?? ""}
              onValueChange={(terms) => set({ terms })}
            />
          </FormSection>
        </form>
        <Preview draft={draft} />
      </div>
      <IssueDialog
        review={review}
        onClose={() => setReview(null)}
        onIssue={(apply) => void issue(apply)}
      />
      {guard.dialog}
    </div>
  )
}
