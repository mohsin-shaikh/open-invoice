import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { askPerson, type AgentRequest } from "./askPerson"

function AgentApproval() {
  return (
    <AlertDialog controller={askPerson.controller}>
      <AlertDialogBackdrop />
      <AlertDialogContent<AgentRequest> data-agent-hidden>
        {(state) => (
          <>
            <AlertDialogTitle>Allow the assistant to do this?</AlertDialogTitle>
            <AlertDialogDescription>{state.payload?.action}.</AlertDialogDescription>
            <div className="dialog-actions">
              <AlertDialogClose>Don't allow</AlertDialogClose>
              <AlertDialogClose value="confirm">Allow</AlertDialogClose>
            </div>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

export { AgentApproval }
