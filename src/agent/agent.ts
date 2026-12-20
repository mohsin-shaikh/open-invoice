import { createAgent, registerTools } from "@ui-sdk/react/agent"
import { askPerson } from "./askPerson"

if (import.meta.env.DEV) {
  await import("./relay")
}

export const agent = createAgent({
  allow: (step, { signal }) =>
    step.confirm ? askPerson({ action: step.confirm }, { signal }) : true,
})

// The bridge's own allow already asks the person, so WebMCP must not ask a second time.
const unregister = registerTools(agent, { allow: () => true })

if (import.meta.env.DEV) {
  Object.assign(window, { agent })
}

if (import.meta.hot) {
  import.meta.hot.dispose(unregister)
}
