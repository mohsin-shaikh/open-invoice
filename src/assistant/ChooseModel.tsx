// The choice between the online and the on-device model, with what each one means. The panel and
// Settings → Assistant both show it. It's always rendered inside data-agent-hidden.

import { Button } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { useEffect, useState, useSyncExternalStore } from "react"
import type { Choice } from "./choice"
import { hostedStatus, type HostedStatus } from "./hosted"

const UNREACHABLE = "Online isn't available: the server can't be reached."
const OFF = "Online isn't available: it's turned off on this server."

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

type CodeFormProps = { choice: Choice; submit: string; onSaved: () => void; onRemove?: () => void }

// The access code, checked with the server before it's kept.
export function CodeForm({ choice, submit, onSaved, onRemove }: CodeFormProps) {
  const [code, setCode] = useState(() => choice.getState().code)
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
    choice.setCode(code)
    setSaved(true)
    onSaved()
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
          {checking ? "Checking…" : submit}
        </Button>
        {onRemove && (
          <Button
            type="button"
            onClick={() => {
              setCode("")
              setProblem("")
              setSaved(false)
              onRemove()
            }}
          >
            Remove code
          </Button>
        )}
      </div>
      <p className="muted" role="status">
        {saved ? "Code saved." : ""}
      </p>
    </form>
  )
}

export function ChooseModel({ choice, size, onChosen }: { choice: Choice; size: string; onChosen?: () => void }) {
  const { model } = useSyncExternalStore(choice.subscribe, choice.getState)
  const server = useServer()
  const [picked, setPicked] = useState<string>(model ?? "")
  const [shown, setShown] = useState(model)
  // Changed elsewhere, such as in the panel while Settings is open.
  if (model !== shown) {
    setShown(model)
    setPicked(model ?? "")
  }
  const unavailable = server === null ? UNREACHABLE : server && !server.on ? OFF : ""

  const choose = (next: "online" | "device") => {
    choice.setModel(next)
    onChosen?.()
  }

  return (
    <div className="assistant-choice">
      <RadioGroup aria-label="Which model" value={picked} onValueChange={(value) => setPicked(value ?? "")}>
        <Field className="assistant-option">
          <Radio value="online" disabled={model !== "online" && !server?.on}>
            <RadioIndicator />
          </Radio>
          <div>
            <FieldLabel>Online</FieldLabel>
            <FieldDescription>Better answers. Sends what you type.</FieldDescription>
          </div>
        </Field>
        <div className="assistant-about muted">
          <p>
            Sent: the command as you type it, which can name a client, an email address or an amount; the kind of
            page that's open; and today's date.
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
        <Field className="assistant-option">
          <Radio value="device">
            <RadioIndicator />
          </Radio>
          <div>
            <FieldLabel>On this computer</FieldLabel>
            <FieldDescription>Private. Makes more mistakes. A {size} download.</FieldDescription>
          </div>
        </Field>
      </RadioGroup>
      {picked === "online" && model !== "online" && server?.on && (
        <CodeForm choice={choice} submit="Turn on Online" onSaved={() => choose("online")} />
      )}
      {picked === "device" && model !== "device" && (
        <Button data-variant="solid" onClick={() => choose("device")}>
          Use this computer
        </Button>
      )}
    </div>
  )
}
