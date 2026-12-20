import { Button } from "@ui-sdk/react/button"
import { Input } from "@ui-sdk/react/input"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { agent } from "../agent/agent"
import { assistantModel, type ModelState } from "./model"
import { runCommand, type RunEvent } from "./runner"

function modelLine(state: ModelState, size: string) {
  switch (state.status) {
    case "idle":
      return `The assistant loads in the background (about ${size} the first time).`
    case "loading":
      return `Getting the assistant ready, ${state.percent}%`
    case "ready":
      return `Ready, on ${state.device === "wasm" ? "the CPU" : "WebGPU"}. Loaded in ${(state.loadMs / 1000).toFixed(1)} s.`
    case "failed":
      return `The assistant couldn't load: ${state.error}`
  }
}

function eventLine(event: RunEvent) {
  switch (event.kind) {
    case "thinking":
      return "Working on it…"
    case "plan":
      return "say" in event.plan ? "" : `Plan: ${event.plan.steps.length} steps`
    case "running":
      return `Running: ${event.steps.map((step) => step.ref).join(" → ")}`
    case "retry":
      return `Trying once more: ${event.reason.split("\n")[0]}`
  }
}

// Dev-only command box (see docs/in-browser-model-plan.md). The bridge, not this box, decides
// what may run: deletes still go through the approval dialog.
function AssistantBox() {
  const state = useSyncExternalStore(assistantModel.subscribe, assistantModel.getState)
  const [command, setCommand] = useState("")
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState("")
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    assistantModel.loadWhenIdle()
    return () => abort.current?.abort()
  }, [])

  const submit = async () => {
    const text = command.trim()
    if (!text || busy) return
    setBusy(true)
    abort.current = new AbortController()
    const started = performance.now()
    try {
      const result = await runCommand(text, {
        bridge: agent,
        generate: assistantModel.generate,
        signal: abort.current.signal,
        onEvent: (event) => {
          const next = eventLine(event)
          if (next) setLine(next)
        },
      })
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      setLine(`${result.message} (${seconds} s)`)
      console.info("Assistant run", { command: text, ...result })
      if (result.status !== "failed") setCommand("")
    } catch (error) {
      setLine(`Something went wrong: ${String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="assistant" aria-label="Assistant" data-agent-hidden>
      <form
        className="assistant-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Input
          aria-label="Tell the assistant what to do"
          placeholder="Try: make an invoice for Acme"
          value={command}
          disabled={busy}
          onFocus={() => assistantModel.load()}
          onValueChange={setCommand}
        />
        <Button type="submit" disabled={busy || !command.trim()}>
          Run
        </Button>
      </form>
      <p className="muted assistant-status" aria-live="polite">
        {busy || line ? line : modelLine(state, assistantModel.size)}
      </p>
    </section>
  )
}

export default AssistantBox
