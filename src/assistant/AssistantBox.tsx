import { Button } from "@ui-sdk/react/button"
import { Input } from "@ui-sdk/react/input"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { agent } from "../agent/agent"
import { assistantModel, type ModelState, type ReplyLog } from "./model"
import { runCommand, type RunEvent, type RunResult } from "./runner"

function modelLine(state: ModelState, name: string, size: string) {
  switch (state.status) {
    case "idle":
      return `${name} loads in the background (about ${size} the first time).`
    case "loading":
      return `Getting the assistant ready, ${state.percent}%`
    case "warming":
      return `Warming up ${name}…`
    case "ready":
      return `${name} is ready, on ${deviceName(state)}. Loaded in ${(state.loadMs / 1000).toFixed(1)} s, warmed up in ${(state.warmMs / 1000).toFixed(1)} s.`
    case "failed":
      return `The assistant couldn't load: ${state.error}`
  }
}

function deviceName(state: Extract<ModelState, { status: "ready" }>) {
  if (state.device !== "wasm") return "WebGPU"
  const isolation = state.isolated ? "cross-origin isolated" : "not cross-origin isolated"
  return `the CPU, ${state.threads} thread${state.threads === 1 ? "" : "s"} (${isolation})`
}

// What the model's replies cost: turns, time in the model, and decoding speed.
function costLine(log: ReplyLog[]) {
  if (!log.length) return ""
  const ms = log.reduce((sum, entry) => sum + entry.ms, 0)
  const tokens = log.reduce((sum, entry) => sum + (entry.stats?.newTokens ?? 0), 0)
  const decodeMs = log.reduce((sum, entry) => sum + (entry.stats?.decodeMs ?? 0), 0)
  const speed = decodeMs ? `, ${Math.round(tokens / (decodeMs / 1000))} tokens/s` : ""
  const cut = log.some((entry) => entry.stats?.cutOff) ? ", a reply hit the token limit" : ""
  return `${log.length} turn${log.length === 1 ? "" : "s"}, ${(ms / 1000).toFixed(1)} s in the model${speed}${cut}`
}

function eventLine(event: RunEvent) {
  switch (event.kind) {
    case "thinking":
      return "Working on it…"
    case "plan":
      return "say" in event.plan ? "" : `Plan: ${event.plan.steps.length} steps`
    case "running":
      return `Running: ${event.steps.map((step) => step.ref).join(" → ")}`
  }
}

// Dev-only command box (see docs/in-browser-model-plan.md). The bridge, not this box, decides
// what may run: deletes still go through the approval dialog.
function AssistantBox() {
  const model = assistantModel
  const state = useSyncExternalStore(model.subscribe, model.getState)
  const [command, setCommand] = useState("")
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState("")
  const [last, setLast] = useState<RunResult | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    model.loadWhenIdle()
    return () => abort.current?.abort()
  }, [model])

  const submit = async () => {
    const text = command.trim()
    if (!text || busy) return
    setBusy(true)
    setLast(null)
    abort.current = new AbortController()
    const started = performance.now()
    model.takeLog()
    if (model.getState().status !== "ready") setLine("Waiting for Needle to finish loading and warming up…")
    try {
      const result = await runCommand(text, {
        bridge: agent,
        planner: model.planner,
        signal: abort.current.signal,
        onEvent: (event) => {
          const next = eventLine(event)
          if (next && (event.kind !== "thinking" || model.getState().status === "ready")) setLine(next)
        },
      })
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      const log = model.takeLog()
      setLine(`${result.message} (${seconds} s in all; ${costLine(log)})`)
      setLast(result)
      console.info("Assistant run", { model: model.name, command: text, state: model.getState(), replyLog: log, ...result })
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
          onFocus={() => model.load()}
          onValueChange={setCommand}
        />
        <Button type="submit" disabled={busy || !command.trim()}>
          Run
        </Button>
      </form>
      <p className="muted assistant-status" aria-live="polite">
        {busy || line ? line : modelLine(state, model.name, model.size)}
      </p>
      {last && (last.reason || last.replies.length > 0) && (
        <details className="assistant-details" open={last.status === "failed"}>
          <summary>What the model said</summary>
          {last.reason && <p>Why it couldn't be used: {last.reason}</p>}
          {last.replies.map((reply, index) => (
            <pre key={index}>{`Turn ${index + 1}: ${reply}`}</pre>
          ))}
        </details>
      )}
    </section>
  )
}

export default AssistantBox
