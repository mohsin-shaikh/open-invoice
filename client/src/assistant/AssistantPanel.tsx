import { COMMAND_MAX } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Textarea } from "@ui-sdk/react/textarea"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { ChatIcon, ChevronRightIcon, SendIcon } from "../shared/icons"
import { assistantChat, tooLong, type AssistantMessage, type Chat } from "./chat"
import { AssistantSetup } from "./AssistantSetup"
import { providerName } from "./hosted"
import type { PlanStep } from "./plan"
import { assistantSetup, type Setup } from "./setup"

function stepText(step: PlanStep) {
  const args = step.args?.length ? ` ${step.args.map((arg) => JSON.stringify(arg)).join(", ")}` : ""
  return `${step.action} ${step.ref}${args}`
}

function detailsLabel(message: AssistantMessage) {
  if (message.done.length) return `Ran ${message.done.length} step${message.done.length === 1 ? "" : "s"}`
  return message.status === "failed" ? "Why" : "Details"
}

function modelNote({ by, provider }: AssistantMessage) {
  if (by === "online") return `Planned by ${provider ?? "the online model"}`
  return by === "none" ? "No model needed" : ""
}

function Reply({ message }: { message: AssistantMessage }) {
  const settled = message.status !== "working"
  const hasDetails = settled && (message.done.length > 0 || message.reason)
  const by = modelNote(message)
  return (
    <div className="assistant-msg" data-role="assistant" data-status={message.status}>
      <p>{message.text || "Working on it…"}</p>
      {message.cause === "version" && (
        <Button className="assistant-reload" onClick={() => window.location.reload()}>
          Reload
        </Button>
      )}
      {by && <p className="assistant-by">{by}</p>}
      {hasDetails && (
        <details className="assistant-details" open={message.status === "failed" && Boolean(message.reason)}>
          <summary>{detailsLabel(message)}</summary>
          {message.done.length > 0 && (
            <ol className="assistant-steps">
              {message.done.map((step, index) => (
                <li key={`${index}-${step.ref}`}>{stepText(step)}</li>
              ))}
            </ol>
          )}
          {message.planned !== undefined && message.planned > message.done.length && (
            <p>
              {message.planned - message.done.length} of {message.planned} planned steps didn't run.
            </p>
          )}
          {message.reason && <p>Why the reply couldn't be used: {message.reason}</p>}
          {message.seconds !== undefined && <p className="muted">{message.seconds.toFixed(1)} s in all</p>}
        </details>
      )}
    </div>
  )
}

// A chat docked on the right of every page. Root renders it outside the routed page, and the
// conversation and the setup live in module stores, so changing pages or collapsing loses nothing.
// It's marked data-agent-hidden: the model plans from the page, never from its own chat.
function AssistantPanel({
  chat = assistantChat,
  setup = assistantSetup,
}: {
  chat?: Chat
  setup?: Setup
}) {
  const { messages, busy, open, unread } = useSyncExternalStore(chat.subscribe, chat.getState)
  const { on } = useSyncExternalStore(setup.subscribe, setup.getState)
  const [provider, setProvider] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [problem, setProblem] = useState("")
  const panel = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  useEffect(() => {
    if (!on || !open) return
    let live = true
    void providerName().then((name) => live && setProvider(name))
    return () => {
      live = false
    }
  }, [on, open])

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (!open) launcher.current?.focus()
    // Turning it on comes first, and the message box isn't there until then.
    else (input.current ?? panel.current)?.focus()
  }, [open, on])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, open])

  const setOpen = (next: boolean) => {
    moveFocus.current = true
    chat.setOpen(next)
  }

  const submit = () => {
    if (busy || !draft.trim()) return
    if (tooLong(draft)) return setProblem(`That's too long. Keep it to ${COMMAND_MAX} characters.`)
    const sent = draft
    setDraft("")
    // Unanswered, it goes back in the box, unless something else has been typed since.
    void chat.send(sent).then((answered) => {
      if (!answered) setDraft((current) => current || sent)
    })
  }

  if (!open) {
    return (
      <Button
        ref={launcher}
        className="assistant-launcher"
        aria-label={busy ? "Open assistant (working)" : unread ? "Open assistant (new reply)" : "Open assistant"}
        aria-expanded="false"
        aria-controls="assistant-panel"
        data-agent-hidden
        data-busy={busy || undefined}
        data-unread={unread || undefined}
        onClick={() => setOpen(true)}
      >
        <ChatIcon />
      </Button>
    )
  }

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      id="assistant-panel"
      className="assistant-panel"
      aria-label="Assistant"
      data-agent-hidden
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return
        event.preventDefault()
        setOpen(false)
      }}
    >
      <header className="assistant-head">
        <h2>Assistant</h2>
        <Button className="assistant-new" disabled={!messages.length} onClick={() => chat.clear()}>
          New chat
        </Button>
        <Button aria-label="Collapse assistant" aria-expanded="true" aria-controls="assistant-panel" onClick={() => setOpen(false)}>
          <ChevronRightIcon />
        </Button>
      </header>

      {!on ? (
        <div className="assistant-first">
          <p>An online model plans your commands. Read what's sent, then enter your access code.</p>
          <AssistantSetup
            setup={setup}
            onTurnedOn={() => {
              moveFocus.current = true
            }}
          />
        </div>
      ) : (
        <>
        <div ref={log} className="assistant-log" role="log" aria-label="Conversation" tabIndex={0}>
          {messages.length === 0 ? (
            <div className="assistant-empty muted">
              <p>Tell me what to do, on any page. I'll plan it, then run it on the page for you.</p>
              <p>Try: "make an invoice for Acme, logo design at 5000" or "add a client called Acme".</p>
            </div>
          ) : (
            messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="assistant-msg" data-role="user">
                  <p>{message.text}</p>
                </div>
              ) : (
                <Reply key={message.id} message={message} />
              ),
            )
          )}
        </div>

        <form
          className="assistant-compose"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <Textarea
            ref={input}
            autoResize
            rows={1}
            submitShortcut="enter"
            aria-label="Message the assistant"
            placeholder="Tell the assistant what to do"
            value={draft}
            onValueChange={(value) => {
              setDraft(value)
              setProblem("")
            }}
          />
          {busy ? (
            <Button type="button" onClick={() => chat.stop()}>
              Stop
            </Button>
          ) : (
            <Button type="submit" aria-label="Send" disabled={!draft.trim()}>
              <SendIcon />
            </Button>
          )}
        </form>
        <p className="assistant-problem" role="alert">
          {problem}
        </p>
        <p className="assistant-model muted" aria-live="polite">
          Using the online model{provider ? ` (${provider})` : ""}.
        </p>
        </>
      )}
    </aside>
  )
}

export default AssistantPanel
