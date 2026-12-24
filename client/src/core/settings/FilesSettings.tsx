import { Button } from "@ui-sdk/react/button"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useStore } from "../../db/hooks"
import type { Backup } from "../../db/backups"
import { downloadBytes } from "../../db/download"
import { useHeadingFocus } from "../useHeadingFocus"
import { SettingsFrame } from "./SettingsFrame"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function FilesSettings() {
  const store = useStore()
  const heading = useHeadingFocus()
  const problem = useSyncExternalStore(store.backups.problem.subscribe, store.backups.problem.get)
  const [backups, setBackups] = useState<Backup[] | null>(null)
  const [pending, setPending] = useState<Backup | null>(null)
  const [visit, setVisit] = useState(0)
  const [actionProblem, setActionProblem] = useState<string | null>(null)
  const [listProblem, setListProblem] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const [clearable, setClearable] = useState(false)

  useEffect(() => {
    let live = true
    const load = () => {
      store.backups.list().then(
        (found) => {
          if (!live) return
          setBackups(found)
          setListProblem(null)
        },
        (error: unknown) => {
          console.warn(error)
          if (!live) return
          setBackups(null)
          setListProblem(`The backups couldn't be read. ${messageOf(error)}`)
        },
      )
      store.receipts.status().then(
        (status) => live && setLocked(status === "permission"),
        (error: unknown) => console.warn(error),
      )
    }
    load()
    store.protected?.().then(
      (kept) => live && setClearable(!kept),
      (error: unknown) => console.warn(error),
    )
    const stop = store.backups.problem.subscribe(load)
    return () => {
      live = false
      stop()
    }
  }, [store, visit])

  const download = async (backup: Backup) => {
    setActionProblem(null)
    try {
      downloadBytes(backup.name, await store.backups.read(backup.name))
    } catch (error) {
      console.warn(error)
      setActionProblem(`${backup.name} couldn't be downloaded. ${messageOf(error)}`)
    }
  }

  const reconnect = async () => {
    setActionProblem(null)
    try {
      await store.receipts.connect()
      setVisit((count) => count + 1)
    } catch (error) {
      console.warn(error)
      setActionProblem(messageOf(error))
    }
  }

  const restore = async () => {
    const backup = pending
    setPending(null)
    if (!backup) return
    setActionProblem(null)
    try {
      await store.backups.restore(backup.name)
    } catch (error) {
      console.warn(error)
      setActionProblem(messageOf(error))
    }
  }

  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Settings
          </h1>
        </div>
        <section className="nx-section" aria-labelledby="nx-files">
          <h2 id="nx-files">Files</h2>
          <p>A copy of the books is kept for each of the last 14 days.</p>
          {clearable && (
            <p>
              These books and their backups are only in this browser, which may clear them if it runs
              low on space or you don't visit for a while. Download a copy often.
            </p>
          )}
          {locked && (
            <div>
              <p>
                The browser needs permission to use the folder your database is in. Backups in that
                folder aren't listed until you reconnect it.
              </p>
              <Button onClick={() => void reconnect()}>Reconnect folder</Button>
            </div>
          )}
          {(actionProblem || problem || listProblem) && (
            <p className="nx-problem" role="alert">
              {actionProblem ?? problem ?? listProblem}
            </p>
          )}
          {backups?.length === 0 && <p>No backups yet.</p>}
          {backups && backups.length > 0 && (
            <ul className="nx-backups">
              {backups.map((backup) => (
                <li key={backup.name}>
                  <p className="nx-tax-name">
                    {backup.name}
                    {backup.version !== undefined && " (before an update)"}
                  </p>
                  <div className="nx-head-actions">
                    <Button
                      aria-label={`Download ${backup.name}`}
                      onClick={() => void download(backup)}
                    >
                      Download
                    </Button>
                    <Button
                      aria-label={`Restore ${backup.name}`}
                      onClick={() => setPending(backup)}
                    >
                      Restore
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open, details) => {
          if (open) return
          if (details.returnValue === "confirm") void restore()
          else setPending(null)
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Restore this backup?</AlertDialogTitle>
          <AlertDialogDescription>
            The open books will be replaced with {pending?.name}. The books as they are now are
            backed up first.
          </AlertDialogDescription>
          <div className="nx-head-actions">
            <AlertDialogClose>Keep these books</AlertDialogClose>
            <AlertDialogClose
              value="confirm"
              data-variant="solid"
              data-agent-confirm="Replaces the open books with this backup"
            >
              Restore books
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsFrame>
  )
}
