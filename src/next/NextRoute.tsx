import { lazy, Suspense, useState } from "react"
import { NextApp } from "./NextApp"

// Dev only: automated browsers can't use file pickers.
const DevApp = import.meta.env.DEV ? lazy(() => import("./DevApp")) : null

export default function NextRoute() {
  // Read once: links within the app drop the query.
  const [dev] = useState(() => new URLSearchParams(window.location.search).get("file") === "browser")
  if (!DevApp || !dev) return <NextApp />
  return (
    <Suspense>
      <DevApp />
    </Suspense>
  )
}
