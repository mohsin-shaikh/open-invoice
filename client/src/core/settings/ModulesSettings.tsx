import { toast } from "@ui-sdk/react/toast"
import { useContext } from "react"
import { useStore } from "../../db/hooks"
import { modulesQuery, setModule } from "../../db/repos/settings"
import { ModulesContext, type ModuleId } from "../modules"
import { ModuleSettings } from "../ModuleSettings"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { SettingsFrame } from "./SettingsFrame"

export function ModulesSettings() {
  const store = useStore()
  const modules = useContext(ModulesContext)
  const enabled = useRead(modulesQuery)
  const heading = useHeadingFocus()

  const change = (id: ModuleId, on: boolean) =>
    store
      .write((db, actor) => setModule(db, id, on, actor))
      .catch((failure: unknown) => {
        console.error(failure)
        toast("Couldn't change the modules")
      })

  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Settings
          </h1>
        </div>
        {enabled && <ModuleSettings modules={modules} enabled={enabled} onChange={change} />}
      </div>
    </SettingsFrame>
  )
}
