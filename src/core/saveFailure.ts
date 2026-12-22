import { toast } from "@ui-sdk/react/toast"
import { useEffect } from "react"
import { useStore } from "../db/hooks"
import type { Store } from "../db/store"

const id = "save-failed"

/** Shows the one toast about unsaved changes, or rewrites it if it's already up. */
export function showSaveFailure(store: Store, title: string, description: string) {
  toast.error(title, {
    id,
    description,
    duration: Infinity,
    action: {
      label: "Retry save",
      // Rejecting keeps the toast open.
      onAction: async () => {
        if (!(await store.flush())) throw new Error("The file still couldn't be saved")
      },
    },
  })
}

/** One toast per failure: retries and later writes stay quiet until a save succeeds. */
export function useSaveFailureToast() {
  const store = useStore()

  useEffect(() => {
    let failing = false
    const check = () => {
      const status = store.saveStatus.get()
      if (status === "failed" && !failing) {
        failing = true
        showSaveFailure(
          store,
          `Couldn't save ${store.fileName}`,
          "Your latest changes aren't in the file yet.",
        )
      } else if (status === "saved") {
        failing = false
        toast.dismiss(id)
      }
    }
    check()
    const stop = store.saveStatus.subscribe(check)
    return () => {
      stop()
      toast.dismiss(id)
    }
  }, [store])
}
