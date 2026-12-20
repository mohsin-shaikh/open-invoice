import "./agent/agent"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@ui-sdk/core/web.css"
import "./styles/global.css"
import "./styles/app.css"
import App from "./app/App.tsx"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
