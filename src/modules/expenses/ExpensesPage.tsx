import { minorToDecimal } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { Link, useNavigate, useSearchParams } from "react-router"
import { SelectField, undoToast } from "../../core/fields"
import { csvCell, download } from "../../core/invoices/csv"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../core/ListPage"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { formatDate, today, useRead } from "../../core/read"
import { useStore } from "../../db/hooks"
import {
  categoriesQuery,
  deleteExpense,
  expensesQuery,
  restoreExpense,
  type Category,
  type ExpenseListItem,
} from "../../db/repos/expenses"

const everyExpense = expensesQuery()
const everyCategory = categoriesQuery({ includeArchived: true })

const nameOf = (row: ExpenseListItem) => row.description ?? row.category_name

const columns: Column<ExpenseListItem>[] = [
  {
    id: "expense",
    header: "Expense",
    cell: (row) => <Link to={href(`expenses/${row.id}`)}>{nameOf(row)}</Link>,
    sortValue: nameOf,
  },
  {
    id: "date",
    header: "Date",
    cell: (row) => formatDate(row.expense_date),
    sortValue: (row) => row.expense_date,
  },
  {
    id: "supplier",
    header: "Supplier",
    cell: (row) => row.supplier_name,
    sortValue: (row) => row.supplier_name,
  },
  {
    id: "client",
    header: "Client",
    cell: (row) => row.client_name,
    sortValue: (row) => row.client_name,
  },
  {
    id: "category",
    header: "Category",
    cell: (row) => row.category_name,
    sortValue: (row) => row.category_name,
  },
  {
    id: "billing",
    header: "Billing",
    cell: (row) => {
      if (row.document_id) {
        return (
          <>
            Billed on{" "}
            <Link to={href(`invoices/${row.document_id}`)}>
              {row.document_number ?? "a draft"}
            </Link>
          </>
        )
      }
      return row.is_billable && "To bill"
    },
  },
  { id: "receipt", header: "Receipt", cell: (row) => row.receipt_path && "Yes" },
  {
    id: "amount",
    header: "Amount",
    numeric: true,
    cell: (row) => <Money amount={row.amount} currency={row.currency} />,
    sortValue: (row) => row.amount,
  },
]

const rowId = (row: ExpenseListItem) => row.id
const rowLabel = (row: ExpenseListItem) => `${nameOf(row)} on ${formatDate(row.expense_date)}`
const searchText = (row: ExpenseListItem) =>
  [
    row.description,
    row.category_name,
    row.supplier_name,
    row.client_name,
    row.project_name,
    row.payment_method,
    row.document_number,
    formatDate(row.expense_date),
    minorToDecimal(row.amount, row.currency),
  ].join(" ")

const statuses: { id: string; label: string; matches: (row: ExpenseListItem) => boolean }[] = [
  { id: "all", label: "All", matches: () => true },
  { id: "unbilled", label: "To bill", matches: (row) => row.is_billable && !row.document_id },
  { id: "billed", label: "Billed", matches: (row) => Boolean(row.document_id) },
  { id: "no-receipt", label: "No receipt", matches: (row) => !row.receipt_path },
]

const months = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })

/** The months and years that have expenses, newest first. */
function periods(rows: readonly ExpenseListItem[]) {
  const dates = rows.map((row) => row.expense_date)
  const unique = (length: number) =>
    [...new Set(dates.map((date) => date.slice(0, length)))].sort().reverse()
  return [
    { value: "", label: "All dates" },
    ...unique(7).map((value) => ({
      value,
      label: months.format(new Date(`${value}-01T00:00:00Z`)),
    })),
    ...unique(4).map((value) => ({ value, label: `All of ${value}` })),
  ]
}

function totals(rows: readonly ExpenseListItem[]) {
  const sums = new Map<string, number>()
  for (const { currency, amount } of rows) sums.set(currency, (sums.get(currency) ?? 0) + amount)
  return [...sums].sort(([a], [b]) => a.localeCompare(b))
}

const HEADER = [
  "Date",
  "Description",
  "Category",
  "Schedule C line",
  "Supplier",
  "Client",
  "Project",
  "Payment method",
  "Currency",
  "Amount",
  "Miles",
  "Rate per mile",
  "Billable",
  "Invoice",
  "Receipt",
]

function expensesCsv(rows: readonly ExpenseListItem[], categories: readonly Category[]) {
  const lines = rows.map((row) => [
    row.expense_date,
    row.description ?? "",
    row.category_name,
    categories.find((category) => category.id === row.category_id)?.schedule_c_line ?? "",
    row.supplier_name ?? "",
    row.client_name ?? "",
    row.project_name ?? "",
    row.payment_method ?? "",
    row.currency,
    minorToDecimal(row.amount, row.currency),
    row.miles ?? "",
    row.mileage_rate ?? "",
    row.is_billable ? "Yes" : "No",
    row.document_id ? (row.document_number ?? "Draft") : "",
    row.receipt_path ?? "",
  ])
  // The leading mark keeps Excel from mangling names that aren't plain ASCII.
  return "\uFEFF" + [HEADER, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n")
}

const newButton = <Button render={<Link to={href("expenses/new")} />}>New expense</Button>

const empty = {
  title: "No expenses yet",
  description: "Record what you spend, with its receipt, and bill it back to clients.",
  action: newButton,
}

export function ExpensesPage() {
  const store = useStore()
  const navigate = useNavigate()
  const rows = useRead(everyExpense)
  const categories = useRead(everyCategory)
  // In the address, like the list's own filter, so Back returns to them.
  const [params, setParams] = useSearchParams()
  if (!rows || !categories) return null

  const periodOptions = periods(rows)
  const used = new Set(rows.map((row) => row.category_id))
  const categoryOptions = [
    { value: "", label: "All categories" },
    ...categories
      .filter((category) => used.has(category.id))
      .map((category) => ({ value: category.id, label: category.name })),
  ]
  const wanted = (name: string, options: { value: string }[]) =>
    options.find((option) => option.value === params.get(name))?.value ?? ""
  const period = wanted("period", periodOptions)
  const category = wanted("category", categoryOptions)
  const choose = (name: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(name, value)
        else next.delete(name)
        return next
      },
      { replace: true },
    )

  const filters: SavedFilter<ExpenseListItem>[] = statuses.map((status) => ({
    ...status,
    matches: (row) =>
      status.matches(row) &&
      row.expense_date.startsWith(period) &&
      (!category || row.category_id === category),
  }))

  const remove = async (row: ExpenseListItem) => {
    try {
      const deleted = await store.write((db, actor) => deleteExpense(db, row.id, actor))
      undoToast(`Deleted ${nameOf(row)}`, () =>
        store.write((db, actor) => restoreExpense(db, deleted, actor)),
      )
    } catch (error) {
      console.error(error)
      toast("Couldn't delete the expense")
    }
  }

  const rowActions = (row: ExpenseListItem): RowAction[] => [
    { id: "open", label: "Open", run: () => void navigate(href(`expenses/${row.id}`)) },
    ...(row.document_id
      ? []
      : [
          {
            id: "delete",
            label: "Delete",
            run: () => void remove(row),
            confirm: "Deletes this expense",
          },
        ]),
  ]

  const exportShown = (shown: readonly ExpenseListItem[]) => {
    download(`expenses-${today()}.csv`, expensesCsv(shown, categories))
    toast(`Exported ${shown.length === 1 ? "1 expense" : `${shown.length} expenses`}`)
  }

  return (
    <div className="nx-expenses">
      <ListPage
        title="Expenses"
        primaryAction={
          <>
            {newButton}
            {rows.length > 0 && (
              <div className="nx-expense-filters">
                <SelectField
                  label="Period"
                  hideLabel
                  value={period}
                  options={periodOptions}
                  onValueChange={(value) => choose("period", value)}
                />
                <SelectField
                  label="Category"
                  hideLabel
                  value={category}
                  options={categoryOptions}
                  onValueChange={(value) => choose("category", value)}
                />
              </div>
            )}
          </>
        }
        shownActions={(shown) => (
          <>
            <p className="nx-expense-total" aria-live="polite">
              {shown.length > 0 && "Total shown: "}
              {totals(shown).map(([currency, amount], index) => (
                <span key={currency}>
                  {index > 0 && " · "}
                  <Money amount={amount} currency={currency} />
                </span>
              ))}
            </p>
            <Button disabled={!shown.length} onClick={() => exportShown(shown)}>
              Export CSV
            </Button>
          </>
        )}
        rows={rows}
        rowId={rowId}
        rowLabel={rowLabel}
        columns={columns}
        rowActions={rowActions}
        filters={filters}
        searchText={searchText}
        defaultSort={{ column: "date", direction: "desc" }}
        empty={empty}
      />
    </div>
  )
}
