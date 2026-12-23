import { Button } from "@ui-sdk/react/button"
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { unbilledQuery, unbilledTotalsQuery, type UnbilledTotal } from "../../db/repos/billing"
import { partyQuery } from "../../db/repos/parties"
import { modulesQuery, type ModuleId } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { Money } from "../Money"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { Selection, type Choices } from "./Selection"

function Clients({ totals }: { totals: UnbilledTotal[] }) {
  const heading = useHeadingFocus()
  return (
    <section className="nx-section" aria-labelledby="bill-clients">
      <h2 id="bill-clients" ref={heading} tabIndex={-1}>
        Choose a client
      </h2>
      <ul className="nx-money-list">
        {totals.map((client) => (
          <li key={client.party_id}>
            <Link to={`?client=${client.party_id}`}>{client.party_name}</Link>
            <span className="nx-bill-amounts">
              {client.totals.map(({ currency, amount }) => (
                <Money key={currency} amount={amount} currency={currency} />
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Client({ id, name }: { id: string; name: string }) {
  const unbilled = useRead(unbilledQuery({ party_id: id }))
  const [picked, setPicked] = useState<string>()
  const [choices, setChoices] = useState<Choices>(() => ({
    unticked: new Set(),
    timeLines: "project",
    addTo: "",
  }))
  if (!unbilled) return null
  const group = unbilled.find(({ currency }) => currency === picked) ?? unbilled[0]

  return (
    <>
      <ClientHead name={name} />
      {!group ? (
        <EmptyState
          title="Nothing to bill"
          description={`${name} has no billable time or expenses that aren't on an invoice.`}
          action={<Button render={<Link to={href(`clients/${id}`)} />}>View client</Button>}
        />
      ) : (
        <>
          {unbilled.length > 1 && (
            <div className="nx-currency">
              <SegmentedControl
                aria-label="Currency"
                value={group.currency}
                onValueChange={(value) => value && setPicked(value)}
              >
                <SegmentedControlIndicator />
                {unbilled.map(({ currency }) => (
                  <SegmentedControlItem key={currency} value={currency}>
                    {currency}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              <p className="nx-muted" aria-live="polite">
                An invoice has one currency. This one bills the {group.currency} work.
              </p>
            </div>
          )}
          <Selection
            key={group.currency}
            partyId={id}
            unbilled={group}
            choices={choices}
            onChoices={setChoices}
          />
        </>
      )}
    </>
  )
}

function ClientHead({ name }: { name: string }) {
  const heading = useHeadingFocus()
  return (
    <div className="nx-tools">
      <h2 ref={heading} tabIndex={-1}>
        {name}
      </h2>
      <Link to={href("bill")}>Choose another client</Link>
    </div>
  )
}

function Start({ modules }: { modules: readonly ModuleId[] }) {
  const [params] = useSearchParams()
  const id = params.get("client") ?? ""
  const party = useRead(partyQuery(id))
  const totals = useRead(unbilledTotalsQuery)
  if (party === undefined || !totals) return null
  if (party?.is_client) return <Client key={id} id={id} name={party.name} />
  if (totals.length) return <Clients totals={totals} />
  return (
    <EmptyState
      title="Nothing to bill yet"
      description="Billable time and expenses for a client show here until they're on an invoice."
      action={
        <div className="nx-head-actions">
          {modules.includes("time") && (
            <Button render={<Link to={href("time")} />}>Go to Time</Button>
          )}
          {modules.includes("expenses") && (
            <Button render={<Link to={href("expenses")} />}>Go to Expenses</Button>
          )}
        </div>
      }
    />
  )
}

export function BillPage() {
  const modules = useRead(modulesQuery)
  const heading = useHeadingFocus()
  if (!modules) return null
  const on = modules.includes("time") || modules.includes("expenses")
  return (
    <div className="nx-page nx-bill">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          Bill work
        </h1>
      </div>
      {on ? (
        <Start modules={modules} />
      ) : (
        <EmptyState
          title="Nothing to bill from"
          description="Turn on Time or Expenses to record work and bill it."
          action={
            <Button render={<Link to={href("settings/modules")} />}>Go to Settings</Button>
          }
        />
      )}
    </div>
  )
}
