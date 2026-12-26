import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast"
import { lazy, Suspense, useState } from "react"
import { useLocation, useNavigate, useRoutes } from "react-router"
import { AgentApproval } from "../agent/AgentApproval"
import { CloudSyncRunner } from "../cloud/CloudSyncRunner"
import { assistantShown } from "../assistant/flag"
import type { CommandSection } from "../core/CommandMenu"
import { ErrorBoundary } from "../core/ErrorBoundary"
import { FileStatus } from "../core/FileStatus"
import { routes as billingRoutes } from "../core/billing"
import { routes as clientRoutes } from "../core/clients"
import { routes as creditRoutes } from "../core/credits"
import { routes as homeRoutes } from "../core/home"
import { routes as invoiceRoutes } from "../core/invoices"
import { routes as itemRoutes } from "../core/items"
import { appRoutes, href, ModulesContext, navItems, type AppModule } from "../core/modules"
import { routes as paymentRoutes } from "../core/payments"
import { ConnectScreen } from "../core/screens/ConnectScreen"
import { ModuleOffPage, NotFoundPage } from "../core/screens/pages"
import { routes as reportRoutes } from "../core/reports"
import { showSaveFailure, useSaveFailureToast } from "../core/saveFailure"
import { routes as settingsRoutes } from "../core/settings"
import { routes as statementRoutes } from "../core/statements"
import { SetupPage } from "../core/settings/SetupPage"
import { Shell } from "../core/Shell"
import { books as defaultBooks, type Books } from "../db/connect"
import { useQuery, useStore } from "../db/hooks"
import { downloadBooks } from "../db/downloadBooks"
import { modulesQuery, organizationQuery } from "../db/repos/settings"
import type { Store } from "../db/store"
import { StoreProvider } from "../db/StoreProvider"
import { modules as allModules } from "../modules"
import { SidebarTimer, StartTimerDialog, TopbarTimer } from "../modules/time/Timer"
import "../styles/shell.css"
import { DueDraftsCreator } from "./DueDrafts"
import { findRecords } from "./findRecords"

const AssistantPanel = lazy(() => import("../assistant/AssistantPanel"))

const coreRoutes = [
  ...homeRoutes,
  ...invoiceRoutes,
  ...billingRoutes,
  ...paymentRoutes,
  ...creditRoutes,
  ...statementRoutes,
  ...clientRoutes,
  ...itemRoutes,
  ...settingsRoutes,
  ...reportRoutes,
]

type WorkspaceProps = { modules: readonly AppModule[]; onClosed: () => void }

function Workspace({ modules, onClosed }: WorkspaceProps) {
  const store = useStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [closeFailed, setCloseFailed] = useState(false)
  const { data, error } = useQuery(modulesQuery)
  const enabled = data ?? (error ? [] : undefined)
  const nav = navItems(modules, enabled ?? [])
  const timeOn = enabled?.includes("time")
  const [starting, setStarting] = useState(false)
  useSaveFailureToast()

  const organization = useQuery(organizationQuery)
  const unnamed = organization.data?.name.trim() === ""
  const [settingUp, setSettingUp] = useState(false)
  // Setup stays up until it has moved to the first invoice, so no other page shows in between.
  if (unnamed && !settingUp) setSettingUp(true)
  if (settingUp && !unnamed && pathname === href("invoices/new")) setSettingUp(false)

  const off = modules
    .filter((module) => !enabled?.includes(module.id))
    .flatMap((module) =>
      module.routes.map((route) => ({
        path: `${route.path}/*`,
        element: <ModuleOffPage name={module.name} />,
      })),
    )
  const page = useRoutes([
    ...appRoutes(modules, enabled ?? [], coreRoutes),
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

  const go = (id: string, label: string, path: string) => ({
    id,
    label,
    run: () => void navigate(href(path)),
  })
  const commands: CommandSection[] = [
    {
      label: "Actions",
      commands: [
        go("new-invoice", "New invoice", "invoices/new"),
        go("record-payment", "Record payment", "payments/new"),
        ...(enabled?.includes("quotes") ? [go("new-quote", "New quote", "quotes/new")] : []),
        ...(enabled?.includes("recurring")
          ? [go("new-recurring", "New recurring invoice", "recurring/new")]
          : []),
        ...(timeOn
          ? [{ id: "start-timer", label: "Start timer", run: () => setStarting(true) }]
          : []),
        ...(enabled?.includes("expenses")
          ? [go("new-expense", "New expense", "expenses/new")]
          : []),
        ...(timeOn || enabled?.includes("expenses") ? [go("bill-work", "Bill work", "bill")] : []),
        ...(enabled?.includes("stock")
          ? [
              go("new-sales-receipt", "New sales receipt", "sales-receipts/new"),
              go("new-purchase-order", "New purchase order", "purchase-orders/new"),
              go("count-stock", "Count stock", "stock/count"),
              go("add-supplier", "Add supplier", "suppliers/new"),
            ]
          : []),
      ],
    },
    {
      label: "Go to",
      commands: [
        ...nav.map((item) => go(`go:${item.id}`, item.label, item.path)),
        go("go:credit-notes", "Credit notes", "credit-notes"),
      ],
    },
    {
      label: "Clients and documents",
      commands: [],
      search: async (text) => {
        const records = await store.query(findRecords(text))
        return records.map(({ id, label, hint, path }) => ({ ...go(id, label, path), hint }))
      },
    },
    {
      label: "File",
      commands: [
        {
          id: "download",
          label: "Download a copy",
          run: () => void downloadBooks(store),
        },
        { id: "close", label: "Close file", run: () => void close() },
      ],
    },
  ]

  if (!organization.data && !organization.error) return null
  if (unnamed || settingUp) {
    return (
      <ErrorBoundary>
        {enabled && <SetupPage modules={modules} enabled={enabled} onClose={() => void close()} />}
      </ErrorBoundary>
    )
  }

  return (
    <Shell
      nav={nav}
      commands={commands}
      footer={<FileStatus closeFailed={closeFailed} onClose={() => void close()} />}
      timer={
        timeOn
          ? (closeMenu) => (
              <SidebarTimer
                onStart={() => {
                  closeMenu()
                  setStarting(true)
                }}
              />
            )
          : undefined
      }
      topbar={timeOn && <TopbarTimer />}
    >
      <ModulesContext value={modules}>
        <ErrorBoundary key={pathname}>{enabled && page}</ErrorBoundary>
        <DueDraftsCreator />
        {timeOn && <StartTimerDialog open={starting} onClose={() => setStarting(false)} />}
      </ModulesContext>
    </Shell>
  )
}

// An open database outlives the route, so coming back to it doesn't find the file locked by itself.
const sessions = new WeakMap<Books, Store>()

export type AppProps = {
  books?: Books
  modules?: readonly AppModule[]
  /** Told of each database as it opens, and of null when it closes. */
  onStore?: (store: Store | null) => void
}

export function App({ books = defaultBooks, modules = allModules, onStore }: AppProps) {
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
          <CloudSyncRunner />
          {assistantShown() && (
            // The books stay usable if the assistant's script can't be loaded.
            <ErrorBoundary fallback={null}>
              <Suspense>
                <AssistantPanel />
              </Suspense>
            </ErrorBoundary>
          )}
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
