import { Link } from "react-router"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import { scheduleQuery } from "../../db/repos/schedules"
import { modulesQuery } from "../../db/repos/settings"
import { href } from "../modules"
import { formatDate, useRead } from "../read"

/** The quote or schedule an invoice came from, linked while its module is on. */
export function Origin({ document }: { document: DocumentDetails }) {
  const { source_document_id, schedule_id, schedule_date } = document
  const modules = useRead(modulesQuery)
  const quote = useRead(documentQuery(source_document_id ?? ""))
  const schedule = useRead(scheduleQuery(schedule_id ?? ""))
  if (!modules) return null

  if (quote?.type === "quote") {
    return (
      <p className="nx-muted nx-origin">
        From quote{" "}
        {modules.includes("quotes") ? (
          <Link to={href(`quotes/${quote.id}`)}>{quote.number}</Link>
        ) : (
          quote.number
        )}
      </p>
    )
  }
  if (!schedule) return null
  const name = schedule.name || schedule.party_name
  return (
    <p className="nx-muted nx-origin">
      From recurring invoice{" "}
      {modules.includes("recurring") ? (
        <Link to={href(`recurring/${schedule.id}`)}>{name}</Link>
      ) : (
        name
      )}
      , for {formatDate(schedule_date)}
    </p>
  )
}
