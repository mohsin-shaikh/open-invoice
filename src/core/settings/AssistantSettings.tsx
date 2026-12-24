import { lazy, Suspense } from "react"
import { useHeadingFocus } from "../useHeadingFocus"
import { SettingsFrame } from "./SettingsFrame"

// Loaded when visited, so the app's first script doesn't carry the assistant.
const AssistantOptions = lazy(() => import("../../assistant/AssistantOptions"))

export function AssistantSettings() {
  const heading = useHeadingFocus()
  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Settings
          </h1>
        </div>
        {/* No agent or model may turn on Online, read the code or change these. */}
        <section className="nx-section" aria-labelledby="nx-assistant" data-agent-hidden>
          <h2 id="nx-assistant">Assistant</h2>
          <Suspense>
            <AssistantOptions />
          </Suspense>
        </section>
      </div>
    </SettingsFrame>
  )
}
