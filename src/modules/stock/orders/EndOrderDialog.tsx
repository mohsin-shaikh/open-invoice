import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { useStore } from "../../../db/hooks"
import {
  closePurchaseOrder,
  voidDocument,
  type DocumentDetails,
} from "../../../db/repos/documents"
import type { OrderLine } from "../../../db/repos/purchases"

export type Ending = "close" | "void"

const ENDINGS = {
  close: {
    run: closePurchaseOrder,
    done: "Closed",
    verb: "Close",
    text: "What hasn't arrived isn't coming. This is final: nothing more can be received on it.",
    button: "Close order",
  },
  void: {
    run: voidDocument,
    done: "Voided",
    verb: "Void",
    text: "It stays in your records marked void. This can't be undone.",
    button: "Void order",
  },
}

/** Asks before an order is closed or voided. It can't be voided while a delivery stands. */
export function EndOrderDialog({
  document: order,
  lines,
  received,
  ending,
  deliveries,
  onClose,
}: {
  document: DocumentDetails
  lines: readonly OrderLine[]
  /** Whether a delivery hasn't been undone. */
  received: boolean
  /** Null when closed. */
  ending: Ending | null
  /** The id of the heading over the deliveries. */
  deliveries: string
  onClose: () => void
}) {
  const store = useStore()
  const next = useRef<"done" | "deliveries" | null>(null)
  // Kept while the dialog closes, so it doesn't empty as it goes.
  const [last, setLast] = useState<Ending>("void")
  if (ending && ending !== last) setLast(ending)
  const kind = ending ?? last
  const shown = ENDINGS[kind]
  const name = order.number!
  const blocked = kind === "void" && received
  const coming = kind === "close" ? lines.filter((line) => line.left !== "0") : []

  const confirm = () => {
    next.current = "done"
    void store
      .write((db, actor) => shown.run(db, order.id, actor))
      .then(
        () => toast(`${shown.done} ${name}`),
        (error: unknown) => {
          console.error(error)
          toast(`Couldn't ${shown.verb.toLowerCase()} ${name}`)
        },
      )
  }

  return (
    <AlertDialog
      open={ending !== null}
      onOpenChange={(open, details) => {
        if (open) return
        if (details.returnValue === "end") confirm()
        if (details.returnValue === "deliveries") next.current = "deliveries"
        onClose()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        finalFocus={() => {
          const then = next.current
          next.current = null
          if (then === "deliveries") return document.getElementById(deliveries)
          // The button that asked goes once it's done.
          const opener = !then && document.getElementById(`nx-order-${kind}`)
          return opener || document.querySelector<HTMLElement>("h1")
        }}
      >
        <AlertDialogTitle>
          {blocked ? `${name} can't be voided yet` : `${shown.verb} ${name}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {blocked ? "Some of it has been received. Undo each delivery first." : shown.text}
        </AlertDialogDescription>
        {coming.length > 0 && (
          <>
            <p>Not coming:</p>
            <ul className="nx-issue-problems">
              {coming.map((line) => (
                <li key={line.line_id}>
                  {line.left} {line.name}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{blocked ? "Cancel" : "Keep it"}</AlertDialogClose>
          {blocked ? (
            <AlertDialogClose value="deliveries">See deliveries</AlertDialogClose>
          ) : (
            <AlertDialogClose value="end" data-agent-confirm={`${shown.verb}s ${name} for good`}>
              {shown.button}
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
