import { formatMoney } from "@open-invoice/shared"
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Link } from "react-router"
import type { AgingKey } from "../../db/repos/home"
import type { Statement } from "../../db/repos/statements"
import { href } from "../modules"
import type { PaperContent, Party } from "../paper/content"
import { formatDate } from "../read"
import { balanceText, entryName, entryPath } from "./text"
import "../paper/paper.css"

const AGING: Record<AgingKey, string> = {
  current: "Not due yet",
  days_1_30: "1–30 days late",
  days_31_60: "31–60 days late",
  days_61_90: "61–90 days late",
  over_90: "Over 90 days late",
  undated: "No due date",
}

// Printed text mustn't be a link, so print gets the plain twin.
function PageLink({ path, children }: { path: string; children: string }) {
  return (
    <>
      <Link className="nx-statement-link" to={href(path)}>
        {children}
      </Link>
      <span className="nx-statement-plain">{children}</span>
    </>
  )
}

function Block({ heading, name, lines }: { heading: ReactNode; name: string | null; lines: string[] }) {
  return (
    <section className="nx-paper-party">
      {heading}
      {name && <p className="nx-paper-strong">{name}</p>}
      {lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </section>
  )
}

function Head({ content, period, currency }: Omit<Props, "statement">) {
  const { layout, logo, name, seller, sender } = content
  const recipient: Party | null = content.recipient
  const modern = layout === "modern"
  const brand = logo ? (
    <img className="nx-paper-logo" src={logo} alt={name ?? "Business logo"} />
  ) : (
    name && <p className="nx-paper-brand">{name}</p>
  )
  const title = <h2 className="nx-paper-title">Statement</h2>
  const facts = (
    <dl className="nx-paper-facts">
      {[
        ["Period", period],
        ["Currency", currency],
      ].map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
  const from = (seller || sender.length > 0) && (
    <Block
      heading={<h3 className={modern ? "nx-paper-from" : "nx-paper-sr"}>From</h3>}
      name={seller}
      lines={sender}
    />
  )
  const to = recipient && (
    <Block heading={<h3>{recipient.heading}</h3>} name={recipient.name} lines={recipient.details} />
  )
  return modern ? (
    <>
      <header className="nx-paper-head">
        {title}
        {brand}
      </header>
      {facts}
      <div className="nx-paper-parties">
        {from}
        {to}
      </div>
    </>
  ) : (
    <>
      <header className="nx-paper-head">
        <div>
          {brand}
          {from}
        </div>
        <div className="nx-paper-heading">
          {title}
          {facts}
        </div>
      </header>
      <div className="nx-paper-parties">{to}</div>
    </>
  )
}

function Entries({ statement, currency }: { statement: Statement; currency: string }) {
  const money = (minor: number) => (minor ? formatMoney(minor, currency) : "")
  const total = (label: string, balance: number) => (
    <tr className="nx-statement-total">
      <th scope="row" colSpan={4}>
        {label}
      </th>
      <td className="nx-paper-figure">{balanceText(balance, currency)}</td>
    </tr>
  )
  return (
    <table className="nx-paper-lines nx-statement-lines" aria-label="Activity">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Description</th>
          <th scope="col">Charge</th>
          <th scope="col">Credit</th>
          <th scope="col">Balance</th>
        </tr>
      </thead>
      <tbody>
        {total("Opening balance", statement.opening)}
        {statement.lines.map((line) => (
          <tr key={line.id}>
            <td className="nx-paper-figure">{formatDate(line.date)}</td>
            <td>
              <PageLink path={entryPath(line)}>{entryName(line)}</PageLink>
              {line.reference && (
                <span className="nx-paper-description">Ref. {line.reference}</span>
              )}
            </td>
            <td className="nx-paper-figure">{money(line.charge)}</td>
            <td className="nx-paper-figure">{money(line.credit)}</td>
            <td className="nx-paper-figure">{balanceText(line.balance, currency)}</td>
          </tr>
        ))}
        {statement.lines.length === 0 && (
          <tr>
            <td colSpan={5}>No invoices or payments in this period.</td>
          </tr>
        )}
        {total("Closing balance", statement.closing)}
      </tbody>
    </table>
  )
}

function Outstanding({
  outstanding,
  currency,
}: {
  outstanding: NonNullable<Statement["outstanding"]>
  currency: string
}) {
  const { invoices, aging, credit } = outstanding
  if (!invoices.length && !credit.length) {
    return <p className="nx-paper-strong">Nothing is owed now.</p>
  }
  const money = (minor: number) => formatMoney(minor, currency)
  const unused = credit.reduce((sum, { remaining }) => sum + remaining, 0)
  const owed = invoices.reduce((sum, { balance }) => sum + balance, 0)
  const due = owed - unused
  return (
    <>
      {invoices.length > 0 && (
        <section>
          <h3>Open invoices</h3>
          <table className="nx-paper-lines nx-statement-open" aria-label="Open invoices">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Issued</th>
                <th scope="col">Due</th>
                <th scope="col">Total</th>
                <th scope="col">Balance due</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>
                    <PageLink path={`invoices/${invoice.id}`}>{invoice.number}</PageLink>
                  </td>
                  <td className="nx-paper-figure">{formatDate(invoice.issue_date)}</td>
                  <td className="nx-paper-figure">{formatDate(invoice.due_date)}</td>
                  <td className="nx-paper-figure">{money(invoice.total)}</td>
                  <td className="nx-paper-figure">{money(invoice.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {invoices.length > 0 && (
        <section className="nx-statement-aging">
          <h3>By age</h3>
          <dl>
            {aging
              .filter(({ count }) => count)
              .map(({ key, total }) => (
                <div key={key}>
                  <dt>{AGING[key]}</dt>
                  <dd>{money(total)}</dd>
                </div>
              ))}
          </dl>
        </section>
      )}
      {credit.length > 0 && (
        <section>
          <h3>Unused credit</h3>
          <table className="nx-paper-lines nx-statement-credit" aria-label="Unused credit">
            <thead>
              <tr>
                <th scope="col">From</th>
                <th scope="col">Date</th>
                <th scope="col">Left</th>
              </tr>
            </thead>
            <tbody>
              {credit.map(({ source, number, date, remaining }) => (
                <tr key={source.id}>
                  <td>
                    <PageLink
                      path={`${source.kind === "payment" ? "payments" : "credit-notes"}/${source.id}`}
                    >
                      {source.kind === "payment" ? "Payment" : `Credit note ${number}`}
                    </PageLink>
                  </td>
                  <td className="nx-paper-figure">{formatDate(date)}</td>
                  <td className="nx-paper-figure">{money(remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <dl className="nx-paper-totals">
        {unused > 0 && (
          <>
            <div>
              <dt>Owed on open invoices</dt>
              <dd>{money(owed)}</dd>
            </div>
            <div>
              <dt>Less unused credit</dt>
              <dd>−{money(unused)}</dd>
            </div>
          </>
        )}
        <div data-strong>
          <dt>{due < 0 ? "Credit in your favor" : `Amount due (${currency})`}</dt>
          <dd>{money(Math.abs(due))}</dd>
        </div>
      </dl>
    </>
  )
}

type Props = {
  content: PaperContent
  statement: Statement
  period: string
  currency: string
}

// CSS pixels: 8.5in and 210mm.
const WIDTHS = { letter: 816, a4: (210 / 25.4) * 96 }

/** The invoices' paper, shrunk to fit its container the same way. */
export function StatementPaper({ content, statement, period, currency }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  const { size } = content

  useLayoutEffect(() => {
    const element = ref.current!
    const measure = () => setAvailable(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const scale = available ? Math.min(1, available / WIDTHS[size]) : 1
  return (
    <div ref={ref} className="nx-paper-sheet">
      <div className="nx-paper-scale" style={{ zoom: scale }}>
        <article
          className="nx-paper nx-statement"
          aria-label={`Statement for ${content.recipient?.name ?? "client"}`}
          data-layout={content.layout}
          data-size={size}
          style={{ "--nx-paper-accent": content.accent } as CSSProperties}
        >
          <Head content={content} period={period} currency={currency} />
          <Entries statement={statement} currency={currency} />
          {statement.outstanding && (
            <Outstanding outstanding={statement.outstanding} currency={currency} />
          )}
        </article>
      </div>
    </div>
  )
}
