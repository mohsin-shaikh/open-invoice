import { useEffect } from "react"
import { useStore } from "../db/hooks.ts"
import { syncFor } from "./sync.ts"

/** Syncs for as long as the books are open. */
export function CloudSyncRunner() {
  const store = useStore()
  useEffect(() => syncFor(store).start(), [store])
  return null
}
