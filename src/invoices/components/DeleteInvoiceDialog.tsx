import { DeleteDialog } from "../../shared/DeleteDialog"
import type { Invoice } from "../invoice"

type Props = {
  invoice: Invoice
  fileName: string
  inRow?: boolean
  onDelete: () => void
}

function DeleteInvoiceDialog({ invoice, fileName, inRow, onDelete }: Props) {
  const lines = invoice.items.length
  return (
    <DeleteDialog
      trigger={inRow ? "Delete" : "Delete invoice"}
      triggerContext={inRow ? invoice.number : undefined}
      title={`Delete invoice ${invoice.number}?`}
      description={`It and its ${lines} line ${lines === 1 ? "item" : "items"} will be removed from ${fileName}. This can't be undone.`}
      confirm={`Deletes invoice ${invoice.number} from ${fileName}`}
      onDelete={onDelete}
    />
  )
}

export { DeleteInvoiceDialog }
