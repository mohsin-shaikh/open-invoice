import { Button } from "@ui-sdk/react/button"
import { useSaveStatus, useStore } from "../db/hooks"
import { downloadBooks } from "../db/downloadBooks"

const labels = { saved: "Saved", saving: "Saving…", failed: "Couldn't save" }

export function FileStatus({ closeFailed, onClose }: { closeFailed: boolean; onClose: () => void }) {
  const store = useStore()
  const status = useSaveStatus()

  return (
    <div className="nx-file">
      <span className="nx-file-name">{store.fileName}</span>
      <span className="nx-save" data-status={status} role="status">
        {labels[status]}
      </span>
      {closeFailed && status !== "saved" && (
        <span role="alert">Still open: your latest changes aren't in the file yet.</span>
      )}
      <div className="nx-file-actions">
        {status === "failed" && <Button onClick={() => void store.flush()}>Retry save</Button>}
        <Button onClick={() => void downloadBooks(store)}>Download a copy</Button>
        <Button onClick={onClose}>Close file</Button>
      </div>
    </div>
  )
}
