// Tells the server the invoice was looked at: once, after two seconds on screen in all, so a mail scanner that
// only opens the link doesn't count. A hint, not proof. Nothing is stored in the browser.

import { useEffect } from "react"
import { invoicePath } from "./answer.ts"

export const VIEWED_AFTER = 2000

/** `token` is null until the invoice is on screen. `#preview` sends nothing, for the business's own look. */
export function useViewed(token: string | null) {
  useEffect(() => {
    if (!token || location.hash === "#preview") return
    let seen = 0
    let since: number | null = null
    let timer: number | undefined
    let sent = false

    const send = () => {
      sent = true
      void fetch(`${invoicePath(token)}/viewed`, { method: "POST", credentials: "omit", keepalive: true }).catch(
        () => {},
      )
    }
    const watch = () => {
      const visible = document.visibilityState === "visible"
      if (sent || visible === (since !== null)) return
      if (visible) {
        since = Date.now()
        timer = window.setTimeout(send, VIEWED_AFTER - seen)
      } else {
        seen += Date.now() - since!
        since = null
        window.clearTimeout(timer)
      }
    }

    watch()
    document.addEventListener("visibilitychange", watch)
    return () => {
      document.removeEventListener("visibilitychange", watch)
      window.clearTimeout(timer)
    }
  }, [token])
}
