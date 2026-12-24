import type { ReactNode } from "react"
import { Link } from "react-router"
import type { DocumentListItem } from "../../db/repos/documents"
import { type Address, type PartyDetails } from "../../db/repos/parties"
import { organizationQuery } from "../../db/repos/settings"
import { documentState } from "../documentStates"
import { countryName } from "../fields"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"

export function Facts({ items }: { items: [string, ReactNode][] }) {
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

function AddressText({ address, home }: { address: Address; home?: string }) {
  const { line1, line2, city, state, postal_code, country_code } = address
  const place = [city, [state, postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ")
  const country = home && country_code && country_code !== home ? countryName(country_code) : null
  return (
    <address>
      {[line1, line2, place, country].filter(Boolean).map((line) => (
        <div key={line}>{line}</div>
      ))}
    </address>
  )
}

export function Contacts({ party }: { party: PartyDetails }) {
  if (!party.contacts.length) return null
  return (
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
  )
}

export function Addresses({ addresses }: { addresses: readonly Address[] }) {
  const home = useRead(organizationQuery)?.tax_country
  return addresses.map((address) => (
    <section key={address.id} aria-labelledby={`client-${address.kind}`}>
      <h2 id={`client-${address.kind}`}>
        {address.kind === "billing" ? "Billing address" : "Ship-to address"}
      </h2>
      <AddressText address={address} home={home} />
    </section>
  ))
}

/** Documents of one kind, such as a client's quotes or a supplier's purchase orders. */
export function DocumentList({
  documents,
  path,
  noun,
}: {
  documents: readonly DocumentListItem[]
  path: string
  noun: string
}) {
  if (!documents.length) return <p className="nx-muted">No {noun}s.</p>
  return (
    <ul className="nx-money-list">
      {documents.map((document) => (
        <li key={document.id}>
          <span>
            <Link to={href(`${path}/${document.id}`)}>{document.number ?? `Draft ${noun}`}</Link>{" "}
            <StatusBadge {...documentState(document.state)} />
            {document.issue_date && (
              <span className="nx-muted"> {formatDate(document.issue_date)}</span>
            )}
          </span>
          <Money amount={document.total} currency={document.currency} />
        </li>
      ))}
    </ul>
  )
}
