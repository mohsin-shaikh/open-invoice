import type { RouteObject } from "react-router"
import { EditSalesReceiptPage, NewSalesReceiptPage } from "../../../core/invoices/EditorPage"
import { PrintPage } from "../../../core/invoices/PrintPage"
import { ReceiptPage } from "./ReceiptPage"
import { ReceiptsPage } from "./ReceiptsPage"
import "../../../core/invoices/invoices.css"
import "../../../core/payments/payments.css"

export const routes: RouteObject[] = [
  { path: "sales-receipts", element: <ReceiptsPage /> },
  { path: "sales-receipts/new", element: <NewSalesReceiptPage /> },
  { path: "sales-receipts/:id", element: <ReceiptPage /> },
  { path: "sales-receipts/:id/edit", element: <EditSalesReceiptPage /> },
  { path: "sales-receipts/:id/print", element: <PrintPage type="sales_receipt" /> },
]
