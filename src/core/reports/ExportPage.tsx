import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { useStore } from "../../db/hooks"
import { exportQuery } from "../../db/repos/reports"
import { modulesQuery, organizationQuery } from "../../db/repos/settings"
import { download, toCsv } from "../csv"
import { useRead } from "../read"
import { zip } from "../zip"
import { ReportFrame } from "./ReportFrame"
import { Notes } from "./ReportTable"
import { useReportState, type ReportState } from "./state"
import { zipName } from "./zipName"

type Status = "idle" | "busy" | "done" | "failed"

const SAID = {
  idle: "",
  busy: "Making the ZIP. This can take a few seconds.",
  done: "The ZIP was downloaded.",
  failed: "",
}

function Download({ state }: { state: ReportState }) {
  const store = useStore()
  const business = useRead(organizationQuery)?.name
  const [status, setStatus] = useState<Status>("idle")

  async function make() {
    setStatus("busy")
    // Reading blocks the page, so the message has to be on screen and announced first.
    await new Promise((resolve) => setTimeout(resolve, 100))
    try {
      const { start: from, to, basis, today } = state
      const tables = await store.query(exportQuery({ from, to }, basis, today))
      const encoder = new TextEncoder()
      const bytes = zip(
        tables.map(({ name, rows }) => ({ name: `${name}.csv`, bytes: encoder.encode(toCsv(rows)) })),
      )
      download(zipName(business ?? "", state), new Blob([bytes], { type: "application/zip" }))
      setStatus("done")
    } catch (error) {
      console.error(error)
      setStatus("failed")
    }
  }

  return (
    <div className="nx-report-download">
      <Button data-variant="solid" pendingAnnouncement="" onClick={make}>
        Download ZIP
      </Button>
      <p role="status">{SAID[status]}</p>
      {status === "failed" && (
        <p className="nx-problem" role="alert">
          The ZIP couldn't be made. Try again.
        </p>
      )}
    </div>
  )
}

function Contents({ state }: { state: ReportState }) {
  const modules = useRead(modulesQuery)
  if (!modules) return null
  const extra = [
    modules.includes("time") && "time by project",
    modules.includes("stock") && "stock value",
  ].filter(Boolean)
  return (
    <>
      <section className="nx-section" aria-labelledby="export-contents">
        <h2 id="export-contents">What's in the ZIP</h2>
        <p>Spreadsheet files (CSV) of everything dated in the period:</p>
        <ul>
          <li>Invoices and other documents, with their lines and taxes. Drafts are left out.</li>
          <li>Payments, and what payments and credit notes went to.</li>
          <li>Expenses and stock changes.</li>
          <li>All your clients, suppliers and items, whatever their date.</li>
          <li>Profit and loss, sales tax, and sales by client and by item, in each currency.</li>
          <li>Who owes what, as of today.</li>
          {extra.length > 0 && <li>Also {extra.join(" and ")}.</li>}
          <li>Year-end figures and contractors for the whole of {state.to.slice(0, 4)}.</li>
        </ul>
      </section>
      <Notes
        notes={["Receipt files aren't in the ZIP. They stay in their folder, and the expenses list their names."]}
      />
    </>
  )
}

function Page({ state }: { state: ReportState }) {
  return (
    <ReportFrame report="export" state={state}>
      <Contents state={state} />
      <Download state={state} />
    </ReportFrame>
  )
}

export function ExportPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
