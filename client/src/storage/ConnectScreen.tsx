import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useState } from "react"
import { connect, type Connection } from "./connection"
import {
  canUseFiles,
  createFile,
  openFile,
  rememberedFile,
  type DbFile,
  type RememberedFile,
} from "./dbFile"

type Props = {
  reopenOnLoad: boolean
  onConnect: (connection: Connection) => void
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function ConnectScreen({ reopenOnLoad, onConnect }: Props) {
  const [remembered, setRemembered] = useState<RememberedFile | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const restore = async () => {
      const file = await rememberedFile()
      if (!live || !file) return
      setRemembered(file)
      if (!reopenOnLoad || !file.granted) return
      const connection = await connect(file.reopen)
      if (live && connection) onConnect(connection)
      else connection?.db.close()
    }
    restore().catch((error) => {
      if (live) toast("Couldn't reopen your database", { description: describe(error) })
    })
    return () => {
      live = false
    }
  }, [reopenOnLoad, onConnect])

  const run = async (pick: () => Promise<DbFile | null>, fresh = false) => {
    setBusy(true)
    try {
      const connection = await connect(pick, { fresh })
      if (connection) onConnect(connection)
    } catch (error) {
      toast("Couldn't open the database", { description: describe(error) })
    } finally {
      setBusy(false)
    }
  }

  if (!canUseFiles) {
    return (
      <section className="connect section">
        <h2>This browser can't save to a file</h2>
        <p>
          Invoices are kept in a SQLite file on your computer, which needs the File System Access
          API. Open this page in Chrome or Edge on a desktop.
        </p>
      </section>
    )
  }

  return (
    <section className="connect section">
      <h2>Where should your invoices live?</h2>
      <p>
        They're kept in a SQLite file on your computer. Create a new one, or open one you made
        before.
      </p>
      <div className="actions">
        {remembered && (
          <Button disabled={busy} onClick={() => run(remembered.reopen)}>
            Reopen {remembered.name}
          </Button>
        )}
        <Button disabled={busy} onClick={() => run(createFile, true)}>
          Create database…
        </Button>
        <Button disabled={busy} onClick={() => run(openFile)}>
          Open database…
        </Button>
      </div>
    </section>
  )
}

export { ConnectScreen }
