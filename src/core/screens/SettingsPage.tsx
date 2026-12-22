import { toast } from "@ui-sdk/react/toast"
import { useQuery, useStore } from "../../db/hooks"
import { modulesQuery, setModule } from "../../db/repos/settings"
import type { AppModule, ModuleId } from "../modules"
import { ModuleSettings } from "../ModuleSettings"

export function SettingsPage({ modules }: { modules: readonly AppModule[] }) {
  const store = useStore()
  const { data: enabled, error } = useQuery(modulesQuery)
  if (error) throw error

  const change = (id: ModuleId, on: boolean) =>
    store
      .write((db, actor) => setModule(db, id, on, actor))
      .catch((failure: unknown) => {
        console.error(failure)
        toast("Couldn't change the modules")
      })

  return (
    <div className="nx-page">
      <div className="nx-head">
        <h1>Settings</h1>
      </div>
      {enabled && <ModuleSettings modules={modules} enabled={enabled} onChange={change} />}
    </div>
  )
}
