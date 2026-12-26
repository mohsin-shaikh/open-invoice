import type { RouteObject } from "react-router"
import { AssistantSettings } from "./AssistantSettings"
import { BusinessSettings } from "./BusinessSettings"
import { CloudSettings } from "./CloudSettings"
import { FilesSettings } from "./FilesSettings"
import { ImportSettings } from "./ImportSettings"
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
  { path: "settings/files", element: <FilesSettings /> },
  { path: "settings/import", element: <ImportSettings /> },
  { path: "settings/assistant", element: <AssistantSettings /> },
  { path: "settings/cloud", element: <CloudSettings /> },
]
