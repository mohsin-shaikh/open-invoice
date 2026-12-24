import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import type { AppModule, ModuleId } from "./modules"

export type ModuleSettingsProps = {
  modules: readonly AppModule[]
  enabled: readonly ModuleId[]
  onChange: (id: ModuleId, on: boolean) => void
}

export function ModuleSettings({ modules, enabled, onChange }: ModuleSettingsProps) {
  return (
    <section className="nx-section" aria-labelledby="nx-modules-title">
      <h2 id="nx-modules-title">Modules</h2>
      <p className="nx-muted">Turning a module off hides its data. Nothing is deleted.</p>
      <ul className="nx-modules">
        {modules.map(({ id, name, description, settings: Settings }) => {
          const on = enabled.includes(id)
          return (
            <li key={id}>
              <Field className="nx-module">
                <Switch
                  checked={on}
                  onCheckedChange={(checked) => onChange(id, checked)}
                >
                  <SwitchThumb />
                </Switch>
                <div>
                  <FieldLabel>{name}</FieldLabel>
                  <FieldDescription>{description}</FieldDescription>
                </div>
              </Field>
              {on && Settings && <Settings />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
