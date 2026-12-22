import type { RouteObject } from "react-router"
import { EditInvoicePage, NewInvoicePage } from "./EditorPage"
import { InvoicePage } from "./InvoicePage"
import { InvoicesPage } from "./InvoicesPage"
import { PrintPage } from "./PrintPage"
import "./invoices.css"

export const routes: RouteObject[] = [
  { path: "invoices", element: <InvoicesPage /> },
  { path: "invoices/new", element: <NewInvoicePage /> },
  { path: "invoices/:id", element: <InvoicePage /> },
  { path: "invoices/:id/edit", element: <EditInvoicePage /> },
  { path: "invoices/:id/print", element: <PrintPage /> },
]
