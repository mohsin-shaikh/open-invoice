import type { RouteObject } from "react-router"
import { AgingPage } from "./AgingPage"
import { ClientSalesPage } from "./ClientSalesPage"
import { ExportPage } from "./ExportPage"
import { ItemSalesPage } from "./ItemSalesPage"
import { ProfitPage } from "./ProfitPage"
import { RecordsPage } from "./RecordsPage"
import { ReportsPage } from "./ReportsPage"
import { StockValuePage } from "./StockValuePage"
import { TaxPage } from "./TaxPage"
import { TimeReportPage } from "./TimePage"
import { YearPage } from "./YearPage"
import "./reports.css"

export const routes: RouteObject[] = [
  { path: "reports", element: <ReportsPage /> },
  { path: "reports/profit", element: <ProfitPage /> },
  { path: "reports/aging", element: <AgingPage /> },
  { path: "reports/clients", element: <ClientSalesPage /> },
  { path: "reports/items", element: <ItemSalesPage /> },
  { path: "reports/time", element: <TimeReportPage /> },
  { path: "reports/stock", element: <StockValuePage /> },
  { path: "reports/tax", element: <TaxPage /> },
  { path: "reports/year-end", element: <YearPage /> },
  { path: "reports/export", element: <ExportPage /> },
  { path: "reports/records", element: <RecordsPage /> },
]
