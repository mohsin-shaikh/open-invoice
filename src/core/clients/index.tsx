import type { RouteObject } from "react-router"
import { EditClientPage, NewClientPage } from "./ClientForm"
import { ClientPage } from "./ClientPage"
import { ClientsPage } from "./ClientsPage"
import "./clients.css"

export const routes: RouteObject[] = [
  { path: "clients", element: <ClientsPage /> },
  { path: "clients/new", element: <NewClientPage /> },
  { path: "clients/:id", element: <ClientPage /> },
  { path: "clients/:id/edit", element: <EditClientPage /> },
]
