import { toast } from "@ui-sdk/react/toast"

export function undoToast(message: string, undo: () => unknown) {
  return toast(message, {
    duration: 10_000,
    action: {
      label: "Undo",
      onAction: () => {
        Promise.resolve()
          .then(undo)
          .catch((error: unknown) => {
            console.error(error)
            toast("Couldn't undo that")
          })
      },
    },
  })
}
