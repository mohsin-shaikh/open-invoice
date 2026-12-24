import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef } from "react"
import { useNavigate } from "react-router"
import { href } from "../core/modules"
import { useQuery, useStore } from "../db/hooks"
import { createDueDrafts, type DueDrafts } from "../db/repos/schedules"
import { dueQuery, useDueState, type Due } from "../modules/recurring/dueDrafts"

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)

/** Creates the recurring drafts that are due, and says so. Writes nothing when none are. */
export function DueDraftsCreator() {
  const store = useStore()
  const navigate = useNavigate()
  const { data } = useQuery(dueQuery)
  const { attempt, state } = useDueState()
  const handled = useRef<{ data: Due; attempt: number }>(null)

  useEffect(() => {
    if (!data) return
    if (!data.ids.length) return state.clear()
    // Effects can run twice over the same answer.
    if (handled.current?.data === data && handled.current.attempt === attempt) return
    handled.current = { data, attempt }
    if (!state.worthRunning(data)) return

    const open = (label: string, path: string) => ({
      label,
      onAction: () => void navigate(href(path)),
    })
    const announce = ({ created, failed }: DueDrafts) => {
      if (!created.length && !failed.length) return
      const problem = `${count(failed.length, "1 recurring invoice couldn't create its draft", "recurring invoices couldn't create their drafts")}. See the Recurring page.`
      const made = count(
        created.length,
        "1 draft created from a recurring invoice",
        "drafts created from recurring invoices",
      )
      toast(created.length ? made : "Couldn't create a recurring draft", {
        description: failed.length ? problem : undefined,
        duration: 10_000,
        action: !created.length
          ? open("Open Recurring", "recurring")
          : created.length === 1
            ? open("View draft", `invoices/${created[0].document_id}`)
            : open("View drafts", "invoices?show=draft"),
      })
    }

    store
      .write((db, actor) => {
        const result = createDueDrafts(db, data.day, actor)
        // Before anything is told of the write, so it isn't run again for what just failed.
        const ids = result.failed.map((failure) => failure.schedule_id)
        state.ran(data.day, ids, result.failed)
        return result
      })
      .then(announce, (error: unknown) => {
        console.error(error)
        state.ran(data.day, data.ids, [])
        toast("Couldn't create drafts from recurring invoices", {
          action: open("Open Recurring", "recurring"),
        })
      })
  }, [data, attempt, state, store, navigate])

  return null
}
