import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import type { ReactNode } from "react"
import { useState } from "react"
import { Link, useParams } from "react-router"
import { useStore } from "../../db/hooks"
import { documentsQuery, type DocumentListItem } from "../../db/repos/documents"
import { archiveParty, partyQuery, type Address, type PartyDetails } from "../../db/repos/parties"
import {
  clientCreditQuery,
  paymentsQuery,
  type ClientCredit,
  type PaymentListItem,
} from "../../db/repos/payments"
import { taxGroupsQuery } from "../../db/repos/taxes"
import { documentState } from "../documentStates"
import { countryName, undoToast, US_STATES } from "../fields"
import { Money } from "../Money"
import { href } from "../modules"
import { money } from "../payments/amounts"
import {
  ApplyCreditDialog,
  RefundDialog,
  type SourceDialogProps,
} from "../payments/dialogs"
import { formatDate, today, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"

const allTaxes = taxGroupsQuery({ includeArchived: true })

function owedByCurrency(invoices: readonly DocumentListItem[]) {
  const owed = new Map<string, number>()
  for (const { status, currency, balance } of invoices) {
    if (status !== "issued" || balance <= 0) continue
    owed.set(currency, (owed.get(currency) ?? 0) + balance)
  }
  return [...owed].sort(([a], [b]) => a.localeCompare(b))
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  const filled = items.filter(([, value]) => value)
  if (!filled.length) return <p className="nx-muted">Nothing added.</p>
  return (
    <dl className="nx-facts">
      {filled.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function AddressText({ address }: { address: Address }) {
  const { line1, line2, city, state, postal_code, country_code } = address
  const place = [city, [state, postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ")
  const country = country_code && country_code !== "US" ? countryName(country_code) : null
  return (
    <address>
      {[line1, line2, place, country].filter(Boolean).map((line) => (
        <div key={line}>{line}</div>
      ))}
    </address>
  )
}

function Invoices({ invoices }: { invoices: readonly DocumentListItem[] }) {
  if (!invoices.length) return <p className="nx-muted">No invoices yet.</p>
  return (
    // The roles are explicit because the phone layout changes each element's display.
    <table className="nx-table" role="table" aria-label="Invoices">
      <thead role="rowgroup">
        <tr role="row">
          {["Number", "Issued", "Status", "Total"].map((header) => (
            <th
              key={header}
              role="columnheader"
              scope="col"
              className={header === "Total" ? "nx-client-total" : undefined}
            >
              {header}
            </th>
          ))}
          <th role="columnheader" scope="col" className="nx-num">
            Balance
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {invoices.map((invoice) => (
          <tr key={invoice.id} role="row">
            <td role="cell">
              <Link to={href(`invoices/${invoice.id}`)}>{invoice.number ?? "Draft"}</Link>
            </td>
            <td role="cell" data-label="Issued" data-empty={invoice.issue_date ? undefined : ""}>
              {formatDate(invoice.issue_date)}
            </td>
            <td role="cell" data-label="Status">
              <StatusBadge {...documentState(invoice.state)} />
            </td>
            <td role="cell" data-label="Total" className="nx-client-total">
              <Money amount={invoice.total} currency={invoice.currency} />
            </td>
            <td role="cell" className="nx-num">
              <Money amount={invoice.balance} currency={invoice.currency} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CreditNotes({ notes }: { notes: readonly DocumentListItem[] }) {
  if (!notes.length) return <p className="nx-muted">No credit notes.</p>
  return (
    <ul className="nx-money-list">
      {notes.map((note) => (
        <li key={note.id}>
          <span>
            <Link to={href(`credit-notes/${note.id}`)}>{note.number ?? "Draft credit note"}</Link>{" "}
            <StatusBadge {...documentState(note.state)} />
            {note.issue_date && <span className="nx-muted"> {formatDate(note.issue_date)}</span>}
          </span>
          <Money amount={note.total} currency={note.currency} />
        </li>
      ))}
    </ul>
  )
}

function Payments({ payments }: { payments: readonly PaymentListItem[] }) {
  if (!payments.length) return <p className="nx-muted">No payments yet.</p>
  return (
    <ul className="nx-money-list">
      {payments.map((payment) => (
        <li key={payment.id}>
          <span>
            <Link to={href(`payments/${payment.id}`)}>
              {payment.kind === "refund" ? "Refund" : "Payment"} of {formatDate(payment.paid_on)}
            </Link>{" "}
            {payment.reversed && <StatusBadge label="Reversed" />}
          </span>
          <Money amount={payment.amount} currency={payment.currency} />
        </li>
      ))}
    </ul>
  )
}

/** Unused credit, source by source, each with what can be done with it. */
function Credit({ party }: { party: PartyDetails }) {
  const credit = useRead(clientCreditQuery(party.id))
  const [applying, setApplying] = useState<SourceDialogProps["source"]>(null)
  const [refunding, setRefunding] = useState<SourceDialogProps["source"]>(null)

  const row = ({ source, number, date, currency, remaining }: ClientCredit) => {
    const payment = source.kind === "payment"
    const name = payment ? `Payment of ${formatDate(date)}` : `Credit note ${number}`
    const label = payment ? `the payment of ${formatDate(date)}` : `credit note ${number}`
    const chosen = { source, party_id: party.id, currency, remaining, label }
    const spoken = `${money(remaining, currency)} from ${label}`
    return (
      <li key={source.id}>
        <Link to={href(`${payment ? "payments" : "credit-notes"}/${source.id}`)}>{name}</Link>
        <Money amount={remaining} currency={currency} />
        <span className="nx-row-buttons">
          <Button aria-label={`Apply ${spoken}`} onClick={() => setApplying(chosen)}>
            Apply
          </Button>
          <Button aria-label={`Refund ${spoken}`} onClick={() => setRefunding(chosen)}>
            Refund
          </Button>
        </span>
      </li>
    )
  }

  return (
    <section className="nx-client-credit" aria-labelledby="client-credit">
      <h2 id="client-credit" tabIndex={-1}>
        Unused credit
      </h2>
      {credit?.length ? (
        <ul className="nx-money-list">{credit.map(row)}</ul>
      ) : (
        <p className="nx-muted">None.</p>
      )}
      <ApplyCreditDialog source={applying} onClose={() => setApplying(null)} />
      <RefundDialog source={refunding} onClose={() => setRefunding(null)} />
    </section>
  )
}

function Client({ party }: { party: PartyDetails }) {
  const store = useStore()
  const invoices = useRead(documentsQuery({ type: "invoice", partyId: party.id }))
  const notes = useRead(documentsQuery({ type: "credit_note", partyId: party.id }))
  const payments = useRead(paymentsQuery({ partyId: party.id }))
  const taxes = useRead(allTaxes)
  const owed = owedByCurrency(invoices ?? [])
  const archived = Boolean(party.archived_at)

  const setArchived = (on: boolean) =>
    store.write((db, actor) => archiveParty(db, party.id, actor, on))

  const toggle = () =>
    setArchived(!archived).then(
      () => {
        if (archived) toast(`Restored ${party.name}`)
        else undoToast(`Archived ${party.name}`, () => setArchived(false))
      },
      (error: unknown) => {
        console.error(error)
        toast(`Couldn't ${archived ? "restore" : "archive"} ${party.name}`)
      },
    )

  const state = (code: string) => US_STATES.find((other) => other.value === code)?.label ?? code

  return (
    <RecordPage
      title={party.name}
      status={archived && <StatusBadge label="Archived" />}
      actions={
        <>
          {!archived && (
            <Button render={<Link to={href(`invoices/new?client=${party.id}`)} />}>
              New invoice
            </Button>
          )}
          <Button render={<Link to={href(`payments/new?client=${party.id}`)} />}>
            Record payment
          </Button>
          <Button render={<Link to={href(`clients/${party.id}/statement`)} />}>Statement</Button>
          <Button key="edit" render={<Link to={href(`clients/${party.id}/edit`)} />}>
            Edit
          </Button>
          {/* One button for both, so it keeps the focus when it changes. */}
          <Button key="archive" onClick={() => void toggle()}>
            {archived ? "Restore" : "Archive"}
          </Button>
        </>
      }
      asideLabel="What they owe"
      aside={
        <>
          <h2>Owed</h2>
          {owed.length ? (
            <ul className="nx-owed">
              {owed.map(([currency, amount]) => (
                <li key={currency}>
                  <Money amount={amount} currency={currency} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="nx-muted">Nothing owed.</p>
          )}
          <Credit party={party} />
        </>
      }
    >
      <div className="nx-client">
        <section aria-labelledby="client-details">
          <h2 id="client-details">Details</h2>
          <Facts
            items={[
              ["Email", party.email],
              ["Phone", party.phone],
              ["Currency", party.currency],
              ["Payment terms", party.terms_days !== null && `${party.terms_days} days`],
              ["Default tax", taxes?.find((tax) => tax.id === party.default_tax_group_id)?.name],
              ["Notes", party.notes && <span className="nx-notes">{party.notes}</span>],
            ]}
          />
        </section>

        {party.contacts.length > 0 && (
          <section aria-labelledby="client-contacts">
            <h2 id="client-contacts">Contacts</h2>
            <ul className="nx-people">
              {party.contacts.map((contact) => (
                <li key={contact.id}>
                  <strong>{contact.name}</strong>{" "}
                  {contact.is_primary && <StatusBadge label="Primary" />}
                  <div className="nx-muted">
                    {[contact.role, contact.email, contact.phone].filter(Boolean).join(" · ")}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {party.addresses.map((address) => (
          <section key={address.id} aria-labelledby={`client-${address.kind}`}>
            <h2 id={`client-${address.kind}`}>
              {address.kind === "billing" ? "Billing address" : "Ship-to address"}
            </h2>
            <AddressText address={address} />
          </section>
        ))}

        {party.exemptions.length > 0 && (
          <section aria-labelledby="client-exemptions">
            <h2 id="client-exemptions">Tax exemptions</h2>
            <ul className="nx-people">
              {party.exemptions.map((exemption) => (
                <li key={exemption.id}>
                  <strong>{state(exemption.state)}</strong>{" "}
                  {exemption.expires_on && exemption.expires_on < today() && (
                    <StatusBadge label="Expired" tone="bad" />
                  )}
                  <div className="nx-muted">
                    {[
                      exemption.certificate_number && `Certificate ${exemption.certificate_number}`,
                      exemption.expires_on
                        ? `Expires ${formatDate(exemption.expires_on)}`
                        : "No expiry date",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="client-invoices" className="nx-client-wide">
          <h2 id="client-invoices">Invoices</h2>
          {invoices && <Invoices invoices={invoices} />}
        </section>

        <section aria-labelledby="client-credit-notes" className="nx-client-wide">
          <h2 id="client-credit-notes">Credit notes</h2>
          {notes && <CreditNotes notes={notes} />}
        </section>

        <section aria-labelledby="client-payments" className="nx-client-wide">
          <h2 id="client-payments">Payments</h2>
          {payments && <Payments payments={payments} />}
        </section>
      </div>
    </RecordPage>
  )
}

export function ClientPage() {
  const { id = "" } = useParams()
  const party = useRead(partyQuery(id))
  if (party === undefined) return null
  if (!party?.is_client) {
    return <RecordNotFound title="Client not found" list="Clients" path="clients" />
  }
  return <Client key={party.id} party={party} />
}
