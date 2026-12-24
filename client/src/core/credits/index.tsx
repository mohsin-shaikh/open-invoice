import type { RouteObject } from "react-router"
import { EditCreditNotePage, NewCreditNotePage } from "../invoices/EditorPage"
import { PrintPage } from "../invoices/PrintPage"
import { CreditNotePage } from "./CreditNotePage"
import { CreditNotesPage } from "./CreditNotesPage"
import "../invoices/invoices.css"

export const routes: RouteObject[] = [
  { path: "credit-notes", element: <CreditNotesPage /> },
  { path: "credit-notes/new", element: <NewCreditNotePage /> },
  { path: "credit-notes/:id", element: <CreditNotePage /> },
  { path: "credit-notes/:id/edit", element: <EditCreditNotePage /> },
  { path: "credit-notes/:id/print", element: <PrintPage type="credit_note" /> },
]
