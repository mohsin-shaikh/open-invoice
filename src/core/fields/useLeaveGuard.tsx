import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { useRef } from "react"
import { useBeforeUnload, useBlocker } from "react-router"

/** Asks before leaving with unsaved changes. Render `dialog`, and call `allow` after saving. */
export function useLeaveGuard(dirty: boolean, what: string) {
  const allowed = useRef(false)
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !allowed.current && currentLocation.pathname !== nextLocation.pathname,
  )
  useBeforeUnload((event) => {
    if (dirty && !allowed.current) event.preventDefault()
  })

  const dialog = (
    <AlertDialog
      open={blocker.state === "blocked"}
      onOpenChange={(open, details) => {
        if (open || blocker.state !== "blocked") return
        if (details.returnValue === "leave") blocker.proceed()
        else blocker.reset()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
        <AlertDialogDescription>Your changes to {what} will be lost.</AlertDialogDescription>
        <div className="nx-dialog-actions">
          <AlertDialogClose>Stay</AlertDialogClose>
          <AlertDialogClose
            value="leave"
            data-agent-confirm={`Discards unsaved changes to ${what}`}
          >
            Leave
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )

  return {
    dialog,
    allow() {
      allowed.current = true
    },
  }
}
