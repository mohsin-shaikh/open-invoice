import { createContext, use } from "react"
import type { Client } from "../clients/client"
import type { Invoice, Payment } from "../invoices/invoice"
import type { Recurring } from "../invoices/recurring"
import type { SaveStatus } from "./connection"
import type { ClientSummary } from "./db"

export type Store = {
  fileName: string
  status: SaveStatus
  invoices: Invoice[]
  clients: ClientSummary[]
  payments: Map<string, Payment[]>
  recurring: Recurring[]
  getInvoice(id: string): Invoice | null
  paymentsFor(invoiceId: string): Payment[]
  draftInvoice(): Invoice
  saveInvoice(invoice: Invoice): Promise<boolean>
  removeInvoice(id: string): Promise<boolean>
  addPayment(invoiceId: string, payment: Payment): Promise<boolean>
  removePayment(invoiceId: string, paymentId: string): Promise<boolean>
  saveRecurring(schedule: Recurring): Promise<boolean>
  removeRecurring(id: string): Promise<boolean>
  saveClient(client: Client): Promise<boolean>
  removeClient(id: string): Promise<boolean>
  close(): Promise<void>
}

export const StoreContext = createContext<Store | null>(null)

export const useOptionalStore = () => use(StoreContext)

export function useStore() {
  const store = use(StoreContext)
  if (!store) throw new Error("useStore needs a StoreProvider")
  return store
}

// Change file goes through the router, so a page with unsaved changes can ask first.
export const closeFileState = { closeFile: true }
