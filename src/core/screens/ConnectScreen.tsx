import { Button } from "@ui-sdk/react/button"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { useEffect, useState, type ReactNode } from "react"
import { DatabaseLockedError, type Books } from "../../db/connect"
import { DatabaseOpenError, type OpenProblem } from "../../db/open"
import type { Store } from "../../db/store"
import { presets, type Preset } from "../modules"

type RememberedFile = NonNullable<Awaited<ReturnType<Books["remembered"]>>>

type Problem = { title: string; message: string; retry?: () => void }

const refused: Record<OpenProblem, Problem> = {
  old_app: {
    title: "This file is from the old Open Invoice",
    message:
      "This version can't read it, and hasn't changed it. Keep using it in the old app, or create or open another database here.",
  },
  not_ours: {
    title: "This isn't an Open Invoice database",
    message: "The file hasn't been changed. Choose another one, or create a new database.",
  },
  newer_version: {
    title: "This file is from a newer version",
    message:
      "The file hasn't been changed. Reload the page to get the latest Open Invoice, then open it again.",
  },
}

function explain(error: unknown, retry: () => void): Problem {
  if (error instanceof DatabaseLockedError) {
    return {
      title: "Your database is open in another tab",
      message: "Only one tab can edit at a time. Close it in the other tab, then try again.",
      retry,
    }
  }
  if (error instanceof DatabaseOpenError) return refused[error.reason]
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return {
      title: "The file can't be found",
      message: "It may have been moved, renamed or deleted. Open it from where it is now.",
    }
  }
  return {
    title: "That didn't work",
    message: error instanceof Error ? error.message : String(error),
    retry,
  }
}

const kinds: { value: Preset; label: string; detail: string }[] = [
  { value: "services", label: "Services", detail: "Quotes, expenses and time" },
  { value: "shop", label: "Shop", detail: "Expenses and stock" },
  { value: "both", label: "Both", detail: "Quotes, expenses, time and stock" },
]

type ConnectScreenProps = {
  books: Books
  reopenOnLoad: boolean
  onConnect: (store: Store) => void
}

export function ConnectScreen({ books, reopenOnLoad, onConnect }: ConnectScreenProps) {
  const [remembered, setRemembered] = useState<RememberedFile | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState("")
  const [preset, setPreset] = useState<Preset>("services")

  const run = async (connect: () => Promise<Store | null>, live = () => true) => {
    setBusy(true)
    setProblem(null)
    try {
      const store = await connect()
      if (!store) return
      if (live()) onConnect(store)
      else await store.close()
    } catch (error) {
      console.warn(error)
      if (live()) setProblem(explain(error, () => void run(connect)))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let live = true
    const restore = async () => {
      const file = await books.remembered()
      if (!live || !file) return
      setRemembered(file)
      if (reopenOnLoad && file.granted) await run(() => books.reopen(file), () => live)
    }
    restore().catch((error: unknown) => console.warn(error))
    return () => {
      live = false
    }
    // Once per visit to the screen: reopening again would fight what the person is doing.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [books])

  if (!books.supported) {
    return (
      <Frame>
        <div className="nx-section" role="alert">
          <h2>This browser can't save to a file</h2>
          <p>
            Your books are kept in a file on your computer, and this browser can't write to one. Open
            this page in Chrome or Edge on a desktop computer.
          </p>
        </div>
      </Frame>
    )
  }

  return (
    <Frame>
      <p>Your books are kept in a file on your computer. Create a new one, or open one you have.</p>
      {problem && (
        <div className="nx-errors" role="alert">
          <h2>{problem.title}</h2>
          <p>{problem.message}</p>
          {problem.retry && (
            <div>
              <Button disabled={busy} onClick={problem.retry}>
                Try again
              </Button>
            </div>
          )}
        </div>
      )}
      <section className="nx-section" aria-labelledby="nx-existing">
        <h2 id="nx-existing">Open a database</h2>
        <div className="nx-head-actions">
          {remembered && (
            <Button
              data-variant="solid"
              disabled={busy}
              onClick={() => void run(() => books.reopen(remembered))}
            >
              Reopen {remembered.name}
            </Button>
          )}
          <Button disabled={busy} onClick={() => void run(books.open)}>
            Open database…
          </Button>
        </div>
      </section>
      <form
        className="nx-section"
        aria-labelledby="nx-new"
        onSubmit={(event) => {
          event.preventDefault()
          const setup = { name: name.trim(), modules: [...presets[preset]] }
          void run(() => books.create(setup))
        }}
      >
        <h2 id="nx-new">Start a new one</h2>
        <Field name="business">
          <FieldLabel>Business name</FieldLabel>
          <Input required pattern=".*\S.*" value={name} onValueChange={setName} />
          <FieldError match="valueMissing">Enter your business name.</FieldError>
          <FieldError match="patternMismatch">Enter your business name.</FieldError>
        </Field>
        <Field name="kind">
          <FieldLabel>Kind of business</FieldLabel>
          <RadioGroup value={preset} onValueChange={(value) => setPreset(value as Preset)}>
            {kinds.map((kind) => (
              <label data-slot="label" className="nx-choice" key={kind.value}>
                <Radio value={kind.value}>
                  <RadioIndicator />
                </Radio>
                <span>
                  {kind.label} <span className="nx-muted">{kind.detail}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </Field>
        <div>
          <Button type="submit" disabled={busy}>
            Create database…
          </Button>
        </div>
      </form>
    </Frame>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="nx-connect">
      <div className="nx-page">
        <h1>Open Invoice</h1>
        {children}
      </div>
    </main>
  )
}
