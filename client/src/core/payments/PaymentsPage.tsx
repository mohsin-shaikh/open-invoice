import { Button } from "@ui-sdk/react/button"
import { Link } from "react-router"
import { paymentsQuery, type PaymentListItem } from "../../db/repos/payments"
import { ListPage, type Column, type SavedFilter } from "../ListPage"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"
import { money } from "./amounts"

const allPayments = paymentsQuery()

const kind = (row: PaymentListItem) =>
  row.reversed ? "Reversed" : row.kind === "refund" ? "Refund" : "Payment"

// A sales receipt's money can have no customer.
const from = (row: PaymentListItem) => row.party_name ?? "No customer"

const columns: Column<PaymentListItem>[] = [
  {
    id: "date",
    header: "Date",
    cell: (row) => (
      <Link
        to={href(`payments/${row.id}`)}
        aria-label={`${formatDate(row.paid_on)}, ${row.kind} of ${money(row.amount, row.currency)} from ${from(row)}`}
      >
        {formatDate(row.paid_on)}
      </Link>
    ),
    sortValue: (row) => row.paid_on,
  },
  {
    id: "client",
    header: "Client",
    cell: from,
    sortValue: from,
  },
  {
    id: "method",
    header: "Method",
    cell: (row) => [row.method, row.reference].filter(Boolean).join(" · "),
    sortValue: (row) => row.method,
  },
  {
    id: "type",
    header: "Type",
    cell: (row) => <StatusBadge label={kind(row)} />,
    sortValue: kind,
  },
  {
    id: "amount",
    header: "Amount",
    numeric: true,
    cell: (row) => <Money amount={row.amount} currency={row.currency} />,
    sortValue: (row) => row.amount,
  },
  {
    id: "credit",
    header: "Credit left",
    numeric: true,
    cell: (row) =>
      row.remaining > 0 && (
        <>
          {/* Phones have no column headers, and two amounts would look alike. */}
          <span className="nx-phone" aria-hidden="true">
            Credit:{" "}
          </span>
          <Money amount={row.remaining} currency={row.currency} />
        </>
      ),
    sortValue: (row) => row.remaining,
  },
]

const filters: SavedFilter<PaymentListItem>[] = [
  { id: "all", label: "All" },
  { id: "received", label: "Received", matches: (row) => row.kind === "payment" && !row.reversed },
  { id: "refunds", label: "Refunds", matches: (row) => row.kind === "refund" },
  { id: "credit", label: "With credit", matches: (row) => row.remaining > 0 },
]

const rowId = (row: PaymentListItem) => row.id
const rowLabel = (row: PaymentListItem) => `${row.kind} of ${formatDate(row.paid_on)}`
const searchText = (row: PaymentListItem) =>
  `${from(row)} ${row.method ?? ""} ${row.reference ?? ""} ${formatDate(row.paid_on)} ${money(row.amount, row.currency)} ${kind(row)}`

const recordButton = <Button render={<Link to={href("payments/new")} />}>Record payment</Button>

const empty = {
  title: "No payments yet",
  description: "Money your clients pay you is listed here.",
  action: recordButton,
}

export function PaymentsPage() {
  const rows = useRead(allPayments)
  if (!rows) return null
  return (
    <ListPage
      title="Payments"
      primaryAction={recordButton}
      rows={rows}
      rowId={rowId}
      rowLabel={rowLabel}
      columns={columns}
      filters={filters}
      searchText={searchText}
      empty={empty}
    />
  )
}
