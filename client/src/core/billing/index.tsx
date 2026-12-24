import type { RouteObject } from "react-router"
import { BillPage } from "./BillPage"
import "./billing.css"

export const routes: RouteObject[] = [{ path: "bill", element: <BillPage /> }]
