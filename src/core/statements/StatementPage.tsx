import { Button } from "@ui-sdk/react/button"
import { useEffect } from "react"
import { Link, useParams, useSearchParams } from "react-router"
import { previewDraft, documentsQuery, type DocumentDetails } from "../../db/repos/documents"
import { partyQuery, type PartyDetails } from "../../db/repos/parties"
import { paymentsQuery } from "../../db/repos/payments"
import { imageQuery, organizationQuery } from "../../db/repos/settings"
import { statementQuery } from "../../db/repos/statements"
import type { Query } from "../../db/store"
import { EmptyState } from "../EmptyState"
import { DateField, SelectField } from "../fields"
import { download } from "../invoices/csv"
import { href } from "../modules"
import { paperContent } from "../paper/content"
import { formatDate, today, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { useHeadingFocus } from "../useHeadingFocus"
import { PERIODS, periodId, periodRange } from "./period"
import { StatementPaper } from "./StatementPaper"
import { statementCsv } from "./text"

// An unsaved draft carries the business and client as they are now, which is what a statement shows.
const letterheadQuery = (party_id: string, currency: string, date: string): Query<DocumentDetails> => ({
  key: `letterhead:${party_id}:${currency}:${date}`,
  areas: ["settings", "parties", "taxes"],
  read: (db) =>
    previewDraft(db, { type: "invoice", party_id, currency, issue_date: date, lines: [] }),
})

/** The currencies on this client's statements, the most used first. */
function useCurrencies(party_id: string) {
  const documents = useRead(documentsQuery({ partyId: party_id }))
  const payments = useRead(paymentsQuery({ partyId: party_id }))
  if (!documents || !payments) return undefined
  const used = [
    ...documents.filter(
      (found) => found.status === "issued" && ["invoice", "credit_note"].includes(found.type),
    ),
    ...payments.filter((found) => found.kind !== "reversal" && !found.reversed),
  ]
  const counts = new Map<string, number>()
  for (const { currency } of used) counts.set(currency, (counts.get(currency) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code)
}

function Statement({ party, currencies }: { party: PartyDetails; currencies: string[] }) {
  const [params, setParams] = useSearchParams()
  const date = today()
  const period = periodId(params.get("period"))
  const { from, to } = periodRange(period, date, {
    from: params.get("from"),
    to: params.get("to"),
  })
  const wanted = params.get("currency")
  const currency =
    currencies.find((code) => code === wanted) ??
    currencies.find((code) => code === party.currency) ??
    currencies[0]

  const change = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        return next
      },
      { replace: true },
    )

  const backwards = from !== null && from > to
  const statement = useRead(
    statementQuery({ party_id: party.id, currency, from, to, today: date }),
  )
  const head = useRead(letterheadQuery(party.id, currency, date))
  const organization = useRead(organizationQuery)
  const logoId = organization?.logo_image_id
  const logo = useRead(imageQuery(logoId ?? ""))
  const ready = statement && head && organization && (!logoId || logo !== undefined)

  const start = from ?? statement?.lines[0]?.date ?? to
  const title = `Statement ${party.name} ${start} to ${to}`
  useEffect(() => {
    const before = document.title
    // The browser names a saved PDF after the title.
    document.title = title
    return () => {
      document.title = before
    }
  }, [title])

  return (
    <>
      <div className="nx-head-actions">
        <Button
          disabled={!ready || backwards}
          onClick={() =>
            download(`${title}.csv`, statementCsv({ statement: statement!, currency, from, to }))
          }
        >
          Export CSV
        </Button>
        <Button data-variant="solid" disabled={!ready || backwards} onClick={() => window.print()}>
          Print / Save PDF
        </Button>
      </div>
      <div className="nx-statement-tools">
        <SelectField
          label="Period"
          value={period}
          options={PERIODS}
          onValueChange={(value) =>
            // Custom starts from the dates on screen.
            change({
              period: value,
              from: value === "custom" ? from : null,
              to: value === "custom" ? to : null,
            })
          }
        />
        {period === "custom" && (
          <>
            <DateField
              label="From"
              value={params.get("from") ?? ""}
              onValueChange={(value) => change({ from: value })}
            />
            <DateField
              label="To"
              value={params.get("to") ?? ""}
              error={backwards ? "Choose a date on or after From." : undefined}
              onValueChange={(value) => change({ to: value })}
            />
          </>
        )}
        <SelectField
          label="Currency"
          value={currency}
          options={currencies.map((code) => ({ value: code, label: code }))}
          onValueChange={(value) => change({ currency: value })}
        />
      </div>
      {ready && !backwards && (
        <StatementPaper
          content={paperContent({
            document: head,
            business: head.organization_snapshot,
            client: head.party_snapshot,
            look: head.organization_snapshot,
            logo: logoId ? logo : null,
          })}
          statement={statement}
          period={`${from ? formatDate(from) : "Start"} to ${formatDate(to)}`}
          currency={currency}
        />
      )}
    </>
  )
}

function Loaded({ party }: { party: PartyDetails }) {
  const heading = useHeadingFocus()
  const currencies = useCurrencies(party.id)
  return (
    <div className="nx-page nx-statement-page">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          Statement for {party.name}
        </h1>
        <div className="nx-head-actions">
          <Button render={<Link to={href(`clients/${party.id}`)} />}>Back to client</Button>
        </div>
      </div>
      {currencies &&
        (currencies.length ? (
          <Statement party={party} currencies={currencies} />
        ) : (
          <EmptyState
            title="Nothing to put on a statement yet"
            description="Issued invoices, payments and credit notes show up here."
          />
        ))}
    </div>
  )
}

export function StatementPage() {
  const { id = "" } = useParams()
  const party = useRead(partyQuery(id))
  if (party === undefined) return null
  if (!party) return <RecordNotFound title="Client not found" list="Clients" path="clients" />
  return <Loaded key={party.id} party={party} />
}
