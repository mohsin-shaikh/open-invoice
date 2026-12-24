// What Settings → Assistant holds. It reads and writes the choice and the model, never the books.

import { Button } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { useEffect, useSyncExternalStore } from "react"
import { assistantChoice, type Choice } from "./choice"
import { ChooseModel, CodeForm } from "./ChooseModel"
import { assistantModel, type FilesState } from "./model"

function filesLine(files: FilesState) {
  switch (files.status) {
    case "unknown":
      return "Checking…"
    case "absent":
      return "Not downloaded."
    case "present":
      return "Downloaded."
    case "downloading":
      return `Downloading, ${files.percent}%`
    case "failed":
      return `Couldn't download: ${files.error}`
  }
}

function OfflineModel({ choice, model }: { choice: Choice; model: typeof assistantModel }) {
  const { keepOffline } = useSyncExternalStore(choice.subscribe, choice.getState)
  const files = useSyncExternalStore(model.subscribe, model.getFiles)

  useEffect(() => void model.checkDownloaded(), [model])

  return (
    <div className="assistant-offline">
      <Field className="assistant-option">
        <Switch
          checked={keepOffline}
          onCheckedChange={(on) => {
            choice.setKeepOffline(on)
            if (on) model.download()
            else void model.removeDownload()
          }}
        >
          <SwitchThumb />
        </Switch>
        <div>
          <FieldLabel>Keep the offline model on this computer</FieldLabel>
          <FieldDescription>A {model.size} download, so commands still work without a connection.</FieldDescription>
        </div>
      </Field>
      {files.status === "downloading" && (
        <Progress value={files.percent} aria-label="Download">
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      )}
      <p className="muted" role="status">
        {filesLine(files)}
      </p>
      {keepOffline && (files.status === "absent" || files.status === "failed") && (
        <Button onClick={() => model.download()}>Download now</Button>
      )}
    </div>
  )
}

export default function AssistantOptions({
  choice = assistantChoice,
  model = assistantModel,
}: {
  choice?: Choice
  model?: typeof assistantModel
}) {
  const { model: chosen, code } = useSyncExternalStore(choice.subscribe, choice.getState)
  return (
    <div className="assistant-options">
      <p>Which model plans your commands. This is kept in this browser, not in your database file.</p>
      <ChooseModel choice={choice} size={model.size} />
      {chosen === "online" && (
        <>
          <CodeForm choice={choice} submit="Save code" onSaved={() => {}} onRemove={() => choice.setCode("")} />
          {!code && <p className="muted">With no access code, commands use the on-device model.</p>}
        </>
      )}
      {chosen !== "online" && code && <Button onClick={() => choice.setCode("")}>Remove access code</Button>}
      {chosen === "online" && <OfflineModel choice={choice} model={model} />}
    </div>
  )
}
