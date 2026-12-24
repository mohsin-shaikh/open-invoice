import { Button } from "@ui-sdk/react/button"
import { Toast, ToastClose, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/react/toast"
import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { Link, Outlet, useLocation, useNavigate } from "react-router"
import { AgentApproval } from "../agent/AgentApproval"
import { assistantEnabled } from "../assistant/flag"
import { ConnectScreen } from "../storage/ConnectScreen"
import type { Connection } from "../storage/connection"
import { StoreProvider } from "../storage/StoreProvider"
import { closeFileState, useStore } from "../storage/store"
import { NavBar } from "./NavBar"

// Dev-only on-device assistant; production builds leave it out.
const AssistantPanel = import.meta.env.DEV ? lazy(() => import("../assistant/AssistantPanel")) : null

// Runs once the router has left the page, so unsaved changes were asked about first.
function CloseFileOnRequest() {
  const store = useStore()
  const location = useLocation()
  const navigate = useNavigate()
  const requested = (location.state as typeof closeFileState | null)?.closeFile

  useEffect(() => {
    if (!requested) return
    navigate(location.pathname, { replace: true, state: null })
    store.close()
  }, [requested, store, navigate, location.pathname])

  return null
}

function Root() {
  const [connection, setConnection] = useState<Connection | null>(null)
  const [closedOnce, setClosedOnce] = useState(false)
  const onConnect = useCallback((next: Connection) => setConnection(next), [])
  const onClose = useCallback(() => {
    setClosedOnce(true)
    setConnection(null)
  }, [])

  return (
    <div className="app">
      {connection ? (
        <StoreProvider connection={connection} onClose={onClose}>
          <NavBar />
          <CloseFileOnRequest />
          <main className="page">
            <Outlet />
          </main>
          {/* Outside the routed page, so changing pages never unmounts the chat. */}
          {AssistantPanel && assistantEnabled() && (
            <Suspense>
              <AssistantPanel />
            </Suspense>
          )}
        </StoreProvider>
      ) : (
        <>
          <NavBar />
          <main className="page">
            <ConnectScreen reopenOnLoad={!closedOnce} onConnect={onConnect} />
          </main>
        </>
      )}
      <AgentApproval />
      <ToastRegion>
        {() => (
          <Toast>
            <ToastTitle />
            <ToastDescription />
            <ToastClose aria-label="Dismiss" />
          </Toast>
        )}
      </ToastRegion>
    </div>
  )
}

function NotFound() {
  return (
    <section className="section empty">
      <h2>Page not found</h2>
      <Button render={<Link to="/invoices" />}>Back to invoices</Button>
    </section>
  )
}

export { NotFound, Root }
