import type { RouteObject } from "react-router"
import { EditItemPage, NewItemPage } from "./ItemForm"
import { ItemsPage } from "./ItemsPage"

export const routes: RouteObject[] = [
  { path: "items", element: <ItemsPage /> },
  { path: "items/new", element: <NewItemPage /> },
  { path: "items/:id/edit", element: <EditItemPage /> },
]
