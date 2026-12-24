import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { memo, useId, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react"
import { Link, useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import {
  billLines,
  billWork,
  linesTotal,
  type BillInput,
  type Unbilled,
  type UnbilledExpense,
  type UnbilledTime,
} from "../../db/repos/billing"
import { ValidationError } from "../../db/repos/common"
import { formatDuration } from "../../db/repos/time"
import type { Query } from "../../db/store"
import { SelectField } from "../fields"
import { href } from "../modules"
import { Money } from "../Money"
import { money } from "../payments/amounts"
import { unitPrice } from "../paper/content"
import { formatDate, today, useRead } from "../read"

export type Choices = {
  /** Everything else is ticked, so work recorded or freed meanwhile is too. */
  unticked: ReadonlySet<string>
  timeLines: BillInput["time_lines"]
  addTo: string
}

type Toggle = (ids: readonly string[], on: boolean) => void

/** What the invoice would gain. Null while the selection is behind what's in the books. */
const billedQuery = (input: BillInput): Query<{ lines: number; total: number } | null> => ({
  key: `bill:${JSON.stringify(input)}`,
  areas: ["work", "expenses", "documents", "parties", "settings"],
  read: (db) => {
    if (!input.work.time.length && !input.work.expenses.length) return { lines: 0, total: 0 }
    try {
      const lines = billLines(db, input)
      return { lines: lines.length, total: linesTotal(lines, input.currency) }
    } catch (error) {
      // The list is about to be read again, without what was billed or changed.
      if (error instanceof ValidationError) return null
      throw error
    }
  },
})

/** The last amount stays up while the next is worked out. */
function useBilled(input: BillInput) {
  const fresh = useRead(billedQuery(input))
  const [kept, setKept] = useState(fresh)
  if (fresh && fresh !== kept) setKept(fresh)
  return fresh ?? kept
}

const TimeRow = memo(function TimeRow({
  entry,
  currency,
  checked,
  onToggle,
}: {
  entry: UnbilledTime
  currency: string
  checked: boolean
  onToggle: Toggle
}) {
  return (
    <li>
      <label className="nx-bill-row">
        <Checkbox checked={checked} onCheckedChange={(on) => onToggle([entry.id], on === true)}>
          <CheckboxIndicator />
        </Checkbox>
        <span>
          {formatDate(entry.entry_date)}
          {entry.description && ` · ${entry.description}`}
          <span className="nx-muted nx-bill-detail">
            {formatDuration(entry.minutes)}
            {entry.rate !== null && ` at ${unitPrice(entry.rate, currency)} an hour`}
          </span>
        </span>
        {entry.amount === null ? (
          <strong className="nx-bill-unpriced">No rate</strong>
        ) : (
          <Money amount={entry.amount} currency={currency} />
        )}
      </label>
    </li>
  )
})

const ExpenseRow = memo(function ExpenseRow({
  expense,
  currency,
  checked,
  onToggle,
}: {
  expense: UnbilledExpense
  currency: string
  checked: boolean
  onToggle: Toggle
}) {
  const { miles, mileage_rate, category_name, project_name } = expense
  const detail = [
    formatDate(expense.expense_date),
    expense.description && category_name,
    project_name,
    miles && mileage_rate && `${miles} miles at ${unitPrice(mileage_rate, currency)}`,
  ]
  return (
    <li>
      <label className="nx-bill-row">
        <Checkbox checked={checked} onCheckedChange={(on) => onToggle([expense.id], on === true)}>
          <CheckboxIndicator />
        </Checkbox>
        <span>
          {expense.description || category_name}
          <span className="nx-muted nx-bill-detail">{detail.filter(Boolean).join(" · ")}</span>
        </span>
        <Money amount={expense.amount} currency={currency} />
      </label>
    </li>
  )
})

/** A list with one box that ticks or unticks all of it. */
function Group({
  name,
  all,
  detail,
  ids,
  unticked,
  onToggle,
  aside,
  children,
}: {
  name: string
  /** What the box that takes them all is called. */
  all: string
  detail: string
  ids: readonly string[]
  unticked: ReadonlySet<string>
  onToggle: Toggle
  aside?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  const ticked = ids.filter((other) => !unticked.has(other)).length
  return (
    <div className="nx-bill-group" role="group" aria-labelledby={id}>
      <label className="nx-bill-row nx-bill-all">
        <Checkbox
          aria-label={all}
          checked={ticked === ids.length ? true : ticked ? "indeterminate" : false}
          onCheckedChange={(on) => onToggle(ids, on === true)}
        >
          <CheckboxIndicator />
        </Checkbox>
        <span>
          <strong id={id}>{name}</strong>
          <span className="nx-muted nx-bill-detail">
            {ticked} of {ids.length} ticked{detail}
          </span>
        </span>
      </label>
      {aside}
      <ul>{children}</ul>
    </div>
  )
}

function byProject(time: readonly UnbilledTime[]) {
  const projects = new Map<string, UnbilledTime[]>()
  for (const entry of time) {
    const entries = projects.get(entry.project_id)
    if (entries) entries.push(entry)
    else projects.set(entry.project_id, [entry])
  }
  return [...projects].sort(([, a], [, b]) => a[0].project_name.localeCompare(b[0].project_name))
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function Selection({
  partyId,
  unbilled,
  choices,
  onChoices,
}: {
  partyId: string
  unbilled: Unbilled
  choices: Choices
  onChoices: Dispatch<SetStateAction<Choices>>
}) {
  const store = useStore()
  const navigate = useNavigate()
  const { currency, time, expenses, drafts } = unbilled
  const { unticked, timeLines } = choices
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState("")
  const lock = useRef(false)

  // Stable, so ticking one row of hundreds redraws only it.
  const [toggle] = useState(() => (ids: readonly string[], on: boolean) => {
    onChoices((now) => {
      const next = new Set(now.unticked)
      for (const id of ids) {
        if (on) next.delete(id)
        else next.add(id)
      }
      return { ...now, unticked: next }
    })
  })

  const chosenTime = time.filter((entry) => !unticked.has(entry.id))
  const chosenExpenses = expenses.filter((expense) => !unticked.has(expense.id))
  // A draft deleted or issued meanwhile falls back to a new one.
  const addTo = drafts.some((draft) => draft.id === choices.addTo) ? choices.addTo : ""
  const input: BillInput = {
    party_id: partyId,
    currency,
    work: {
      time: chosenTime.map((entry) => entry.id),
      expenses: chosenExpenses.map((expense) => expense.id),
    },
    time_lines: timeLines,
    ...(addTo && { add_to: addTo }),
  }
  const billed = useBilled(input)
  const nothing = !chosenTime.length && !chosenExpenses.length
  const unpriced = chosenTime.filter((entry) => entry.rate === null).length

  const create = async () => {
    if (lock.current) return
    lock.current = true
    setSaving(true)
    setFailed("")
    try {
      const id = await store.write((db, actor) => billWork(db, input, today(), actor))
      void navigate(href(`invoices/${id}/edit`))
    } catch (error) {
      console.error(error)
      lock.current = false
      setSaving(false)
      setFailed(
        error instanceof ValidationError
          ? "Some of this changed while you were choosing. Check what's ticked and try again."
          : "Couldn't make the draft.",
      )
    }
  }

  return (
    <>
      {time.length > 0 && (
        <section className="nx-section" aria-labelledby="bill-time">
          <h2 id="bill-time">Time</h2>
          {byProject(time).map(([projectId, entries]) => {
            const minutes = entries
              .filter((entry) => !unticked.has(entry.id))
              .reduce((sum, entry) => sum + entry.minutes, 0)
            const name = entries[0].project_name
            return (
              <Group
                key={projectId}
                name={name}
                all={`All time for ${name}`}
                detail={` · ${formatDuration(minutes)}`}
                ids={entries.map((entry) => entry.id)}
                unticked={unticked}
                onToggle={toggle}
                aside={
                  entries.some((entry) => entry.rate === null) && (
                    <p className="nx-bill-note">
                      <Link to={href(`time/projects/${projectId}`)}>Set a rate for {name}</Link>
                    </p>
                  )
                }
              >
                {entries.map((entry) => (
                  <TimeRow
                    key={entry.id}
                    entry={entry}
                    currency={currency}
                    checked={!unticked.has(entry.id)}
                    onToggle={toggle}
                  />
                ))}
              </Group>
            )
          })}
        </section>
      )}

      {expenses.length > 0 && (
        <section className="nx-section" aria-labelledby="bill-expenses">
          <h2 id="bill-expenses">Expenses</h2>
          <Group
            name="Expenses to bill"
            all="All expenses"
            detail=""
            ids={expenses.map((expense) => expense.id)}
            unticked={unticked}
            onToggle={toggle}
          >
            {expenses.map((expense) => (
              <ExpenseRow
                key={expense.id}
                expense={expense}
                currency={currency}
                checked={!unticked.has(expense.id)}
                onToggle={toggle}
              />
            ))}
          </Group>
        </section>
      )}

      <section className="nx-section" aria-labelledby="bill-invoice">
        <h2 id="bill-invoice">Invoice</h2>
        {time.length > 0 && (
          <Field className="nx-choices">
            <FieldLabel>Time lines</FieldLabel>
            <RadioGroup
              value={timeLines}
              onValueChange={(value) =>
                value &&
                onChoices((now) => ({ ...now, timeLines: value as BillInput["time_lines"] }))
              }
            >
              <label className="nx-choice">
                <Radio value="project">
                  <RadioIndicator />
                </Radio>
                One line per project and rate
              </label>
              <label className="nx-choice">
                <Radio value="entry">
                  <RadioIndicator />
                </Radio>
                One line per entry
              </label>
            </RadioGroup>
          </Field>
        )}
        {drafts.length > 0 && (
          <SelectField
            label="Add to"
            value={addTo}
            onValueChange={(value) => onChoices((now) => ({ ...now, addTo: value }))}
            options={[
              { value: "", label: "A new draft" },
              ...drafts.map((draft) => ({
                value: draft.id,
                label: `Draft of ${formatDate(draft.issue_date)}, total ${money(draft.total, currency)}`,
              })),
            ]}
          />
        )}
        {unpriced > 0 && (
          <p>
            {unpriced === 1
              ? "1 ticked entry has no rate. Its line gets an empty price, and the invoice can't be issued until it's filled in."
              : `${unpriced} ticked entries have no rate. Their lines get an empty price, and the invoice can't be issued until it's filled in.`}
          </p>
        )}
      </section>

      <div className="nx-bill-bar">
        <p aria-live="polite">
          {nothing ? (
            "Nothing is ticked."
          ) : billed && billed.lines > 0 ? (
            <>
              {count(billed.lines, "line")} · <Money amount={billed.total} currency={currency} />{" "}
              before tax
            </>
          ) : null}
        </p>
        {failed && (
          <p className="nx-bill-failed" role="alert">
            {failed}
          </p>
        )}
        <Button data-variant="solid" disabled={nothing || saving} onClick={() => void create()}>
          {addTo ? "Add to draft" : "Create draft"}
        </Button>
      </div>
    </>
  )
}
