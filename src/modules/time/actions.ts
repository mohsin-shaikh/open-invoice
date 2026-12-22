import { toast } from "@ui-sdk/react/toast"
import { useNavigate } from "react-router"
import { undoToast } from "../../core/fields"
import { href } from "../../core/modules"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import {
  deleteTime,
  formatDuration,
  restoreTime,
  runningTimerQuery,
  saveTime,
  startTimer,
  stopTimer,
  type TimeInput,
  type TimeListItem,
} from "../../db/repos/time"

export const inputOf = (entry: TimeListItem): TimeInput => ({
  id: entry.id,
  project_id: entry.project_id,
  entry_date: entry.entry_date,
  minutes: entry.minutes,
  description: entry.description,
  hourly_rate: entry.hourly_rate,
  is_billable: entry.is_billable,
})

type Start = { project_id: string; description?: string | null; is_billable?: boolean }

export function useTimeActions() {
  const store = useStore()
  const navigate = useNavigate()

  const failed = (what: string) => (error: unknown) => {
    console.error(error)
    const why = error instanceof ValidationError ? error.problems[0] : null
    toast(why?.field === "project_id" ? `Couldn't ${what}: the project ${why.message}` : `Couldn't ${what}`)
    return false
  }

  const tooLong = (id: string, minutes: number) => {
    if (minutes <= 24 * 60) return
    toast(`That timer ran for ${formatDuration(minutes)}, more than 24 hours`, {
      duration: Infinity,
      action: { label: "Fix the time", onAction: () => void navigate(href(`time?edit=${id}`)) },
    })
  }

  return {
    /** False if it couldn't start. A timer already running on the same thing is left as it is. */
    start(input: Start) {
      return store
        .write((db, actor) => {
          const running = runningTimerQuery.read(db)
          const note = input.description?.trim() || null
          if (running?.project_id === input.project_id && running.description === note) return null
          const now = new Date()
          const stopped = stopTimer(db, now, actor)
          const id = startTimer(db, input, now, actor)
          return { stopped, running, name: runningTimerQuery.read(db)!.project_name, id }
        })
        .then((done) => {
          if (!done) return true
          const { stopped, running, name } = done
          toast(
            stopped
              ? `Started a timer on ${name}. Stopped ${running!.project_name} at ${formatDuration(stopped.minutes)}`
              : `Started a timer on ${name}`,
          )
          if (stopped) tooLong(stopped.id, stopped.minutes)
          return true
        }, failed("start the timer"))
    },
    stop() {
      return store
        .write((db, actor) => {
          const running = runningTimerQuery.read(db)
          const stopped = stopTimer(db, new Date(), actor)
          return stopped && { ...stopped, name: running!.project_name }
        })
        .then((stopped) => {
          if (!stopped) return
          toast(`Stopped ${stopped.name} at ${formatDuration(stopped.minutes)}`)
          tooLong(stopped.id, stopped.minutes)
        }, failed("stop the timer"))
    },
    /** Changes the running timer's project or note. */
    changeRunning(id: string, changes: Partial<TimeInput>) {
      return store
        .write((db, actor) => {
          const running = runningTimerQuery.read(db)
          if (running?.id === id) saveTime(db, { ...inputOf(running), ...changes }, actor)
        })
        .then(undefined, failed("change the timer"))
    },
    /** Deletes an entry, the running one included, with Undo. */
    remove(id: string, said: string) {
      return store
        .write((db, actor) => deleteTime(db, id, actor))
        .then((deleted) => {
          undoToast(said, () => store.write((db, actor) => restoreTime(db, deleted, actor)))
        }, failed("delete it"))
    },
  }
}
