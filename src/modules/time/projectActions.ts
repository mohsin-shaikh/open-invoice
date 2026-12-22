import { toast } from "@ui-sdk/react/toast"
import { undoToast } from "../../core/fields"
import { useStore } from "../../db/hooks"
import { archiveProject, type ProjectListItem } from "../../db/repos/projects"

export function useArchiveProject() {
  const store = useStore()
  return ({ id, name, archived_at }: ProjectListItem) => {
    const archived = !archived_at
    const set = (value: boolean) => store.write((db, actor) => archiveProject(db, id, value, actor))
    set(archived).then(
      () => undoToast(`${archived ? "Archived" : "Restored"} ${name}`, () => set(!archived)),
      (error: unknown) => {
        console.error(error)
        toast(`Couldn't ${archived ? "archive" : "restore"} ${name}`)
      },
    )
  }
}
