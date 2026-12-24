import { toast } from "@ui-sdk/react/toast"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { Client } from "../clients/client"
import {
  allInvoices,
  allPayments,
  deleteClient,
  deleteInvoice,
  deletePayment,
  deleteRecurring,
  getInvoice,
  listClients,
  listRecurring,
  putClient,
  putInvoice,
  putPayment,
  putRecurring,
} from "./db"
import { blankInvoice, nextNumber, type Payment } from "../invoices/invoice"
import { createWriter, type Connection, type SaveStatus } from "./connection"
import { StoreContext, type Store } from "./store"

type Props = {
  connection: Connection
  onClose: () => void
  children: ReactNode
}

function StoreProvider({ connection, onClose, children }: Props) {
  const { db, file } = connection
  const [status, setStatus] = useState<SaveStatus>("saved")
  const [invoices, setInvoices] = useState(() => allInvoices(db))
  const [payments, setPayments] = useState(() => allPayments(db))
  const [recurring, setRecurring] = useState(() => listRecurring(db))
  const [clients, setClients] = useState(() => listClients(db))
  const [writer] = useState(() =>
    createWriter(connection, (next, error) => {
      setStatus(next)
      if (next === "failed") {
        toast(`Couldn't save to ${file.name}`, {
          description: error instanceof Error ? error.message : String(error),
        })
      }
    }),
  )

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (writer.busy) event.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [writer])

  const store = useMemo<Store>(() => {
    const change = (run: () => void) => {
      run()
      setInvoices(allInvoices(db))
      setClients(listClients(db))
      setPayments(allPayments(db))
      setRecurring(listRecurring(db))
      return writer.write()
    }
    const byInvoice = (map: Map<string, Payment[]>) => (id: string) => map.get(id) ?? []
    return {
      fileName: file.name,
      status,
      invoices,
      clients,
      payments,
      recurring,
      getInvoice: (id) => getInvoice(db, id),
      paymentsFor: byInvoice(payments),
      draftInvoice() {
        const [latest] = invoices
        return blankInvoice({
          number: nextNumber(invoices.map((invoice) => invoice.number)),
          ...(latest && {
            currency: latest.currency,
            fromName: latest.fromName,
            fromEmail: latest.fromEmail,
            fromAddress: latest.fromAddress,
            taxRate: latest.taxRate,
          }),
        })
      },
      saveInvoice: (invoice) => change(() => putInvoice(db, invoice)),
      removeInvoice: (id) => change(() => deleteInvoice(db, id)),
      addPayment: (invoiceId, payment) => change(() => putPayment(db, invoiceId, payment)),
      removePayment: (_invoiceId, paymentId) => change(() => deletePayment(db, paymentId)),
      saveRecurring: (schedule) => change(() => putRecurring(db, schedule)),
      removeRecurring: (id) => change(() => deleteRecurring(db, id)),
      saveClient: (client: Client) => change(() => putClient(db, client)),
      removeClient: (id) => change(() => deleteClient(db, id)),
      async close() {
        if (!(await writer.idle())) return
        db.close()
        onClose()
      },
    }
  }, [db, file, status, writer, onClose, invoices, clients, payments, recurring])

  return <StoreContext value={store}>{children}</StoreContext>
}

export { StoreProvider }
