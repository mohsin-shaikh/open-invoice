import "./offline/timing.ts"
import "./agent/agent"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@ui-sdk/core/web.css"
import "./styles/global.css"
import "./styles/app.css"
import { AppRoot } from "./app/AppRoot.tsx"
import { registerServiceWorker } from "./offline/register.ts"

registerServiceWorker()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
)
