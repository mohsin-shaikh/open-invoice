import { useSyncExternalStore } from "react"
import { useStore } from "../db/hooks.ts"
import { syncFor } from "./sync.ts"

export function useCloudSync() {
  const sync = syncFor(useStore())
  return { sync, state: useSyncExternalStore(sync.subscribe, sync.getState) }
}
