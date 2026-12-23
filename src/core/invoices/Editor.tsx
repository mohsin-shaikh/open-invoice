import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useStore } from "../../db/hooks"
import { addDays, ValidationError } from "../../db/repos/common"
import {
  checkIssue,
  creditable,
  documentQuery,
  getDocument,
  issueDocument,
  quoteAmounts,
  type DocumentDraft,
} from "../../db/repos/documents"
import { getItem } from "../../db/repos/items"
import { applyCredit } from "../../db/repos/payments"
import { issueReceipt, issueReturn } from "../../db/repos/sales"
import { formatNumber, getSetting, listSequences, modulesQuery } from "../../db/repos/settings"
import type { Query } from "../../db/store"
import { DateField, TextField, useLeaveGuard } from "../fields"
import { FieldRow } from "../FormPage"
import { Money } from "../Money"
import { href } from "../modules"
import { today, useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { BilledFacts } from "./billed"
import { clientDefaults, follow } from "./defaults"
import { DOCUMENT_FIELDS } from "./draft"
import { DraftForm, type FollowClient } from "./DraftForm"
import { findField } from "./findField"
import { IssueDialog, type IssueChoices, type Review } from "./IssueDialog"
import { kindOf } from "./kinds"
import { createSaver, type SaveState } from "./saver"
import { ordered, useDraft } from "./useDraft"

/** The most this draft can come to: what its source has left for it. */
const leftFor = (
  type: "credit_note" | "invoice",
  source: string,
  id: string,
): Query<number> => ({
  key: `left:${type}:${source}:${id}`,
  areas: ["documents"],
  read: (db) => {
    if (type === "credit_note") return creditable(db, source, id)
    const { net, invoiced, drafted } = quoteAmounts(db, source, id)
    return Math.max(0, net - invoiced - drafted)
  },
})

/** What a document takes from the one it was made from, and can't change. */
function SourceFacts({
  type,
  sourceId,
  id,
}: {
  type: "credit_note" | "invoice"
  sourceId: string
  id: string
}) {
  const source = useRead(documentQuery(sourceId))
  const left = useRead(leftFor(type, sourceId, id))
  const modules = useRead(modulesQuery)
  if (!source || !modules) return null
  const isCredit = type === "credit_note"
  // Sales receipts and quotes have pages only while their module is on.
  const module = source.type === "quote" ? "quotes" : source.type === "sales_receipt" ? "stock" : null
  const linked = !module || modules.includes(module)
  return (
    <dl className="nx-issue-facts">
      <div>
        <dt>{source.type === "sales_receipt" ? "Customer" : "Client"}</dt>
        <dd>{source.party_name ?? "No customer"}</dd>
      </div>
      <div>
        <dt>Currency</dt>
        <dd>{source.currency}</dd>
      </div>
      <div>
        <dt>{isCredit ? "Credit for" : "From quote"}</dt>
        <dd>
          {linked ? (
            <Link to={href(`${kindOf(source.type).path}/${source.id}`)}>{source.number}</Link>
          ) : (
            source.number
          )}
        </dd>
      </div>
      {left !== undefined && (
        <div>
          <dt>{isCredit ? "Left to credit" : "Left to invoice, before tax"}</dt>
          <dd>
            <Money amount={left} currency={source.currency} />
          </dd>
        </div>
      )}
    </dl>
  )
}

const DAY = 86_400_000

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

/** An invoice's due date follows its client's terms, unless it was set by hand. */
const followDue: FollowClient = (db, draft, { from, to }, touched) => {
  const on = draft.issue_date || today()
  const due = (client: string | null) => clientDefaults(db, draft.type, client, on).due_date
  return { due_date: follow(touched, "due_date", draft.due_date, due(from), due(to)) }
}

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

  const { type, source_document_id: sourceId } = initial
  const kind = kindOf(type)
  const isCredit = type === "credit_note"
  const isQuote = type === "quote"
  const isReceipt = type === "sales_receipt"
  const isOrder = type === "purchase_order"
  // Made from a credit note's invoice or an invoice's quote, whose client and currency it keeps.
  const source = sourceId && !isQuote ? sourceId : null
  const [saver] = useState(() => {
    const start = { ...initial, lines: ordered(initial.lines) }
    return createSaver({ store, id: initial.id!, initial: start, created })
  })
  const form = useDraft(initial, saver.change)
  const { draft, latest, edit, set, touched, ask, partlyTyped } = form
  const state = useSyncExternalStore(saver.subscribe, saver.get)
  // The last whole issue date: retyping one passes through none.
  const lastIssued = useRef(initial.issue_date)
  const [review, setReview] = useState<Review | null>(null)
  const issuing = useRef(false)
  // A credit note's page is reached from what it credits, which can be a sales receipt.
  const credited = useRead(documentQuery((isCredit && sourceId) || ""))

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

  const chooseIssueDate = async (issue_date: string) => {
    const before = lastIssued.current || today()
    edit((draft) => ({ ...draft, issue_date }))
    if (!issue_date || isCredit) return
    lastIssued.current = issue_date
    if (isQuote) {
      // Valid for as many days as before.
      const { expires_on } = latest()
      if (touched.has("expires_on") || !expires_on) return
      const moved = (Date.parse(issue_date) - Date.parse(before)) / DAY
      set({ expires_on: addDays(expires_on, moved) })
      return
    }
    if (type !== "invoice" || touched.has("due_date")) return
    const party = latest().party_id ?? null
    const [was, next] = await ask((db) => [
      clientDefaults(db, type, party, before).due_date,
      clientDefaults(db, type, party, issue_date).due_date,
    ])
    if (latest().due_date === was) set({ due_date: next })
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
        const from = isCredit && sourceId ? getDocument(db, sourceId) : null
        const source = from && { type: from.type, number: from.number!, balance: from.balance }
        const tracked =
          isCredit &&
          document.lines.some((line) => {
            if (line.kind === "shipping" || !line.item_id || !Number(line.quantity)) return false
            const item = getItem(db, line.item_id)
            return item?.type === "product" && item.tracks_stock
          })
        const stockOn = getSetting(db, "modules").includes("stock")
        const problems = checkIssue(db, saver.id)
        return { document, problems, number, source, tracked, stockOn }
      }),
    )
  }

  const issue = async ({ apply, restock, method, reference }: IssueChoices) => {
    // One go at a time: a second click mustn't take the payment again.
    if (issuing.current) return
    issuing.current = true
    if (!(await saver.flush())) {
      issuing.current = false
      return
    }
    saver.stop()
    try {
      // One write, so nothing is left issued when the money that goes with it fails.
      const { number, said } = await store.write((db, actor) => {
        const { total, issue_date } = getDocument(db, saver.id)!
        if (isReceipt) {
          const number = issueReceipt(db, saver.id, { method, reference }, actor)
          return { number, said: total > 0 ? "Took payment for" : "Issued" }
        }
        if (isCredit && sourceId && getDocument(db, sourceId)?.type === "sales_receipt") {
          const refund = { method, reference, paid_on: issue_date! }
          return { number: issueReturn(db, saver.id, { restock, refund }, actor), said: "Issued" }
        }
        const number = issueDocument(db, saver.id, actor, { restock })
        if (apply && sourceId) {
          const issued = getDocument(db, saver.id)!
          const amount = Math.min(issued.total, getDocument(db, sourceId)!.balance)
          if (amount > 0) {
            const source = { kind: "credit_note" as const, id: saver.id }
            applyCredit(db, source, [{ document_id: sourceId, amount }], actor)
          }
        }
        return { number, said: isOrder ? "Ordered" : "Issued" }
      })
      toast(`${said} ${number}`)
      void navigate(href(`${kind.path}/${saver.id}`))
    } catch (error) {
      saver.resume()
      issuing.current = false
      console.error(error)
      toast(
        error instanceof ValidationError
          ? "It can't be issued yet"
          : `Couldn't issue the ${kind.noun}`,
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

  // Billed work settles the client and currency. A save refused over either frees the choice,
  // so it can be put back.
  const billed = draft.lines.some((line) => line.billed)
  const mismatch =
    state.kind === "held" &&
    state.problems.some(({ path }) => path === "party_id" || path === "currency")
  const [unlocked, setUnlocked] = useState(false)
  if (billed && mismatch && !unlocked) setUnlocked(true)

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

  const issueDate = (
    <DateField
      label="Issue date"
      id={DOCUMENT_FIELDS.issue_date.id}
      value={draft.issue_date ?? ""}
      onValueChange={(value) => void chooseIssueDate(value)}
      onIncompleteChange={(partly) => partlyTyped("issue_date", partly)}
    />
  )

  const secondDate = (key: "due_date" | "expires_on", label: string) => (
    <DateField
      label={label}
      id={DOCUMENT_FIELDS[key].id}
      value={draft[key] ?? ""}
      onValueChange={(value) => {
        touched.add(key)
        set({ [key]: value })
      }}
      onIncompleteChange={(partly) => partlyTyped(key, partly)}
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
                      ? `${kindOf(credited?.type ?? "invoice").path}/${sourceId}`
                      : kind.path,
                )}
              />
            }
          >
            {saver.created || saver.dirty ? "Done" : "Cancel"}
          </Button>
          <Button id="nx-issue-button" data-variant="solid" onClick={() => void openIssue()}>
            {isReceipt ? "Take payment…" : isOrder ? "Order…" : "Issue…"}
          </Button>
        </div>
      </div>

      <DraftForm
        form={form}
        label={kind.name}
        problems={state.kind === "held" ? state.problems : undefined}
        followClient={type === "invoice" ? followDue : undefined}
        fixed={
          source ? (
            <SourceFacts
              type={isCredit ? "credit_note" : "invoice"}
              sourceId={source}
              id={saver.id}
            />
          ) : isCredit ? (
            // Restored after its invoice was deleted, it has nothing to show here.
            <></>
          ) : billed && !unlocked && draft.party_id ? (
            <BilledFacts partyId={draft.party_id} currency={draft.currency!} />
          ) : undefined
        }
        dates={
          isCredit || isReceipt ? (
            issueDate
          ) : (
            <FieldRow>
              {issueDate}
              {isQuote
                ? secondDate("expires_on", "Valid until")
                : secondDate("due_date", isOrder ? "Deliver by" : "Due date")}
            </FieldRow>
          )
        }
        reference={
          type === "invoice" || isOrder ? (
            <TextField
              // The paper calls it that on a purchase order.
              label={isOrder ? "Reference" : "PO number"}
              autoComplete="off"
              value={draft.po_number ?? ""}
              onValueChange={(po_number) => set({ po_number })}
            />
          ) : undefined
        }
        onSubmit={() => void saver.flush()}
      />
      <IssueDialog
        review={review}
        onClose={() => setReview(null)}
        onIssue={(choices) => void issue(choices)}
      />
      {guard.dialog}
    </div>
  )
}
