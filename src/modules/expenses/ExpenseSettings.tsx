import { Button } from "@ui-sdk/react/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import {
  decimalProblem,
  fieldId,
  normalizeDecimal,
  problemAt,
  showProblems,
  TextField,
  undoToast,
  useLeaveGuard,
} from "../../core/fields"
import type { FormError } from "../../core/FormPage"
import { findField } from "../../core/invoices/findField"
import { useRead } from "../../core/read"
import { useSettingsForm } from "../../core/settings/useSettingsForm"
import { useStore } from "../../db/hooks"
import {
  archiveCategory,
  categoriesQuery,
  saveCategory,
  type Category,
} from "../../db/repos/expenses"
import { organizationQuery, setSetting, settingQuery } from "../../db/repos/settings"

const rateQuery = settingQuery("mileage_rate")
const everyCategory = categoriesQuery({ includeArchived: true })

function RateForm({ stored, currency }: { stored: string; currency: string }) {
  const store = useStore()
  const form = useSettingsForm(() => ({ rate: stored }), {
    what: "the mileage rate",
    saved: "Mileage rate saved",
    labels: { mileage_rate: "Rate per mile" },
    save: async ({ rate }) => {
      const value = normalizeDecimal(rate)
      await store.write((db, actor) => setSetting(db, "mileage_rate", value, actor))
      return { rate: value }
    },
  })
  const id = fieldId("mileage_rate")
  const problem = problemAt(form.errors, "mileage_rate")

  return (
    <form
      className="nx-expense-rate"
      aria-label="Mileage rate"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (decimalProblem(normalizeDecimal(form.values.rate))) findField(id)?.focus()
        void form.submit()
      }}
    >
      <TextField
        label={`Mileage rate, per mile (${currency})`}
        id={id}
        error={problem}
        description="Look it up, such as the IRS's for the year. The app doesn't fill it in."
        inputMode="decimal"
        autoComplete="off"
        value={form.values.rate}
        onValueChange={(rate) => form.set("rate", rate)}
      />
      <Button type="submit" disabled={form.saving}>
        Save mileage rate
      </Button>
      {form.guard}
    </form>
  )
}

function CategoryDialog({ category, onClose }: { category?: Category; onClose: () => void }) {
  const store = useStore()
  const initial = { name: category?.name ?? "", line: category?.schedule_c_line ?? "" }
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  const busy = useRef(false)
  const guard = useLeaveGuard(JSON.stringify(values) !== JSON.stringify(initial), "this category")

  const save = async () => {
    if (busy.current) return
    busy.current = true
    try {
      await store.write((db, actor) =>
        saveCategory(
          db,
          { id: category?.id, name: values.name, schedule_c_line: values.line },
          actor,
        ),
      )
      toast(`Saved ${values.name.trim()}`)
      onClose()
    } catch (error) {
      busy.current = false
      setErrors(showProblems(error, { name: "Name" }))
      findField(fieldId("category-name"))?.focus()
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>{category ? `Edit category ${category.name}` : "New category"}</DialogTitle>
          <form
            className="nx-dialog-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <TextField
              label="Name"
              id={fieldId("category-name")}
              error={problemAt(errors, "name")}
              autoComplete="off"
              value={values.name}
              onValueChange={(name) => setValues({ ...values, name })}
            />
            <TextField
              label="Schedule C line"
              description="Such as 18. Leave empty for none."
              autoComplete="off"
              value={values.line}
              onValueChange={(line) => setValues({ ...values, line })}
            />
            <p className="nx-problem" role="alert">
              {errors.filter((error) => !error.fieldId).map((error) => error.message)}
            </p>
            <div className="nx-dialog-actions">
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" data-variant="solid">
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {guard.dialog}
    </>
  )
}

function Categories({ categories }: { categories: readonly Category[] }) {
  const store = useStore()
  const [editing, setEditing] = useState<Category | "new" | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [open, setOpen] = useState(false)
  const add = useRef<HTMLButtonElement>(null)
  const shown = categories.filter((category) => showArchived || !category.archived_at)
  const archived = categories.some((category) => category.archived_at)

  const set = (id: string, on: boolean) =>
    store.write((db, actor) => archiveCategory(db, id, on, actor))

  const change = (category: Category, on: boolean) => {
    set(category.id, on).then(
      () => {
        // The button that was pressed is gone or renamed.
        add.current?.focus()
        if (!on) return void toast(`Restored ${category.name}`)
        undoToast(`Archived ${category.name}`, () => set(category.id, false))
      },
      (error: unknown) => {
        console.error(error)
        toast(`Couldn't change ${category.name}`)
      },
    )
  }

  return (
    <section className="nx-categories" aria-label="Expense categories">
      <div className="nx-head">
        <h3>Categories</h3>
        <Button
          ref={add}
          onClick={() => {
            setOpen(true)
            setEditing("new")
          }}
        >
          Add category
        </Button>
      </div>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger>
          {open ? "Hide categories" : `Show ${shown.length} categories`}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <ul>
            {shown.map((category) => (
              <li key={category.id}>
                <div>
                  <p>
                    {category.name}
                    {category.archived_at && <span className="nx-muted"> (archived)</span>}
                  </p>
                  <p className="nx-muted">
                    {category.schedule_c_line
                      ? `Schedule C line ${category.schedule_c_line}`
                      : "No Schedule C line"}
                  </p>
                </div>
                <div className="nx-head-actions">
                  <Button
                    aria-label={`Edit category ${category.name}`}
                    onClick={() => setEditing(category)}
                  >
                    Edit
                  </Button>
                  <Button
                    aria-label={`${category.archived_at ? "Restore" : "Archive"} category ${category.name}`}
                    data-agent-confirm={
                      category.archived_at
                        ? undefined
                        : `Removes the category ${category.name} from new expenses`
                    }
                    onClick={() => change(category, !category.archived_at)}
                  >
                    {category.archived_at ? "Restore" : "Archive"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {(archived || showArchived) && (
            <label data-slot="label" className="nx-choice">
              <Switch checked={showArchived} onCheckedChange={setShowArchived}>
                <SwitchThumb />
              </Switch>
              Show archived categories
            </label>
          )}
        </CollapsiblePanel>
      </Collapsible>
      {editing !== null && (
        <CategoryDialog
          category={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

export function ExpenseSettings() {
  const rate = useRead(rateQuery)
  const organization = useRead(organizationQuery)
  const categories = useRead(everyCategory)
  if (rate === undefined || !organization || !categories) return null
  return (
    <div className="nx-expense-settings">
      <RateForm stored={rate} currency={organization.default_currency} />
      <Categories categories={categories} />
    </div>
  )
}
