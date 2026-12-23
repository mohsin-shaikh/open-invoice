import { Button } from "@ui-sdk/react/button"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Link } from "react-router"
import { fieldId, problemAt, TextField } from "../../core/fields"
import type { FormError } from "../../core/FormPage"
import { findField } from "../../core/invoices/findField"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { runningTimerQuery, type TimeListItem } from "../../db/repos/time"
import { useTimeActions } from "./actions"
import { ProjectPicker } from "./fields"
import { allProjects } from "./shared"
import "./time.css"

function everySecond(tick: () => void) {
  let timer: ReturnType<typeof setInterval> | undefined
  const run = () => {
    clearInterval(timer)
    if (document.hidden) return
    tick()
    timer = setInterval(tick, 1000)
  }
  document.addEventListener("visibilitychange", run)
  run()
  return () => {
    clearInterval(timer)
    document.removeEventListener("visibilitychange", run)
  }
}

/** Read from the clock each time, so sleep and throttled tabs don't lose any. */
function Elapsed({ since }: { since: string }) {
  const seconds = useSyncExternalStore(everySecond, () =>
    Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 1000)),
  )
  const two = (value: number) => String(value).padStart(2, "0")
  const text = `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
  return (
    <span role="timer" className="nx-elapsed" aria-label={`Elapsed time ${text}`}>
      {text}
    </span>
  )
}

function Running({ timer }: { timer: TimeListItem }) {
  const actions = useTimeActions()
  const saved = timer.description ?? ""
  const [note, setNote] = useState({ from: saved, text: saved })
  // A note changed elsewhere replaces what's here.
  if (note.from !== saved) setNote({ from: saved, text: saved })

  const saveNote = () => {
    if (note.text.trim() !== saved) void actions.changeRunning(timer.id, { description: note.text })
  }

  return (
    <section className="nx-timer" aria-label="Timer">
      <Link to={href(`time/projects/${timer.project_id}`)} className="nx-timer-project">
        {timer.project_name}
      </Link>
      <span className="nx-muted">{timer.party_name}</span>
      <Elapsed since={timer.started_at!} />
      <ProjectPicker
        hideLabel
        value={timer.project_id}
        onValueChange={(project_id) => void actions.changeRunning(timer.id, { project_id })}
      />
      <TextField
        label="Note"
        hideLabel
        placeholder="What are you working on?"
        autoComplete="off"
        value={note.text}
        onValueChange={(text) => setNote({ from: saved, text })}
        onBlur={saveNote}
        onKeyDown={(event) => event.key === "Enter" && saveNote()}
      />
      <div className="nx-timer-actions">
        <Button
          id="nx-timer-stop"
          data-variant="solid"
          onClick={() => {
            saveNote()
            void actions.stop()
          }}
        >
          Stop
        </Button>
        <Button onClick={() => void actions.remove(timer.id, "Discarded the timer")}>Discard</Button>
      </div>
    </section>
  )
}

export function SidebarTimer({ onStart }: { onStart: () => void }) {
  const timer = useRead(runningTimerQuery)
  const start = useRef<HTMLButtonElement>(null)
  const wasRunning = useRef(false)
  // Stopping or discarding removes the button that had the focus.
  useEffect(() => {
    if (timer === undefined) return
    if (wasRunning.current && !timer && document.activeElement === document.body) {
      start.current?.focus()
    }
    wasRunning.current = Boolean(timer)
  }, [timer])

  if (timer === undefined) return null
  if (timer) return <Running key={timer.id} timer={timer} />
  return (
    <Button ref={start} id="nx-timer-start" className="nx-timer-start" onClick={onStart}>
      Start timer
    </Button>
  )
}

/** For narrow screens, where the sidebar is in a menu. */
export function TopbarTimer() {
  const timer = useRead(runningTimerQuery)
  if (!timer) return null
  return (
    <Link
      to={href("time")}
      className="nx-topbar-timer"
      aria-label={`Timer running on ${timer.project_name}. Go to Time`}
    >
      <Elapsed since={timer.started_at!} />
    </Link>
  )
}

function StartForm({ onClose, onStarted }: { onClose: () => void; onStarted: () => void }) {
  const projects = useRead(allProjects)
  const actions = useTimeActions()
  const [chosen, setChosen] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const [errors, setErrors] = useState<FormError[]>([])
  const busy = useRef(false)
  if (!projects) return null

  const open = projects.filter((project) => !project.archived_at)
  if (!open.length) {
    return (
      <>
        <p>Time is kept on a project. Make one first.</p>
        <div className="nx-dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            data-variant="solid"
            render={<Link to={href("time/projects/new")} />}
            onClick={onClose}
          >
            New project
          </Button>
        </div>
      </>
    )
  }
  const project = chosen ?? (open.length === 1 ? open[0].id : null)

  const start = async () => {
    if (busy.current) return
    if (!project) {
      setErrors([{ message: "Choose a project.", fieldId: fieldId("project_id") }])
      return void findField("start-project")?.focus()
    }
    busy.current = true
    if (await actions.start({ project_id: project, description: note })) onStarted()
    else busy.current = false
  }

  return (
    <form
      noValidate
      className="nx-time-form"
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
    >
      <ProjectPicker
        id="start-project"
        error={problemAt(errors, "project_id")}
        value={project}
        onValueChange={(id) => {
          setChosen(id)
          setErrors([])
        }}
      />
      <TextField label="Note" autoComplete="off" value={note} onValueChange={setNote} />
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" data-variant="solid">
          Start
        </Button>
      </div>
    </form>
  )
}

export function StartTimerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  // Each opening starts the form over.
  const [state, setState] = useState({ open: false, count: 0, started: false })
  if (open !== state.open) {
    setState({ open, count: state.count + Number(open), started: state.started && !open })
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogBackdrop />
      <DialogContent
        className="nx-time-dialog"
        // The button that asked is gone once the timer runs.
        finalFocus={
          state.started
            ? () =>
                document.getElementById("nx-timer-stop") ?? document.getElementById("nx-main")
            : undefined
        }
      >
        <DialogTitle>Start timer</DialogTitle>
        {state.count > 0 && (
          <StartForm
            key={state.count}
            onClose={onClose}
            onStarted={() => {
              setState((current) => ({ ...current, started: true }))
              onClose()
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
