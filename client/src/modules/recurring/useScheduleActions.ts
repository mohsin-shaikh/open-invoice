import { toast } from "@ui-sdk/react/toast"
import type { Database } from "sql.js"
import { undoToast } from "../../core/fields"
import { formatDate, today } from "../../core/read"
import { useStore } from "../../db/hooks"
import {
  archiveSchedule,
  getSchedule,
  pauseSchedule,
  resumeSchedule,
  type ScheduleListItem,
} from "../../db/repos/schedules"
import { scheduleName } from "./schedule"

/** What the list and a schedule's page both do. */
export function useScheduleActions() {
  const store = useStore()

  const run = <T>(what: string, write: (db: Database, actor: string) => T, done: (result: T) => void) =>
    store.write(write).then(done, (error: unknown) => {
      console.error(error)
      toast(`Couldn't ${what}`)
    })

  const archive = (id: string, archived: boolean) => (db: Database, actor: string) =>
    archiveSchedule(db, id, archived, today(), actor)

  return {
    pause(schedule: ScheduleListItem) {
      const name = scheduleName(schedule)
      void run(
        `pause ${name}`,
        (db, actor) => pauseSchedule(db, schedule.id, actor),
        () => toast(`Paused ${name}`),
      )
    },
    resume(schedule: ScheduleListItem) {
      const name = scheduleName(schedule)
      void run(
        `resume ${name}`,
        (db, actor) => {
          resumeSchedule(db, schedule.id, today(), actor)
          return getSchedule(db, schedule.id)!.next_date
        },
        (next) =>
          toast(
            next ? `Resumed ${name}. Next date: ${formatDate(next)}` : `Resumed ${name}. It has ended`,
          ),
      )
    },
    archive(schedule: ScheduleListItem) {
      const name = scheduleName(schedule)
      void run(`archive ${name}`, archive(schedule.id, true), () =>
        undoToast(`Archived ${name}`, () => store.write(archive(schedule.id, false))),
      )
    },
    restore(schedule: ScheduleListItem) {
      const name = scheduleName(schedule)
      void run(`restore ${name}`, archive(schedule.id, false), () =>
        undoToast(`Restored ${name}. Dates that passed are skipped`, () =>
          store.write(archive(schedule.id, true)),
        ),
      )
    },
  }
}
