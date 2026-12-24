import { minorToDecimal } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import {
  CurrencySelect,
  DateField,
  DecimalInput,
  decimalProblem,
  fieldId,
  PartyPicker,
  problemAt,
  SearchPicker,
  SelectField,
  TextField,
  useLeaveGuard,
} from "../../core/fields"
import { FieldRow, FormSection, type FormError } from "../../core/FormPage"
import { findField } from "../../core/invoices/findField"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { amountProblem, readAmount } from "../../core/payments/amounts"
import { today, useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { useHeadingFocus } from "../../core/useHeadingFocus"
import { useStore } from "../../db/hooks"
import { ReceiptError } from "../../db/receipts"
import { ValidationError } from "../../db/repos/common"
import {
  categoriesQuery,
  expenseQuery,
  mileageAmount,
  saveExpense,
  type Category,
  type ExpenseListItem,
} from "../../db/repos/expenses"
import { partiesQuery } from "../../db/repos/parties"
import { projectsQuery, type ProjectListItem } from "../../db/repos/projects"
import {
  getSetting,
  modulesQuery,
  organizationQuery,
  setSetting,
  settingQuery,
} from "../../db/repos/settings"
import { ReceiptField } from "./ReceiptField"

const allCategories = categoriesQuery({ includeArchived: true })
const allProjects = projectsQuery({ includeArchived: true })
const suppliers = partiesQuery({ role: "supplier", includeArchived: true })
const methodsQuery = settingQuery("payment_methods")
const rateQuery = settingQuery("mileage_rate")

/** Every path a problem can name, in the order of the form's fields. */
const FIELDS = {
  kind: "The kind",
  expense_date: "The date",
  amount: "The amount",
  miles: "Miles",
  mileage_rate: "The rate per mile",
  currency: "The currency",
  category_id: "The category",
  supplier_id: "The supplier",
  description: "The description",
  payment_method: "The payment method",
  client_id: "The client",
  project_id: "The project",
  is_billable: "Billable",
} as const

type Path = keyof typeof FIELDS
type Problem = { path: string; message: string }

type Values = {
  kind: "amount" | "mileage"
  date: string
  amount: string
  miles: string
  /** Null until typed: the saved setting stands. */
  rate: string | null
  keepRate: boolean
  /** Null until picked: mileage starts at line 9. */
  category: string | null
  supplier: string | null
  client: string | null
  project: string | null
  description: string
  method: string
  /** Null is the business's currency. */
  currency: string | null
  billable: boolean
  receipt: string | null
}

function valuesOf(expense: ExpenseListItem): Values {
  const mileage = expense.miles !== null
  return {
    kind: mileage ? "mileage" : "amount",
    date: expense.expense_date,
    amount: mileage ? "" : minorToDecimal(expense.amount, expense.currency),
    miles: expense.miles ?? "",
    rate: expense.mileage_rate,
    keepRate: false,
    category: expense.category_id,
    supplier: expense.supplier_id,
    client: expense.client_id,
    project: expense.project_id,
    description: expense.description ?? "",
    method: expense.payment_method ?? "",
    currency: expense.currency,
    billable: expense.is_billable,
    receipt: expense.receipt_path,
  }
}

const newValues = (date: string, client: string | null, project: string | null): Values => ({
  kind: "amount",
  date,
  amount: "",
  miles: "",
  rate: null,
  keepRate: true,
  category: null,
  supplier: null,
  client,
  project,
  description: "",
  method: "",
  currency: null,
  billable: Boolean(client || project),
  receipt: null,
})

const categoryLine = (category: Category | undefined) =>
  category &&
  (category.schedule_c_line ? `Schedule C line ${category.schedule_c_line}` : "No Schedule C line")

function result(miles: string, rate: string, currency: string) {
  if (!miles || !rate || decimalProblem(miles) || decimalProblem(rate)) return null
  try {
    return mileageAmount(miles, rate, currency)
  } catch {
    return null
  }
}

function Locked({ expense }: { expense: ExpenseListItem }) {
  return (
    <p className="nx-expense-locked">
      This expense is on{" "}
      <Link to={href(`invoices/${expense.document_id}`)}>
        {expense.document_number ? `invoice ${expense.document_number}` : "a draft invoice"}
      </Link>
      , so its date, amount, miles, rate, currency, client, project and billable setting can't
      change. Take it off the invoice to change them.
    </p>
  )
}

/** Everything the form chooses from, or null until all of it has been read. */
function useChoices() {
  const categories = useRead(allCategories)
  const projects = useRead(allProjects)
  const parties = useRead(suppliers)
  const methods = useRead(methodsQuery)
  const setting = useRead(rateQuery)
  const modules = useRead(modulesQuery)
  const organization = useRead(organizationQuery)
  if (
    !categories ||
    !projects ||
    !parties ||
    !methods ||
    setting === undefined ||
    !modules ||
    !organization
  ) {
    return null
  }
  return { categories, projects, parties, methods, setting, modules, organization }
}

type FormProps = {
  choices: NonNullable<ReturnType<typeof useChoices>>
  initial: Values
  expense?: ExpenseListItem
  /** Where Cancel and Save lead. */
  back: string
  onAnother?: (date: string) => void
}

function ExpenseForm({ choices, initial, expense, back, onAnother }: FormProps) {
  const { categories, projects, parties, methods, setting, modules, organization } = choices
  const store = useStore()
  const navigate = useNavigate()
  const heading = useHeadingFocus()
  const [start] = useState(initial)
  const [values, setValues] = useState(initial)
  const [picked, setPicked] = useState<File | null>(null)
  const [partly, setPartly] = useState(false)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<Problem[]>([])
  const [receiptProblem, setReceiptProblem] = useState<ReceiptError | null>(null)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  // What this form already wrote, so trying again doesn't write a second copy.
  const written = useRef<{ file: File; path: string } | null>(null)

  const dirty = JSON.stringify(values) !== JSON.stringify(start) || picked !== null || partly
  const guard = useLeaveGuard(dirty, "this expense")

  const set = (changes: Partial<Values>) => setValues((current) => ({ ...current, ...changes }))
  const locked = Boolean(expense?.document_id)
  const mileage = values.kind === "mileage"
  const timeOn = modules.includes("time")
  const project = projects.find((found) => found.id === values.project)
  const client = project ? project.party_id : values.client
  const currency = values.currency ?? organization.default_currency
  const rate = values.rate ?? setting
  const active = categories.filter((found) => !found.archived_at)
  const categoryId =
    values.category ??
    (mileage ? active.find((found) => found.schedule_c_line === "9")?.id : undefined) ??
    ""
  const category = categories.find((found) => found.id === categoryId)
  const total = mileage ? result(values.miles, rate, currency) : null

  const problems: Problem[] = []
  const add = (path: Path, message: string) => problems.push({ path, message })
  if (partly || !values.date) add("expense_date", "Enter the date.")
  if (!mileage) {
    const wrong = amountProblem(values.amount, currency)
    if (wrong) add("amount", wrong)
  } else {
    const wrongMiles = values.miles ? decimalProblem(values.miles) : "Enter the miles."
    const wrongRate = rate ? decimalProblem(rate) : "Enter the rate per mile."
    if (wrongMiles) add("miles", wrongMiles)
    if (wrongRate) add("mileage_rate", wrongRate)
    if (!wrongMiles && !wrongRate && !total) add("miles", "These miles come to no usable amount.")
  }
  if (!categoryId) add("category_id", "Choose a category.")
  if (values.billable && !client) add("client_id", "Choose the client to bill.")

  const shown = tried ? [...problems, ...refused] : []
  const errors: FormError[] = shown.map(({ path, message }) => ({
    message,
    fieldId: fieldId(path),
  }))
  const error = (path: Path) => problemAt(errors, path)
  const general = shown.filter(({ path }) => !(path in FIELDS))

  const focusFirst = (found: readonly Problem[]) => {
    for (const path of Object.keys(FIELDS)) {
      if (!found.some((problem) => problem.path === path)) continue
      const field = findField(fieldId(path))
      if (field) return field.focus()
    }
  }

  const save = async (another: boolean) => {
    if (busy.current) return
    flushSync(() => {
      setTried(true)
      setRefused([])
      setReceiptProblem(null)
    })
    if (problems.length) return focusFirst(problems)
    busy.current = true
    setSaving(true)
    try {
      let receipt = values.receipt
      if (picked) {
        if (written.current?.file !== picked) {
          const supplier = parties.find((party) => party.id === values.supplier)
          const name = supplier?.name ?? (values.description.trim() || category!.name)
          const path = await store.receipts.save(picked, { date: values.date, name })
          written.current = { file: picked, path }
        }
        receipt = written.current.path
      }
      await store.write((db, actor) => {
        saveExpense(
          db,
          {
            id: expense?.id,
            expense_date: values.date,
            amount: mileage ? 0 : readAmount(values.amount, currency),
            currency,
            miles: mileage ? values.miles : null,
            mileage_rate: mileage ? rate : null,
            category_id: categoryId,
            supplier_id: values.supplier,
            client_id: client,
            project_id: values.project,
            description: values.description,
            payment_method: values.method,
            receipt_path: receipt,
            is_billable: values.billable,
          },
          actor,
        )
        if (mileage && !locked && values.keepRate && !getSetting(db, "mileage_rate")) {
          setSetting(db, "mileage_rate", rate, actor)
        }
      })
      guard.allow()
      toast("Saved the expense")
      if (another) onAnother?.(values.date)
      else void navigate(href(back))
    } catch (failure) {
      busy.current = false
      setSaving(false)
      if (failure instanceof ReceiptError) {
        setReceiptProblem(failure)
        return
      }
      let found: Problem[]
      if (failure instanceof ValidationError) {
        found = failure.problems.map(({ field, message }) => ({
          path: field,
          message: `${FIELDS[field as Path] ?? field} ${message}.`,
        }))
      } else {
        console.error(failure)
        found = [{ path: "", message: "Couldn't save. Try again." }]
      }
      flushSync(() => setRefused(found))
      focusFirst(found)
    }
  }

  const projectOptions = projects.filter(
    (found) =>
      found.id === values.project || (!found.archived_at && (!client || found.party_id === client)),
  )
  const pickProject = (id: string | null) => {
    const next: ProjectListItem | undefined = projects.find((found) => found.id === id)
    set({ project: next?.id ?? null, client: next ? next.party_id : client })
  }

  const form = (
    <form
      className="nx-page nx-form"
      aria-label={expense ? "Edit expense" : "New expense"}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save(false)
      }}
    >
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          {expense ? "Edit expense" : "New expense"}
        </h1>
      </div>
      {locked && <Locked expense={expense!} />}

      <FormSection title="Expense">
        <Field className="nx-choices">
          <FieldLabel>Enter as</FieldLabel>
          <RadioGroup
            id={fieldId("kind")}
            disabled={locked}
            value={values.kind}
            onValueChange={(kind) => kind && set({ kind: kind as Values["kind"] })}
          >
            {(
              [
                ["amount", "An amount"],
                ["mileage", "Mileage"],
              ] as const
            ).map(([value, label]) => (
              <label className="nx-choice" key={value}>
                <Radio value={value}>
                  <RadioIndicator />
                </Radio>
                {label}
              </label>
            ))}
          </RadioGroup>
        </Field>
        <FieldRow>
          <DateField
            label="Date"
            id={fieldId("expense_date")}
            error={error("expense_date")}
            disabled={locked}
            value={values.date}
            onValueChange={(date) => set({ date })}
            onIncompleteChange={setPartly}
          />
          <CurrencySelect
            id={fieldId("currency")}
            error={error("currency")}
            disabled={locked}
            value={currency}
            onValueChange={(code) => set({ currency: code })}
          />
        </FieldRow>
        {mileage ? (
          <>
            <FieldRow>
              <DecimalInput
                label="Miles"
                id={fieldId("miles")}
                error={error("miles")}
                disabled={locked}
                value={values.miles}
                onValueChange={(miles) => set({ miles })}
              />
              <DecimalInput
                label={`Rate per mile (${currency})`}
                id={fieldId("mileage_rate")}
                error={error("mileage_rate")}
                description={
                  setting || locked
                    ? undefined
                    : "No rate is saved yet. Enter one: the app doesn't know the IRS's."
                }
                disabled={locked}
                value={rate}
                onValueChange={(typed) => set({ rate: typed })}
              />
            </FieldRow>
            {!setting && !locked && (
              <Field className="nx-check">
                <Checkbox
                  checked={values.keepRate}
                  onCheckedChange={(checked) => set({ keepRate: checked === true })}
                >
                  <CheckboxIndicator />
                </Checkbox>
                <FieldLabel>Keep this rate for next time</FieldLabel>
              </Field>
            )}
            <p className="nx-mileage-total" aria-live="polite">
              {total !== null && (
                <>
                  Amount: <Money amount={total} currency={currency} />
                </>
              )}
            </p>
          </>
        ) : (
          <DecimalInput
            label={`Amount (${currency})`}
            id={fieldId("amount")}
            error={error("amount")}
            disabled={locked}
            value={values.amount}
            onValueChange={(amount) => set({ amount })}
          />
        )}
        <SelectField
          label="Category"
          id={fieldId("category_id")}
          error={error("category_id")}
          description={categoryLine(category)}
          value={categoryId}
          options={[
            { value: "", label: "Choose a category" },
            ...categories
              .filter((found) => !found.archived_at || found.id === categoryId)
              .map((found) => ({ value: found.id, label: found.name })),
          ]}
          onValueChange={(id) => set({ category: id })}
        />
        <PartyPicker
          role="supplier"
          id={fieldId("supplier_id")}
          error={error("supplier_id")}
          value={values.supplier}
          onValueChange={(supplier) => set({ supplier })}
        />
        <TextField
          label="Description"
          id={fieldId("description")}
          error={error("description")}
          autoComplete="off"
          value={values.description}
          onValueChange={(description) => set({ description })}
        />
        <SelectField
          label="Payment method"
          id={fieldId("payment_method")}
          error={error("payment_method")}
          value={values.method}
          options={[
            { value: "", label: "Not given" },
            ...[...new Set([...methods, values.method].filter(Boolean))].map((name) => ({
              value: name,
              label: name,
            })),
          ]}
          onValueChange={(method) => set({ method })}
        />
      </FormSection>

      <FormSection title="Client">
        <PartyPicker
          id={fieldId("client_id")}
          error={error("client_id")}
          disabled={locked}
          value={client}
          onValueChange={(id) =>
            set({ client: id, project: project && project.party_id !== id ? null : values.project })
          }
        />
        {timeOn && (
          <SearchPicker
            label="Project"
            id={fieldId("project_id")}
            error={error("project_id")}
            disabled={locked}
            value={values.project ?? "-"}
            options={[
              { value: "-", label: "No project" },
              ...projectOptions.map((found) => ({
                value: found.id,
                label: found.name,
                detail: found.party_name,
              })),
            ]}
            onValueChange={pickProject}
          />
        )}
        <Field className="nx-check">
          <Checkbox
            id={fieldId("is_billable")}
            disabled={locked}
            checked={values.billable}
            onCheckedChange={(checked) => set({ billable: checked === true })}
          >
            <CheckboxIndicator />
          </Checkbox>
          <FieldLabel>Billable to the client</FieldLabel>
        </Field>
      </FormSection>

      <ReceiptField
        path={values.receipt}
        saved={start.receipt}
        onPathChange={(receipt) => set({ receipt })}
        picked={picked}
        onPick={setPicked}
        problem={receiptProblem}
        onProblem={setReceiptProblem}
      />

      {general.length > 0 && (
        <div className="nx-problem-text" role="alert">
          {general.map((found) => (
            <p key={found.message}>{found.message}</p>
          ))}
        </div>
      )}
      <div className="nx-savebar">
        <Button disabled={saving} onClick={() => void navigate(href(back))}>
          Cancel
        </Button>
        {onAnother && (
          <Button disabled={saving} onClick={() => void save(true)}>
            Save and add another
          </Button>
        )}
        <Button type="submit" data-variant="solid" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  )

  return (
    <>
      {form}
      {guard.dialog}
    </>
  )
}

export function NewExpensePage() {
  const [params] = useSearchParams()
  const choices = useChoices()
  const [round, setRound] = useState({ count: 0, date: today() })
  if (!choices) return null
  const client = params.get("client")
  const project = choices.modules.includes("time") ? params.get("project") : null
  const back = project ? `time/projects/${project}` : client ? `clients/${client}` : "expenses"
  return (
    <ExpenseForm
      key={`${round.count} ${client} ${project}`}
      choices={choices}
      initial={newValues(round.date, client, project)}
      back={back}
      onAnother={(date) => setRound(({ count }) => ({ count: count + 1, date }))}
    />
  )
}

function EditExpense({ id }: { id: string }) {
  const expense = useRead(expenseQuery(id))
  const choices = useChoices()
  if (expense === undefined || !choices) return null
  if (!expense) {
    return <RecordNotFound title="Expense not found" list="Expenses" path="expenses" />
  }
  return (
    <ExpenseForm
      choices={choices}
      initial={valuesOf(expense)}
      expense={expense}
      back="expenses"
    />
  )
}

export function EditExpensePage() {
  const { id = "" } = useParams()
  return <EditExpense key={id} id={id} />
}
