import { Button } from "@ui-sdk/react/button"
import {
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  formatFileSize,
  type FileRejection,
} from "@ui-sdk/react/file-input"
import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { FormSection } from "../../core/FormPage"
import { useStore } from "../../db/hooks"
import { ReceiptError } from "../../db/receipts"

const ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf"
const MAX_BYTES = 20 * 1024 * 1024
const SHOWN_INLINE = ["image/jpeg", "image/png", "image/webp"]

type Access = Awaited<ReturnType<ReturnType<typeof useStore>["receipts"]["status"]>>

const asReceiptError = (error: unknown) => {
  if (error instanceof ReceiptError) return error
  console.error(error)
  return new ReceiptError("failed")
}

function Picture({ file }: { file: File }) {
  const show = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(file)
      image.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file],
  )
  return <img ref={show} className="nx-receipt-image" alt={`Preview of ${file.name}`} />
}

/** The receipt in the folder. Only what `open` has checked ever gets a URL. */
function Stored({ path, onFolderLost }: { path: string; onFolderLost: () => void }) {
  const store = useStore()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<
    { type: string; url: string } | { error: ReceiptError } | null
  >(null)
  const lost = useRef(onFolderLost)
  useEffect(() => {
    lost.current = onFolderLost
  })

  useEffect(() => {
    let stale = false
    let url = ""
    store.receipts.open(path).then(
      (blob) => {
        if (stale) return
        url = URL.createObjectURL(blob)
        setResult({ type: blob.type, url })
      },
      (failure: unknown) => {
        if (stale) return
        const error = asReceiptError(failure)
        setResult({ error })
        if (error.reason === "folder" || error.reason === "permission") lost.current()
      },
    )
    return () => {
      stale = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [store, path, attempt])

  const name = path.slice(path.lastIndexOf("/") + 1)

  if (result && "error" in result) {
    return (
      <div className="nx-receipt-problem">
        <p role="alert">{result.error.message}</p>
        <p className="nx-muted">
          Fix the file and try again, choose another below, or remove the receipt.
        </p>
        <Button
          onClick={() => {
            setResult(null)
            setAttempt((count) => count + 1)
          }}
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!result) return null
  const { type, url } = result
  if (SHOWN_INLINE.includes(type)) {
    return <img className="nx-receipt-image" src={url} alt="Receipt" />
  }
  return (
    <p className="nx-receipt-links">
      {/* A new tab, so a file can never take the app's place. */}
      <a href={url} target="_blank" rel="noopener noreferrer">
        Open receipt
      </a>
      <a href={url} download={name}>
        Download receipt
      </a>
    </p>
  )
}

export type ReceiptFieldProps = {
  /** The receipt the form would save, and the one the expense had when it opened. */
  path: string | null
  saved: string | null
  onPathChange: (path: string | null) => void
  picked: File | null
  onPick: (file: File | null) => void
  /** Why the last save couldn't write the picked file. */
  problem: ReceiptError | null
  onProblem: (problem: ReceiptError | null) => void
}

export function ReceiptField(props: ReceiptFieldProps) {
  const { receipts } = useStore()
  if (receipts.supported) return <SupportedReceipt {...props} />
  return (
    <FormSection title="Receipt">
      <p>Receipts need Chrome or Edge.</p>
      {props.saved && <p className="nx-muted nx-wrap">This expense has one: {props.saved}</p>}
    </FormSection>
  )
}

function SupportedReceipt({
  path,
  saved,
  onPathChange,
  picked,
  onPick,
  problem,
  onProblem,
}: ReceiptFieldProps) {
  const store = useStore()
  const [access, setAccess] = useState<Access | null>(null)
  const [checks, setChecks] = useState(0)
  const [answer, setAnswer] = useState("")
  const chooser = useRef<HTMLDivElement>(null)
  const keep = useRef<HTMLButtonElement>(null)

  // A save that found no folder asks again.
  const lostFolder = problem?.reason === "folder" || problem?.reason === "permission"

  useEffect(() => {
    let stale = false
    store.receipts.status().then(
      (next) => !stale && setAccess(next),
      (error: unknown) => !stale && onProblem(asReceiptError(error)),
    )
    return () => {
      stale = true
    }
  }, [store, checks, lostFolder, picked, onProblem])

  const focusChooser = () => chooser.current?.querySelector("button")?.focus()

  // The picker and the permission prompt only open straight from the click.
  const connect = () => {
    setAnswer("")
    store.receipts.connect().then(
      (result) => {
        if (result === "ready") {
          flushSync(() => {
            setAccess("ready")
            onProblem(null)
            setAnswer("The receipts folder is connected.")
          })
          focusChooser()
          return
        }
        setAnswer(
          {
            cancelled: "No folder was chosen.",
            wrong_folder: `That folder doesn't hold ${store.fileName}. Choose the one it's in.`,
            denied: "The browser wasn't allowed to use the folder. Try again and allow it.",
          }[result],
        )
      },
      (error: unknown) => onProblem(asReceiptError(error)),
    )
  }

  const choose = (file: File) => {
    setAnswer("")
    onProblem(null)
    onPick(file)
  }

  const reject = (rejected: FileRejection[]) => {
    const large = rejected[0]?.reasons.includes("file-too-large")
    onProblem(new ReceiptError(large ? "size" : "type"))
  }

  const needsFolder = access !== null && access !== "ready" && Boolean(picked || path)

  return (
    <FormSection title="Receipt">
      {path && !picked && access === "ready" && (
        <Stored key={path} path={path} onFolderLost={() => setChecks((count) => count + 1)} />
      )}
      {path && !picked && <p className="nx-muted nx-wrap">{path}</p>}
      {picked && (
        <>
          {SHOWN_INLINE.includes(picked.type) && <Picture file={picked} />}
          <p className="nx-wrap">
            {picked.name} ({formatFileSize(picked.size)}) is saved with the expense.
            {path && " The current receipt's file stays in the folder."}
          </p>
        </>
      )}

      {needsFolder && (
        <div className="nx-receipt-folder">
          <p>
            {access === "choose"
              ? `The browser can't see which folder ${store.fileName} is in, so choose it for receipts to be kept beside it.`
              : "The browser needs your permission to use the receipts folder."}
          </p>
          <Button onClick={connect}>
            {access === "choose" ? "Choose folder…" : "Allow access"}
          </Button>
        </div>
      )}
      <p className="nx-receipt-status" role="status">
        {answer}
        {!path && saved && !picked && (
          <span> The receipt comes off when you save. Its file stays in the folder.</span>
        )}
      </p>
      <p className="nx-receipt-status nx-problem-text" role="alert">
        {problem && `${problem.message} You can save the expense without this receipt.`}
      </p>

      <FileInput
        accept={ACCEPT}
        maxSize={MAX_BYTES}
        value={[]}
        onValueChange={(files) => files[0] && choose(files[0])}
        onReject={reject}
        announcement={() => null}
      >
        <FileInputDropzone pasteTarget="document" className="nx-receipt-drop">
          <div ref={chooser}>
            <FileInputTrigger>{picked || path ? "Replace file" : "Choose file"}</FileInputTrigger>
          </div>
          <p className="nx-muted">
            Or drop or paste one here. JPEG, PNG, WebP, HEIC or PDF, up to 20 MB.
          </p>
        </FileInputDropzone>
      </FileInput>
      <div className="nx-head-actions">
        <FileInput
          className="nx-camera"
          accept="image/*"
          capture="environment"
          maxSize={MAX_BYTES}
          value={[]}
          onValueChange={(files) => files[0] && choose(files[0])}
          onReject={reject}
          announcement={() => null}
        >
          <FileInputTrigger>Take a photo</FileInputTrigger>
        </FileInput>
        {picked && (
          <Button
            onClick={() => {
              flushSync(() => {
                onPick(null)
                onProblem(null)
              })
              focusChooser()
            }}
          >
            Don't attach this file
          </Button>
        )}
        {!picked && path && (
          <Button
            onClick={() => {
              flushSync(() => onPathChange(null))
              keep.current?.focus()
            }}
          >
            Remove receipt
          </Button>
        )}
        {!picked && !path && saved && (
          <Button
            ref={keep}
            onClick={() => {
              flushSync(() => onPathChange(saved))
              focusChooser()
            }}
          >
            Keep receipt
          </Button>
        )}
      </div>
      {path && !picked && (
        <p className="nx-muted">Removing a receipt keeps its file in the folder.</p>
      )}
    </FormSection>
  )
}
