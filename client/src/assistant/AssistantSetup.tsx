// Turning the assistant on, with what that sends, and its access code. The panel and Settings →
// Assistant both show it. It's always rendered inside data-agent-hidden.

import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input"
import { useEffect, useState, useSyncExternalStore } from "react"
import { hostedStatus, type HostedStatus } from "./hosted"
import type { Setup } from "./setup"

const UNREACHABLE = "The assistant isn't available: the server can't be reached."
const OFF = "The assistant is turned off on this server."

// What the server says about itself: undefined while asking, null when it can't be reached.
function useServer() {
  const [status, setStatus] = useState<HostedStatus | null>()
  useEffect(() => {
    let live = true
    hostedStatus().then(
      (next) => live && setStatus(next),
      () => live && setStatus(null),
    )
    return () => {
      live = false
    }
  }, [])
  return status
}

// Why a code can't be used, or null when the server accepts it.
async function codeProblem(code: string) {
  try {
    const status = await hostedStatus(code)
    if (!status.on) return OFF
    return status.access ? null : "That access code isn't right."
  } catch (error) {
    return (error as { reason?: string }).reason === "access" ? "That access code isn't right." : UNREACHABLE
  }
}

type CodeFormProps = { setup: Setup; onTurnedOn?: () => void }

// The access code, checked with the server before it's kept.
function CodeForm({ setup, onTurnedOn }: CodeFormProps) {
  const { on, code: kept } = useSyncExternalStore(setup.subscribe, setup.getState)
  const [code, setCode] = useState(kept)
  const [problem, setProblem] = useState("")
  const [checking, setChecking] = useState(false)
  const [saved, setSaved] = useState(false)

  const save = async () => {
    setSaved(false)
    if (!code.trim()) return setProblem("Enter your access code.")
    setProblem("")
    setChecking(true)
    const found = await codeProblem(code.trim())
    setChecking(false)
    if (found) return setProblem(found)
    setup.turnOn(code)
    setSaved(on)
    if (!on) onTurnedOn?.()
  }

  return (
    <form
      className="assistant-code"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Field>
        <FieldLabel>Access code</FieldLabel>
        <PasswordInput
          value={code}
          autoComplete="off"
          onValueChange={(value) => {
            setCode(value)
            setProblem("")
            setSaved(false)
          }}
        >
          <PasswordInputControl />
          <PasswordInputToggle aria-label="Show access code" />
        </PasswordInput>
      </Field>
      <p className="assistant-problem" role="alert">
        {problem}
      </p>
      <div className="assistant-actions">
        <Button type="submit" data-variant="solid" disabled={checking}>
          {checking ? "Checking…" : on ? "Save code" : "Turn on the assistant"}
        </Button>
        {on && (
          <Button
            type="button"
            onClick={() => {
              setCode("")
              setProblem("")
              setSaved(false)
              setup.turnOff()
            }}
          >
            Turn off and remove code
          </Button>
        )}
      </div>
      <p className="muted" role="status">
        {saved ? "Code saved." : ""}
      </p>
    </form>
  )
}

export function AssistantSetup({ setup, onTurnedOn }: CodeFormProps) {
  const { on } = useSyncExternalStore(setup.subscribe, setup.getState)
  const server = useServer()
  const unavailable = server === null ? UNREACHABLE : server && !server.on ? OFF : ""

  return (
    <div className="assistant-setup">
      <div className="assistant-about muted">
        <p>
          Sent: the command as you type it, which can name a client, an email address or an amount; the kind of page
          that's open; and today's date.
        </p>
        <p>Never sent: your books, what's on the page, or the chat.</p>
        {server?.on && server.provider && (
          <p>
            Answered by {server.provider}
            {server.termsUrl ? (
              <>
                , under{" "}
                <a href={server.termsUrl} target="_blank" rel="noreferrer">
                  {server.provider}'s terms
                </a>
              </>
            ) : null}
            .
          </p>
        )}
        <p role="status">{server === undefined ? "Checking the server…" : unavailable}</p>
      </div>
      {(on || server?.on) && <CodeForm setup={setup} onTurnedOn={onTurnedOn} />}
    </div>
  )
}
