import { DeleteDialog } from "../../shared/DeleteDialog"
import type { ClientSummary } from "../../storage/db"

type Props = {
  client: ClientSummary
  inRow?: boolean
  onDelete: () => void
}

function DeleteClientDialog({ client, inRow, onDelete }: Props) {
  const count = client.invoiceCount
  return (
    <DeleteDialog
      trigger={inRow ? "Delete" : "Delete client"}
      triggerContext={inRow ? client.name : undefined}
      title={`Delete client ${client.name}?`}
      description={
        count
          ? `Its ${count} ${count === 1 ? "invoice keeps its" : "invoices keep their"} billing details, but won't be linked to a client any more.`
          : "No invoices are linked to it."
      }
      confirm={`Deletes client ${client.name}`}
      onDelete={onDelete}
    />
  )
}

export { DeleteClientDialog }
