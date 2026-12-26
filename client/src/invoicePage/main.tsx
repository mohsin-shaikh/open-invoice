// The page a client opens, at /i/<token>. It knows nothing about the books: nothing here may import the app,
// its database or ui-sdk (imports.test.ts follows them), and it registers no service worker.

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { InvoicePage } from "./InvoicePage.tsx"
import "./page.css"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <InvoicePage />
  </StrictMode>,
)
