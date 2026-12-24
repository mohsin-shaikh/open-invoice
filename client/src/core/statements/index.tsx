import type { RouteObject } from "react-router"
import { StatementPage } from "./StatementPage"
import "./statements.css"

export const routes: RouteObject[] = [{ path: "clients/:id/statement", element: <StatementPage /> }]
