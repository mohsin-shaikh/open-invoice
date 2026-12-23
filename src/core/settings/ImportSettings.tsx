import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { useStore } from "../../db/hooks"
import { backupBeforeImport, BackupError } from "../../storage/backups"
import { useHeadingFocus } from "../useHeadingFocus"
import { planImport, writeImport, type ImportKind, type ImportPlan } from "./importCsv"
import { SettingsFrame } from "./SettingsFrame"

const kinds = [
  { value: "parties", label: "Clients and suppliers" },
  { value: "items", label: "Items" },
] as const

export function ImportSettings() {
  const store = useStore()
  const heading = useHeadingFocus()
  const [kind, setKind] = useState<ImportKind>("parties")
  const [fileName, setFileName] = useState("")
  const [text, setText] = useState("")
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)

  const preview = async (nextText: string, nextKind: ImportKind) => {
    if (!nextText) {
      setPlan(null)
      return
    }
    const next = await store.query({
      key: `import-plan:${nextKind}:${nextText}`,
      areas: ["parties", "items", "settings"],
      read: (db) => planImport(nextText, nextKind, db),
    })
    setPlan(next)
  }

  const choose = async (file: File) => {
    setProblem("")
    const next = await file.text()
    setFileName(file.name)
    setText(next)
    await preview(next, kind)
  }

  const changeKind = async (value: string | null) => {
    if (value !== "parties" && value !== "items") return
    setKind(value)
    setProblem("")
    await preview(text, value)
  }

  const adds = plan?.ok ? plan.rows.filter((row) => row.action === "add") : []

  const run = async () => {
    if (!plan?.ok || !adds.length) return
    setProblem("")
    setBusy(true)
    try {
      await backupBeforeImport(store)
      await store.write((db, actor) => {
        const latest = planImport(text, kind, db)
        if (!latest.ok) throw new Error(latest.reason)
        writeImport(db, latest.rows, actor)
      })
      toast("Import finished")
      await preview(text, kind)
    } catch (error) {
      setProblem(
        error instanceof BackupError
          ? error.message
          : "Couldn't import the file. Try again.",
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Import
          </h1>
        </div>
        <p>Import one CSV of clients, suppliers, or items. Issued invoices and payments stay as they are.</p>
        <Field>
          <FieldLabel>What is in this file</FieldLabel>
          <RadioGroup value={kind} onValueChange={(value) => void changeKind(value)}>
            {kinds.map((option) => (
              <label data-slot="label" key={option.value}>
                <Radio value={option.value}>
                  <RadioIndicator />
                </Radio>
                {option.label}
              </label>
            ))}
          </RadioGroup>
        </Field>
        <FileInput
          accept={[".csv", "text/csv"]}
          value={[]}
          onValueChange={(files) => files[0] && void choose(files[0])}
          onReject={() => setProblem("Choose a CSV file.")}
        >
          <FileInputTrigger>Choose CSV</FileInputTrigger>
        </FileInput>
        {fileName && <p className="nx-muted">{fileName}</p>}
        {plan && !plan.ok && (
          <p className="nx-problem" role="alert">
            {plan.reason}
          </p>
        )}
        {plan?.ok && (
          <div className="nx-table-wrap">
            <table className="nx-table" aria-label="Import preview">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Name</th>
                  <th scope="col">Action</th>
                  <th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((row) => (
                  <tr key={row.line}>
                    <td>{row.line}</td>
                    <td>{row.name || "–"}</td>
                    <td>{row.action === "add" ? "Add" : row.action === "skip" ? "Skip" : "Error"}</td>
                    <td>{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="nx-problem" role="alert">
          {problem}
        </p>
        <Button disabled={!adds.length || busy} onClick={() => void run()}>
          Import
        </Button>
      </div>
    </SettingsFrame>
  )
}
