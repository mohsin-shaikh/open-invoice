import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { blankClient } from "../../clients/client"
import type { Invoice } from "../invoice"
import { useStore } from "../../storage/store"
import { useLeaveGuard } from "../../shared/useLeaveGuard"

export function useInvoiceForm(start: Invoice) {
  const store = useStore()
  const [saved, setSaved] = useState(start)
  const [invoice, setInvoice] = useState(start)
  const guard = useLeaveGuard(invoice !== saved, `invoice ${invoice.number}`)

  const save = async () => {
    const taken = store.invoices.some(
      (other) => other.id !== invoice.id && other.number.trim() === invoice.number.trim(),
    )
    if (taken) {
      toast(`${invoice.number} is already used`, {
        description: "Give this invoice another number.",
      })
      return false
    }
    if (!(await store.saveInvoice(invoice))) return false
    setSaved(invoice)
    return true
  }

  const createClient = async (name: string) => {
    const existing = store.clients.find(
      (client) => client.name.toLowerCase() === name.toLowerCase(),
    )
    if (existing) return existing
    const client = blankClient({ name })
    if (!(await store.saveClient(client))) return null
    toast("Client added", { description: `${name} is saved in your clients.` })
    return client
  }

  return { store, saved, createClient, invoice, setInvoice, dirty: invoice !== saved, save, guard }
}
