import { Button } from "@ui-sdk/react/button"
import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { useStore } from "../../db/hooks"
import { saveLogo } from "../../db/repos/settings"
import { undoToast } from "../fields"
import { FormSection } from "../FormPage"
import { LOGO_TYPES, LogoError, prepareLogo, WRONG_TYPE } from "./logo"

export function LogoSetting({ logo }: { logo: string | null }) {
  const store = useStore()
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)

  const keep = (dataUrl: string | null) =>
    store.write((db, actor) => saveLogo(db, dataUrl, actor))

  const run = async (change: () => Promise<void>) => {
    setProblem("")
    setBusy(true)
    try {
      await change()
    } catch (error) {
      if (!(error instanceof LogoError)) console.error(error)
      setProblem(error instanceof LogoError ? error.message : "Couldn't save the logo. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const choose = (file: File) =>
    run(async () => {
      await keep(await prepareLogo(file))
      toast("Logo saved")
    })

  const remove = () =>
    run(async () => {
      const previous = logo
      await keep(null)
      undoToast("Logo removed", () => keep(previous))
    })

  return (
    <FormSection
      title="Logo"
      description="Saved as soon as you choose it. Invoices already issued keep the logo they were issued with."
    >
      {logo ? (
        <img className="nx-logo-preview" src={logo} alt="Your logo" />
      ) : (
        <p className="nx-muted">No logo.</p>
      )}
      <div className="nx-head-actions">
        <FileInput
          accept={LOGO_TYPES}
          value={[]}
          onValueChange={(files) => files[0] && void choose(files[0])}
          onReject={() => setProblem(WRONG_TYPE)}
        >
          <FileInputTrigger disabled={busy}>
            {logo ? "Replace logo" : "Choose logo"}
          </FileInputTrigger>
        </FileInput>
        {logo && (
          <Button
            disabled={busy}
            data-agent-confirm="Removes the logo from new invoices"
            onClick={() => void remove()}
          >
            Remove logo
          </Button>
        )}
      </div>
      <p className="nx-problem" role="alert">
        {problem}
      </p>
    </FormSection>
  )
}
