import { formatMoney } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { useId, useState } from "react"
import { Link } from "react-router"
import { unbilledTotalsQuery, type UnbilledTotal } from "../../db/repos/billing"
import { documentsQuery, type DocumentListItem } from "../../db/repos/documents"
import { homeQuery, type AgingKey, type HomeCurrency } from "../../db/repos/home"
import { partiesQuery } from "../../db/repos/parties"
import { modulesQuery } from "../../db/repos/settings"
import { stockQuery } from "../../db/repos/stock"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { Money } from "../Money"
import { formatDate, today, useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { invoicedTotals, upcoming } from "./figures"
import { MonthlyChart } from "./MonthlyChart"

const invoicesQuery = documentsQuery({ type: "invoice" })
const clientsQuery = partiesQuery({ role: "client" })
const trackedQuery = stockQuery()

const AGING: Record<AgingKey, string> = {
  current: "Not due yet",
  days_1_30: "1–30 days late",
  days_31_60: "31–60 days late",
  days_61_90: "61–90 days late",
  over_90: "Over 90 days late",
  undated: "No due date",
}

const invoiceCount = (count: number) => `${count} ${count === 1 ? "invoice" : "invoices"}`

function Tile({
  label,
  amount,
  currency,
  detail,
  to,
}: {
  label: string
  amount: number
  currency: string
  detail: string
  to?: string
}) {
  const id = useId()
  return (
    <div className="nx-tile" role="group" aria-labelledby={id}>
      <h2 id={id}>{to ? <Link to={to}>{label}</Link> : label}</h2>
      <p className="nx-figure">
        <Money amount={amount} currency={currency} />
      </p>
      <p className="nx-muted">{detail}</p>
    </div>
  )
}

type Ranked = {
  key: string
  name: string
  to?: string
  /** Where the amount comes from. */
  report?: string
  detail: string
  total: number
}

function Bars({ rows, currency }: { rows: Ranked[]; currency: string }) {
  const max = Math.max(...rows.map((row) => row.total), 1)
  return (
    <ul className="nx-ranked">
      {rows.map((row) => (
        <li key={row.key}>
          <span>
            {row.to ? <Link to={row.to}>{row.name}</Link> : row.name}{" "}
            <span className="nx-muted">{row.detail}</span>
          </span>
          {row.report ? (
            <Link
              to={row.report}
              aria-label={`Sales to ${row.name}, ${formatMoney(row.total, currency)}`}
            >
              <Money amount={row.total} currency={currency} />
            </Link>
          ) : (
            <Money amount={row.total} currency={currency} />
          )}
          <span className="nx-track" aria-hidden="true">
            <span style={{ width: `${(row.total / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  )
}

function InvoiceRows({
  title,
  empty,
  dateLabel,
  rows,
  date,
  amount,
  amountLabel,
}: {
  title: string
  empty: string
  dateLabel: string
  rows: DocumentListItem[]
  date: (row: DocumentListItem) => string | null
  amount: (row: DocumentListItem) => number
  amountLabel: string
}) {
  return (
    <section className="nx-section" aria-label={title}>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="nx-muted">{empty}</p>
      ) : (
        <div className="nx-scroll">
          <table className="nx-mini">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">{dateLabel}</th>
                <th scope="col" className="nx-num">
                  {amountLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link to={href(`invoices/${row.id}`)}>{row.number ?? "Draft"}</Link>
                    <span className="nx-muted">{row.party_name ?? "No client"}</span>
                  </td>
                  <td>{formatDate(date(row))}</td>
                  <td className="nx-num">
                    <Money amount={amount(row)} currency={row.currency} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

type Unbilled = { currency: string; amount: number; clients: number }

function unbilledByCurrency(totals: readonly UnbilledTotal[]) {
  const currencies = new Map<string, Unbilled>()
  for (const { currency, amount } of totals.flatMap((client) => client.totals)) {
    const found = currencies.get(currency) ?? { currency, amount: 0, clients: 0 }
    currencies.set(currency, {
      currency,
      amount: found.amount + amount,
      clients: found.clients + 1,
    })
  }
  return [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency))
}

function UnbilledTiles({ unbilled, named }: { unbilled: Unbilled[]; named?: string }) {
  return unbilled.map(({ currency, amount, clients }) => (
    <Tile
      key={currency}
      label={currency === named ? "Unbilled work" : `Unbilled work (${currency})`}
      amount={amount}
      currency={currency}
      detail={`${clients} ${clients === 1 ? "client" : "clients"}`}
      to={href("bill")}
    />
  ))
}

type FiguresProps = {
  figures: HomeCurrency
  invoices: DocumentListItem[]
  clients: number
  date: string
  unbilled: Unbilled[]
  stockOn: boolean
}

/** How many tracked items are at or below their reorder level, when any are. */
function ReorderTile() {
  const stock = useRead(trackedQuery)
  const id = useId()
  const count = stock?.filter((item) => item.is_low).length
  if (!count) return null
  return (
    <div className="nx-tile" role="group" aria-labelledby={id}>
      <h2 id={id}>
        <Link to={href("stock?show=low")}>To reorder</Link>
      </h2>
      <p className="nx-figure">{count}</p>
      <p className="nx-muted">
        {count === 1 ? "item is" : "items are"} at or below the reorder level
      </p>
    </div>
  )
}

function Figures({ figures, invoices, clients, date, unbilled, stockOn }: FiguresProps) {
  const { currency, owed, overdue, drafts, received, credit, aging, months, top_clients } =
    figures
  // Top clients count everything sold, so the report has to reach past today if a sale does.
  const everything =
    figures.latest > date ? `period=custom&to=${figures.latest}` : "period=all_time"
  const own = invoices.filter((invoice) => invoice.currency === currency)
  const invoiced = invoicedTotals(own, date)
  const list = href("invoices")

  return (
    <>
      <div className="nx-tiles">
        <Tile
          label="Owed to you"
          amount={owed.total}
          currency={currency}
          detail={invoiceCount(owed.count)}
          to={`${list}?show=unpaid`}
        />
        <Tile
          label="Overdue"
          amount={overdue.total}
          currency={currency}
          detail={invoiceCount(overdue.count)}
          to={`${list}?show=overdue`}
        />
        <Tile
          label="Drafts"
          amount={drafts.total}
          currency={currency}
          detail={invoiceCount(drafts.count)}
          to={`${list}?show=draft`}
        />
        <UnbilledTiles unbilled={unbilled} named={currency} />
        {stockOn && <ReorderTile />}
        <Tile
          label="Received this month"
          amount={received}
          currency={currency}
          detail="Payments less refunds"
        />
        {/* No link: credit notes' credit isn't on the Payments page. */}
        {credit.total > 0 && (
          <Tile
            label="Client credit"
            amount={credit.total}
            currency={currency}
            detail="Unused, from payments and credit notes"
          />
        )}
      </div>

      <MonthlyChart months={months} currency={currency} />

      <div className="nx-columns">
        <section className="nx-section" aria-label="Aging">
          <h2>Aging</h2>
          <p className="nx-muted">What you're owed, by how late it is.</p>
          {owed.count === 0 ? (
            <p>Nothing is owed.</p>
          ) : (
            <Bars
              currency={currency}
              rows={aging
                .filter((bucket) => bucket.key !== "undated" || bucket.count > 0)
                .map((bucket) => ({
                  key: bucket.key,
                  name: AGING[bucket.key],
                  detail: invoiceCount(bucket.count),
                  total: bucket.total,
                }))}
            />
          )}
        </section>
        <section className="nx-section" aria-label="Top clients">
          <h2>Top clients</h2>
          <p className="nx-muted">By net sales, before tax.</p>
          {top_clients.length === 0 ? (
            <p>Nothing sold to a client yet.</p>
          ) : (
            <Bars
              currency={currency}
              rows={top_clients.map((client) => ({
                key: client.party_id,
                name: client.name,
                to: href(`clients/${client.party_id}`),
                report: href(`reports/clients?${everything}&currency=${currency}`),
                detail: `${client.count} ${client.count === 1 ? "sale" : "sales"}`,
                total: client.total,
              }))}
            />
          )}
        </section>
        <InvoiceRows
          title="Recent invoices"
          empty="No invoices yet."
          dateLabel="Issued"
          amountLabel="Total"
          rows={own
            .filter((invoice) => invoice.status !== "void")
            .sort(byIssued)
            .slice(0, 5)}
          date={(row) => row.issue_date}
          amount={(row) => row.total}
        />
        <InvoiceRows
          title="Coming due"
          empty="No due dates ahead."
          dateLabel="Due"
          amountLabel="Balance"
          rows={upcoming(own, date)}
          date={(row) => row.due_date}
          amount={(row) => row.balance}
        />
      </div>

      <section className="nx-section" aria-label="Totals">
        <h2>Issued invoices</h2>
        <dl className="nx-totals">
          {[
            { label: "This month", amount: invoiced.month },
            { label: "This year", amount: invoiced.year },
            { label: "All time", amount: invoiced.all },
            { label: "Average invoice", amount: invoiced.average },
          ].map(({ label, amount }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <Money amount={amount} currency={currency} />
              </dd>
            </div>
          ))}
          <div>
            <dt>Invoices</dt>
            <dd>{invoiced.count}</dd>
          </div>
          <div>
            <dt>
              <Link to={href("clients")}>Clients</Link>
            </dt>
            <dd>{clients}</dd>
          </div>
        </dl>
      </section>
    </>
  )
}

const byIssued = (a: DocumentListItem, b: DocumentListItem) =>
  (b.issue_date ?? "").localeCompare(a.issue_date ?? "") ||
  (b.number ?? "").localeCompare(a.number ?? "", undefined, { numeric: true })

export function HomePage() {
  const date = today()
  const figures = useRead(homeQuery(date))
  const invoices = useRead(invoicesQuery)
  const clients = useRead(clientsQuery)
  const totals = useRead(unbilledTotalsQuery)
  const modules = useRead(modulesQuery)
  const [picked, setPicked] = useState<string>()
  const heading = useHeadingFocus()
  if (!figures || !invoices || !clients || !totals || !modules) return null
  const stockOn = modules.includes("stock")
  const shown = figures.find(({ currency }) => currency === picked) ?? figures[0]
  const unbilled = unbilledByCurrency(totals)
  // A currency with no invoices yet has no figures to sit beside, so its tile always shows.
  const uninvoiced = unbilled.filter(
    ({ currency }) => !figures.some((other) => other.currency === currency),
  )
  const newInvoice = (
    <Button data-variant="solid" render={<Link to={href("invoices/new")} />}>
      New invoice
    </Button>
  )

  return (
    <div className="nx-page">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          Home
        </h1>
        {shown && (
          <div className="nx-head-actions">
            <Button render={<Link to={href("clients/new")} />}>New client</Button>
            {newInvoice}
          </div>
        )}
      </div>
      {!shown ? (
        <>
          {(unbilled.length > 0 || stockOn) && (
            <div className="nx-tiles">
              <UnbilledTiles unbilled={unbilled} />
              {stockOn && <ReorderTile />}
            </div>
          )}
          <EmptyState
            title="No invoices yet"
            description="What you're owed and what you've been paid shows here."
            action={newInvoice}
          />
        </>
      ) : (
        <>
          {figures.length > 1 && (
            <div className="nx-currency">
              <SegmentedControl
                aria-label="Currency"
                value={shown.currency}
                onValueChange={(value) => value && setPicked(value)}
              >
                <SegmentedControlIndicator />
                {figures.map(({ currency }) => (
                  <SegmentedControlItem key={currency} value={currency}>
                    {currency}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              <p className="nx-muted" aria-live="polite">
                Figures count only {shown.currency} invoices.
              </p>
            </div>
          )}
          <Figures
            key={shown.currency}
            figures={shown}
            invoices={invoices}
            clients={clients.length}
            date={date}
            stockOn={stockOn}
            unbilled={[
              ...unbilled.filter(({ currency }) => currency === shown.currency),
              ...uninvoiced,
            ]}
          />
        </>
      )}
    </div>
  )
}
