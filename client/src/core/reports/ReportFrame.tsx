import { Button } from "@ui-sdk/react/button"
import { useEffect, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router"
import { organizationQuery } from "../../db/repos/settings"
import { download, toCsv } from "../csv"
import { DateField, SelectField } from "../fields"
import { href } from "../modules"
import { useRead } from "../read"
import { PERIODS } from "../statements/period"
import { useHeadingFocus } from "../useHeadingFocus"
import { ReportContext } from "./context"
import { BASES, REPORTS, reportFacts, type ReportId, type ReportState } from "./state"

function Controls({ report, state }: { report: ReportId; state: ReportState }) {
  const { controls } = REPORTS[report]
  // The fields show the address as it is: a fallback would overwrite a date half typed.
  const [params] = useSearchParams()
  const { period, from, to, set, currencies } = state
  const thisYear = Number(state.today.slice(0, 4))
  const years = [...new Set([...Array.from({ length: 8 }, (_, i) => thisYear - i), state.year])]
  return (
    <>
      {controls.includes("year") && (
        <SelectField
          label="Year"
          value={String(state.year)}
          options={years.sort((a, b) => b - a).map((year) => ({ value: `${year}`, label: `${year}` }))}
          onValueChange={(value) => set({ year: value })}
        />
      )}
      {controls.includes("period") && (
        <SelectField
          label="Period"
          value={period}
          options={PERIODS}
          onValueChange={(value) =>
            // Custom starts from the dates on screen.
            set({
              period: value,
              from: value === "custom" ? (from ?? "") : null,
              to: value === "custom" ? to : null,
            })
          }
        />
      )}
      {controls.includes("period") && period === "custom" && (
        <>
          <DateField
            label="From"
            value={params.get("from") ?? ""}
            onValueChange={(value) => set({ from: value })}
          />
          <DateField
            label="To"
            value={params.get("to") ?? to}
            error={state.backwards ? "Choose a date on or after From." : undefined}
            onValueChange={(value) => set({ to: value })}
          />
        </>
      )}
      {controls.includes("basis") && (
        <SelectField
          label="When income counts"
          value={state.basis}
          options={BASES}
          onValueChange={(value) => set({ basis: value })}
        />
      )}
      {controls.includes("currency") && currencies.length > 1 && (
        <SelectField
          label="Currency"
          value={state.currency}
          options={currencies.map((code) => ({ value: code, label: code }))}
          onValueChange={(value) => set({ currency: value })}
        />
      )}
    </>
  )
}

export type ReportFrameProps = {
  report: ReportId
  state: ReportState
  /** Instead of the report's own title. */
  title?: string
  /** Rows for Export CSV, the header first. Null while loading; leave out for no button. */
  csv?: (() => string[][]) | null
  /** Where the link above the report goes, instead of the list of reports. */
  back?: { to: string; label: string }
  /** False leaves out the report's controls, as for its records. */
  controls?: boolean
  /** Controls of this report only, beside the shared ones. */
  tools?: ReactNode
  /** The address asks for something that can't be shown: no figures, no export. */
  blocked?: boolean
  children?: ReactNode
}

export function ReportFrame({
  report,
  state,
  title = REPORTS[report].title,
  csv,
  back = { to: href("reports") + state.search, label: "All reports" },
  controls = true,
  tools,
  blocked = state.backwards && REPORTS[report].controls.includes("period"),
  children,
}: ReportFrameProps) {
  const heading = useHeadingFocus()
  const business = useRead(organizationQuery)?.name
  const name = [title, ...reportFacts(report, state, true)].join(" ")
  useEffect(() => {
    const before = document.title
    // The browser names a saved PDF after the title.
    document.title = name
    return () => {
      document.title = before
    }
  }, [name])
  const shared =
    controls && REPORTS[report].controls.some((c) => c !== "currency" || state.currencies.length > 1)

  return (
    <div className="nx-page nx-report">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <div className="nx-head-actions">
          <Button render={<Link to={back.to} />}>{back.label}</Button>
          {csv !== undefined && (
            <Button disabled={!csv || blocked} onClick={() => download(`${name}.csv`, toCsv(csv!()))}>
              Export CSV
            </Button>
          )}
          <Button data-variant="solid" disabled={blocked} onClick={() => window.print()}>
            Print
          </Button>
        </div>
      </div>
      <div className="nx-report-facts">
        <p className="nx-print-only">{business}</p>
        <p className="nx-muted">{reportFacts(report, state).join(" · ")}</p>
      </div>
      {(shared || tools) && (
        <div className="nx-report-tools">
          {shared && <Controls report={report} state={state} />}
          {tools}
        </div>
      )}
      {!blocked && <ReportContext value={{ report, state }}>{children}</ReportContext>}
    </div>
  )
}
