// What Settings → Assistant holds. It reads and writes the setup, never the books.

import { useSyncExternalStore } from "react"
import { AssistantSetup } from "./AssistantSetup"
import { assistantSetup, type Setup } from "./setup"

export default function AssistantOptions({ setup = assistantSetup }: { setup?: Setup }) {
  const { on } = useSyncExternalStore(setup.subscribe, setup.getState)
  return (
    <div className="assistant-options">
      <p>
        {on ? "The assistant is on." : "The assistant is off."} An online model plans your commands. This is kept in this
        browser, not in your database file.
      </p>
      <AssistantSetup setup={setup} />
    </div>
  )
}
