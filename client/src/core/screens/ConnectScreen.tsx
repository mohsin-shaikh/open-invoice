import { Button } from "@ui-sdk/react/button"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input"
import { useEffect, useState, type ReactNode } from "react"
import { DatabaseLockedError, type Books } from "../../db/connect"
import { DatabaseOpenError, type OpenProblem } from "../../db/open"
import type { Store } from "../../db/store"
import { downloadBytes } from "../../db/download"

type RememberedFile = NonNullable<Awaited<ReturnType<Books["remembered"]>>>

type Problem = { title: string; message: string; retry?: () => void }

const refused: Record<OpenProblem, Problem> = {
  old_app: {
    title: "This file is from an early version of Open Invoice",
    message:
      "This version can't read it, and hasn't changed it. Create or open another database instead.",
  },
  not_ours: {
    title: "This isn't an Open Invoice database",
    message: "The file hasn't been changed. Choose another one, or create a new database.",
  },
  older_version: {
    title: "This file is from an earlier test version",
    message:
      "The format changed while this version was being built, so it can't be read any more. The file hasn't been changed. Create a new database to go on.",
  },
  newer_version: {
    title: "This file is from a newer version",
    message:
      "The file hasn't been changed. Reload the page to get the latest Open Invoice, then open it again.",
  },
  upgrade_failed: {
    title: "This file couldn't be updated",
    message:
      "This version has to update it first, and that didn't work. The file hasn't been changed. Reload the page to get the latest Open Invoice, then open it again.",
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

type ConnectScreenProps = {
  books: Books
  reopenOnLoad: boolean
  onConnect: (store: Store) => void
}

type PendingReplace = { kind: "create" } | { kind: "copy"; bytes: Uint8Array }

export function ConnectScreen({ books, reopenOnLoad, onConnect }: ConnectScreenProps) {
  const [remembered, setRemembered] = useState<RememberedFile | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingReplace | null>(null)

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

  const download = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const copy = await books.savedCopy()
      if (copy) downloadBytes(copy.name, copy.bytes)
    } catch (error) {
      console.warn(error)
      setProblem(explain(error, () => void download()))
    } finally {
      setBusy(false)
    }
  }

  // Asked again on each click: another tab may have made books since this screen opened.
  const wouldReplace = async () => {
    if (!books.local) return false
    try {
      const file = await books.remembered()
      setRemembered(file)
      return file !== null
    } catch (error) {
      console.warn(error)
      return true
    }
  }

  const create = async () => {
    setBusy(true)
    if (await wouldReplace()) {
      setPending({ kind: "create" })
      setBusy(false)
      return
    }
    await run(() => books.create())
  }

  const takeCopy = async (file: File) => {
    const openCopy = books.openCopy
    if (!openCopy) return
    setBusy(true)
    setProblem(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      await books.checkCopy(bytes)
      if (await wouldReplace()) {
        setPending({ kind: "copy", bytes })
        return
      }
      await run(() => openCopy(bytes))
    } catch (error) {
      console.warn(error)
      setProblem(explain(error, () => void takeCopy(file)))
    } finally {
      setBusy(false)
    }
  }

  const confirmReplace = () => {
    const next = pending
    setPending(null)
    if (!next) return
    if (next.kind === "create") void run(() => books.create())
    else if (books.openCopy) void run(() => books.openCopy!(next.bytes))
  }

  if (!books.supported) {
    return (
      <Frame>
        <div className="nx-section" role="alert">
          <h2>This browser can't keep books</h2>
          <p>
            Your books need a file on your computer, or this browser's own storage. This browser has
            neither. Open this page in Chrome or Edge on a desktop computer.
          </p>
        </div>
      </Frame>
    )
  }

  const createLabel = books.local ? "Create database" : "Create database…"

  return (
    <Frame>
      <p>
        {books.local
          ? "Your books stay in this browser until you download a copy. The browser may clear them if it runs low on space or you don't visit for a while, so download a copy often."
          : "Your books are kept in a file on your computer. Create a new one, or open one you have."}
      </p>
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
          {!books.local && (
            <Button disabled={busy} onClick={() => void run(books.open)}>
              Open database…
            </Button>
          )}
          {books.local && remembered && (
            <Button disabled={busy} onClick={() => void download()}>
              Download a copy
            </Button>
          )}
          {books.local && books.openCopy && (
            <FileInput
              accept={[".db", ".sqlite", ".sqlite3"]}
              value={[]}
              disabled={busy}
              onValueChange={(files) => files[0] && void takeCopy(files[0])}
            >
              <FileInputTrigger>Open a downloaded copy</FileInputTrigger>
            </FileInput>
          )}
        </div>
      </section>
      <section className="nx-section" aria-labelledby="nx-new">
        <h2 id="nx-new">Start a new one</h2>
        <div>
          <Button disabled={busy} onClick={() => void create()}>
            {createLabel}
          </Button>
        </div>
      </section>
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open, details) => {
          if (open) return
          if (details.returnValue === "confirm") confirmReplace()
          else setPending(null)
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Replace the books in this browser?</AlertDialogTitle>
          <AlertDialogDescription>
            The books already in this browser will be replaced. Download a copy first if you still
            need them.
          </AlertDialogDescription>
          <div className="nx-head-actions">
            <AlertDialogClose>Keep these books</AlertDialogClose>
            <AlertDialogClose
              value="confirm"
              data-variant="solid"
              data-agent-confirm="Replaces the books in this browser"
            >
              Replace books
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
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
