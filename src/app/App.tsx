import { Preferences } from "@ui-sdk/react/preferences"
import { lazy, Suspense, useState } from "react"
import { createBrowserRouter, RouterProvider } from "react-router"
import { ClientList } from "../clients/pages/ClientList"
import { CreateClient } from "../clients/pages/CreateClient"
import { EditClient } from "../clients/pages/EditClient"
import { Dashboard } from "../dashboard/Dashboard"
import { colorScheme } from "../theme/colorScheme"
import { CreateInvoice } from "../invoices/pages/CreateInvoice"
import { EditInvoice } from "../invoices/pages/EditInvoice"
import { ViewInvoice } from "../invoices/pages/ViewInvoice"
import { CopyInvoice } from "../invoices/pages/CopyInvoice"
import { InvoiceList } from "../invoices/pages/InvoiceList"
import { RecurringInvoices } from "../invoices/pages/RecurringInvoices"
import { NotFound, Root } from "./Root"

// The rewrite, until it replaces the pages below. Loaded only when visited.
const NextRoute = lazy(() => import("../next/NextRoute"))

const routes = [
  {
    path: "next/*",
    element: (
      <Suspense>
        <NextRoute />
      </Suspense>
    ),
  },
  {
    element: <Root />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "invoices", element: <InvoiceList /> },
      { path: "invoices/recurring", element: <RecurringInvoices /> },
      { path: "invoices/new", element: <CreateInvoice /> },
      { path: "invoices/:id/copy", element: <CopyInvoice /> },
      { path: "invoices/:id", element: <EditInvoice /> },
      { path: "invoices/:id/view", element: <ViewInvoice /> },
      { path: "clients", element: <ClientList /> },
      { path: "clients/new", element: <CreateClient /> },
      { path: "clients/:id", element: <EditClient /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]

function App() {
  const [router] = useState(() => createBrowserRouter(routes))
  return (
    <Preferences preferences={[colorScheme]}>
      <RouterProvider router={router} />
    </Preferences>
  )
}

export default App
