import { useRef, useState, type KeyboardEvent } from "react"
import { flushSync } from "react-dom"
import { TextField } from "../fields"

/**
 * One field for a barcode scanner or a typed SKU. `onScan` answers with what it did, or null if no
 * item has the code. Codes are handled one at a time, in the order they were entered.
 */
export function ScanField({ onScan }: { onScan: (code: string) => Promise<string | null> }) {
  const [code, setCode] = useState("")
  const [said, setSaid] = useState({ text: "", problem: false })
  const queue = useRef(Promise.resolve())

  const scan = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return
    // Enter here never submits the form.
    event.preventDefault()
    const input = event.currentTarget
    const wanted = input.value.trim()
    if (!wanted) return
    // Cleared at once, so the next scan doesn't run on from this one.
    setCode("")
    setSaid({ text: "", problem: false })
    queue.current = queue.current
      .then(async () => {
        const done = await onScan(wanted)
        if (done !== null) return setSaid({ text: done, problem: false })
        setSaid({ text: `No item has the code ${wanted}.`, problem: true })
        // Unless the next one is already on its way in.
        if (input.value) return
        flushSync(() => setCode(wanted))
        input.select()
      })
      .catch((error: unknown) => {
        console.error(error)
        setSaid({ text: `Couldn't add ${wanted}.`, problem: true })
      })
  }

  return (
    <div className="nx-scan">
      <TextField
        label="Scan or add"
        description="A barcode or SKU, then Enter."
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="enter"
        value={code}
        onValueChange={setCode}
        onKeyDown={scan}
      />
      <p role="status" data-problem={said.problem || undefined}>
        {said.text}
      </p>
    </div>
  )
}
