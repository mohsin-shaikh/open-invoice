import { toast } from "@ui-sdk/react/toast"
import { useStore } from "../../db/hooks"
import { archiveParty, type PartyDetails } from "../../db/repos/parties"
import { undoToast } from "../fields"

/** Archives a party that isn't, with Undo, and restores one that is. */
export function useArchive(party: PartyDetails) {
  const store = useStore()
  const archived = Boolean(party.archived_at)
  const set = (on: boolean) => store.write((db, actor) => archiveParty(db, party.id, actor, on))
  const toggle = () =>
    set(!archived).then(
      () => {
        if (archived) toast(`Restored ${party.name}`)
        else undoToast(`Archived ${party.name}`, () => set(false))
      },
      (error: unknown) => {
        console.error(error)
        toast(`Couldn't ${archived ? "restore" : "archive"} ${party.name}`)
      },
    )
  return { archived, toggle }
}
