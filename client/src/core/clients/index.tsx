import type { RouteObject } from "react-router"
import { EditClientPage, EditSupplierPage, NewClientPage, NewSupplierPage } from "./ClientForm"
import { ClientPage } from "./ClientPage"
import { ClientsPage, SuppliersPage } from "./ClientsPage"
import { SupplierPage } from "./SupplierPage"
import "./clients.css"

export const routes: RouteObject[] = [
  { path: "clients", element: <ClientsPage /> },
  { path: "clients/new", element: <NewClientPage /> },
  { path: "clients/:id", element: <ClientPage /> },
  { path: "clients/:id/edit", element: <EditClientPage /> },
  { path: "suppliers", element: <SuppliersPage /> },
  { path: "suppliers/new", element: <NewSupplierPage /> },
  { path: "suppliers/:id", element: <SupplierPage /> },
  { path: "suppliers/:id/edit", element: <EditSupplierPage /> },
]
