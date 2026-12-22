import type { RouteObject } from "react-router"
import { NewPaymentPage } from "./NewPaymentPage"
import { PaymentPage } from "./PaymentPage"
import { PaymentsPage } from "./PaymentsPage"
import "./payments.css"

export const routes: RouteObject[] = [
  { path: "payments", element: <PaymentsPage /> },
  { path: "payments/new", element: <NewPaymentPage /> },
  { path: "payments/:id", element: <PaymentPage /> },
]
