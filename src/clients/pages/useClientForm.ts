import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { useLeaveGuard } from "../../shared/useLeaveGuard"
import { useStore } from "../../storage/store"
import type { Client } from "../client"

export function useClientForm(start: Client) {
  const store = useStore()
  const [saved, setSaved] = useState(start)
  const [client, setClient] = useState(start)
  const guard = useLeaveGuard(client !== saved, client.name || "this client")

  const save = async () => {
    const next = { ...client, name: client.name.trim() }
    const taken = store.clients.some(
      (other) => other.id !== next.id && other.name.toLowerCase() === next.name.toLowerCase(),
    )
    if (taken) {
      toast(`You already have a client called ${next.name}`, {
        description: "Give this client another name, or edit the one you have.",
      })
      return false
    }
    if (!(await store.saveClient(next))) return false
    setClient(next)
    setSaved(next)
    return true
  }

  return { store, saved, client, setClient, dirty: client !== saved, save, guard }
}
