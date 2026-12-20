import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import type { ReactNode } from "react"
import { RowLabel } from "./RowLabel"

type Props = {
  trigger: string
  triggerContext?: string
  title: string
  description: ReactNode
  confirm: string
  onDelete: () => void
}

function DeleteDialog({ trigger, triggerContext, title, description, confirm, onDelete }: Props) {
  return (
    <AlertDialog
      onOpenChange={(open, details) => {
        if (!open && details.returnValue === "confirm") onDelete()
      }}
    >
      <AlertDialogTrigger>
        {triggerContext ? <RowLabel text={trigger} context={triggerContext} /> : trigger}
      </AlertDialogTrigger>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        <div className="dialog-actions">
          <AlertDialogClose>Keep it</AlertDialogClose>
          <AlertDialogClose value="confirm" data-agent-confirm={confirm}>
            Delete
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export { DeleteDialog }
