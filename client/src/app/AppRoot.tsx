import { Preferences } from "@ui-sdk/react/preferences"
import { lazy, Suspense, useState } from "react"
import { createBrowserRouter, RouterProvider } from "react-router"
import { colorScheme } from "../theme/colorScheme"
import { App } from "./App"

// Dev only: automated browsers can't use file pickers.
const DevApp = import.meta.env.DEV ? lazy(() => import("./DevApp")) : null

export function AppRoute() {
  // Read once: links within the app drop the query.
  const [dev] = useState(() => new URLSearchParams(window.location.search).get("file") === "browser")
  if (!DevApp || !dev) return <App />
  return (
    <Suspense>
      <DevApp />
    </Suspense>
  )
}

// The app matches its own routes, since they depend on which modules are on.
const routes = [{ path: "*", element: <AppRoute /> }]

export function AppRoot() {
  const [router] = useState(() => createBrowserRouter(routes))
  return (
    <Preferences preferences={[colorScheme]}>
      <RouterProvider router={router} />
    </Preferences>
  )
}
