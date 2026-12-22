import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast"
import { useState } from "react"
import { useLocation, useNavigate, useRoutes } from "react-router"
import { AgentApproval } from "../agent/AgentApproval"
import type { CommandSection } from "../core/CommandMenu"
import { ErrorBoundary } from "../core/ErrorBoundary"
import { FileStatus } from "../core/FileStatus"
import { appRoutes, href, navItems, type AppModule } from "../core/modules"
import { ConnectScreen } from "../core/screens/ConnectScreen"
import { ClientsPage, InvoicesPage, ItemsPage } from "../core/screens/lists"
import { HomePage, ModuleOffPage, NotFoundPage, ReportsPage } from "../core/screens/pages"
import { SettingsPage } from "../core/screens/SettingsPage"
import { showSaveFailure, useSaveFailureToast } from "../core/saveFailure"
import { Shell } from "../core/Shell"
import { books as pickedBooks, type Books } from "../db/connect"
import { useQuery, useStore } from "../db/hooks"
import { modulesQuery } from "../db/repos/settings"
import type { Store } from "../db/store"
import { StoreProvider } from "../db/StoreProvider"
import { modules as allModules } from "../modules"
import "../styles/next.css"

type WorkspaceProps = { modules: readonly AppModule[]; onClosed: () => void }

function Workspace({ modules, onClosed }: WorkspaceProps) {
  const store = useStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [closeFailed, setCloseFailed] = useState(false)
  const { data, error } = useQuery(modulesQuery)
  const enabled = data ?? (error ? [] : undefined)
  const nav = navItems(modules, enabled ?? [])
  useSaveFailureToast()

  const core = [
    { index: true, element: <HomePage /> },
    { path: "invoices", element: <InvoicesPage /> },
    { path: "clients", element: <ClientsPage /> },
    { path: "items", element: <ItemsPage /> },
    { path: "reports", element: <ReportsPage /> },
    { path: "settings", element: <SettingsPage modules={modules} /> },
  ]
  const off = modules
    .filter((module) => !enabled?.includes(module.id))
    .flatMap((module) =>
      module.routes.map((route) => ({
        path: `${route.path}/*`,
        element: <ModuleOffPage name={module.name} />,
      })),
    )
  const page = useRoutes([
    ...appRoutes(modules, enabled ?? [], core),
    ...off,
    { path: "*", element: <NotFoundPage /> },
  ])

  const close = async () => {
    setCloseFailed(false)
    if (await store.close()) return onClosed()
    setCloseFailed(true)
    showSaveFailure(
      store,
      `Couldn't close ${store.fileName}`,
      "The latest changes couldn't be saved, so the file is still open.",
    )
  }

  const commands: CommandSection[] = [
    {
      label: "Go to",
      commands: nav.map((item) => ({
        id: `go:${item.id}`,
        label: item.label,
        run: () => void navigate(href(item.path)),
      })),
    },
    {
      label: "File",
      commands: [{ id: "close", label: "Close file", run: () => void close() }],
    },
  ]

  return (
    <Shell
      nav={nav}
      commands={commands}
      footer={<FileStatus closeFailed={closeFailed} onClose={() => void close()} />}
    >
      <ErrorBoundary key={pathname}>{enabled && page}</ErrorBoundary>
    </Shell>
  )
}

// An open database outlives the route, so coming back to it doesn't find the file locked by itself.
const sessions = new WeakMap<Books, Store>()

export type NextAppProps = {
  books?: Books
  modules?: readonly AppModule[]
  /** Told of each database as it opens, and of null when it closes. */
  onStore?: (store: Store | null) => void
}

export function NextApp({ books = pickedBooks, modules = allModules, onStore }: NextAppProps) {
  const [store, setStore] = useState(() => sessions.get(books) ?? null)
  const [closedOnce, setClosedOnce] = useState(false)

  const connected = (next: Store) => {
    sessions.set(books, next)
    setStore(next)
    onStore?.(next)
  }
  const closed = () => {
    sessions.delete(books)
    setStore(null)
    setClosedOnce(true)
    onStore?.(null)
  }

  return (
    <>
      {store ? (
        <StoreProvider store={store}>
          <Workspace modules={modules} onClosed={closed} />
        </StoreProvider>
      ) : (
        <ConnectScreen books={books} reopenOnLoad={!closedOnce} onConnect={connected} />
      )}
      <AgentApproval />
      <ToastRegion>
        {(item) => (
          <Toast className="nx-toast">
            <ToastTitle />
            <ToastDescription />
            {item.action && <ToastAction />}
            <ToastClose aria-label="Dismiss" />
          </Toast>
        )}
      </ToastRegion>
    </>
  )
}
