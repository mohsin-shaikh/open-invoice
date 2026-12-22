import type { RouteObject } from "react-router"
import { EditPurchaseOrderPage, NewPurchaseOrderPage } from "../../../core/invoices/EditorPage"
import { PrintPage } from "../../../core/invoices/PrintPage"
import { OrderPage } from "./OrderPage"
import { OrdersPage } from "./OrdersPage"
import "../../../core/invoices/invoices.css"
import "../../../core/payments/payments.css"
import "./orders.css"

export const routes: RouteObject[] = [
  {
    path: "purchase-orders",
    children: [
      { index: true, element: <OrdersPage /> },
      { path: "new", element: <NewPurchaseOrderPage /> },
      { path: ":id", element: <OrderPage /> },
      { path: ":id/edit", element: <EditPurchaseOrderPage /> },
      { path: ":id/print", element: <PrintPage type="purchase_order" /> },
    ],
  },
]
