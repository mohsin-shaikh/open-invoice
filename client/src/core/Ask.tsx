import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import { Button } from "@ui-sdk/react/button"

type Props = {
  /** The button that asks. */
  label: string
  title: string
  description: string
  action: string
  /** Said to the person when an agent presses the action. */
  agentConfirm: string
  disabled?: boolean
  onConfirm: () => void
}

/** A button that asks before it does something that can't be taken back. */
export function Ask({ label, title, description, action, agentConfirm, disabled, onConfirm }: Props) {
  return (
    <AlertDialog
      onOpenChange={(open, details) => {
        if (!open && details.returnValue === "yes") onConfirm()
      }}
    >
      <AlertDialogTrigger render={<Button />} disabled={disabled}>
        {label}
      </AlertDialogTrigger>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        <div className="nx-dialog-actions">
          <AlertDialogClose>Keep it</AlertDialogClose>
          <AlertDialogClose value="yes" data-agent-confirm={agentConfirm}>
            {action}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
