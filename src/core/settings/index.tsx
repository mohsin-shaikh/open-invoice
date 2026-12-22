import type { RouteObject } from "react-router"
import { BusinessSettings } from "./BusinessSettings"
import { InvoiceSettings } from "./InvoiceSettings"
import { ModulesSettings } from "./ModulesSettings"
import { NumberingSettings } from "./NumberingSettings"
import { TaxSettings } from "./TaxSettings"
import "./settings.css"

export const routes: RouteObject[] = [
  { path: "settings", element: <BusinessSettings /> },
  { path: "settings/business", element: <BusinessSettings /> },
  { path: "settings/invoices", element: <InvoiceSettings /> },
  { path: "settings/numbering", element: <NumberingSettings /> },
  { path: "settings/taxes", element: <TaxSettings /> },
  { path: "settings/modules", element: <ModulesSettings /> },
]
