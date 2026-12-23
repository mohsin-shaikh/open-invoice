import { findCountryPack, taxLevelLabel } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState, type ReactNode } from "react"
import { useStore } from "../../db/hooks"
import { organizationQuery } from "../../db/repos/settings"
import {
  archiveTaxGroup,
  archiveTaxRate,
  taxGroupsQuery,
  taxRatesQuery,
  type TaxGroup,
} from "../../db/repos/taxes"
import { undoToast } from "../fields"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { combinedRate } from "./rates"
import { SettingsFrame } from "./SettingsFrame"
import { GroupForm, RateForm } from "./TaxForms"

const everyRate = taxRatesQuery({ includeArchived: true })
const everyGroup = taxGroupsQuery({ includeArchived: true })

type Item = { id: string; name: string; archived_at: string | null }

type TaxListProps<T extends Item> = {
  title: string
  kind: string
  description: string
  items: readonly T[]
  detail: (item: T) => ReactNode
  empty: string
  archive: typeof archiveTaxRate
  form: (item: T | undefined, onClose: () => void) => ReactNode
}

function TaxList<T extends Item>({
  title,
  kind,
  description,
  items,
  detail,
  empty,
  archive,
  form,
}: TaxListProps<T>) {
  const store = useStore()
  const [editing, setEditing] = useState<T | "new" | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const add = useRef<HTMLButtonElement>(null)
  const shown = items.filter((item) => showArchived || !item.archived_at)
  const archived = items.filter((item) => item.archived_at).length

  const set = (item: T, on: boolean) =>
    store.write((db, actor) => archive(db, item.id, actor, on))

  const change = (item: T, on: boolean) => {
    set(item, on).then(
      () => {
        if (!on) return void toast(`Restored ${item.name}`)
        add.current?.focus()
        undoToast(`Archived ${item.name}`, () => set(item, false))
      },
      (error: unknown) => {
        console.error(error)
        toast(`Couldn't change ${item.name}`)
      },
    )
  }

  return (
    <section className="nx-section" aria-label={title}>
      <div className="nx-head">
        <h2>{title}</h2>
        <Button ref={add} onClick={() => setEditing("new")}>
          Add {kind}
        </Button>
      </div>
      <p className="nx-muted">{description}</p>
      {shown.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <ul className="nx-taxes">
          {shown.map((item) => (
            <li key={item.id}>
              <div>
                <p className="nx-tax-name">
                  {item.name}
                  {item.archived_at && <span className="nx-muted"> (archived)</span>}
                </p>
                <p className="nx-muted">{detail(item)}</p>
              </div>
              <div className="nx-head-actions">
                <Button aria-label={`Edit ${kind} ${item.name}`} onClick={() => setEditing(item)}>
                  Edit
                </Button>
                {item.archived_at ? (
                  <Button
                    aria-label={`Restore ${kind} ${item.name}`}
                    onClick={() => change(item, false)}
                  >
                    Restore
                  </Button>
                ) : (
                  <Button
                    aria-label={`Archive ${kind} ${item.name}`}
                    data-agent-confirm={`Removes the ${kind} ${item.name} from new documents`}
                    onClick={() => change(item, true)}
                  >
                    Archive
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {(archived > 0 || showArchived) && (
        <label data-slot="label" className="nx-option">
          <Switch checked={showArchived} onCheckedChange={setShowArchived}>
            <SwitchThumb />
          </Switch>
          Show archived {title.toLowerCase()}
        </label>
      )}
      {editing !== null && form(editing === "new" ? undefined : editing, () => setEditing(null))}
    </section>
  )
}

const groupDetail = (group: TaxGroup) =>
  `${combinedRate(group.rates.map(({ rate }) => rate))}%: ${group.rates
    .map((rate) => `${rate.name} ${rate.rate}%${rate.archived_at ? " (archived)" : ""}`)
    .join(" + ")}`

export function TaxSettings() {
  const rates = useRead(everyRate)
  const groups = useRead(everyGroup)
  const organization = useRead(organizationQuery)
  const pack = organization && findCountryPack(organization.tax_country)
  const heading = useHeadingFocus()

  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Taxes
          </h1>
        </div>
        <p>
          Invoices already issued keep the rates they were issued with. Drafts use the new rate.
        </p>
        {rates && groups && pack && (
          <>
            <TaxList
              title="Taxes"
              kind="tax"
              description="What you charge on an invoice line: one rate, or several together."
              items={groups}
              detail={groupDetail}
              empty="No taxes yet."
              archive={archiveTaxGroup}
              form={(group, onClose) => (
                <GroupForm group={group} rates={rates} onClose={onClose} />
              )}
            />
            <TaxList
              title="Rates"
              kind="rate"
              description="The parts a tax is made of, so each can be reported on its own."
              items={rates}
              detail={(rate) => `${rate.rate}% · ${taxLevelLabel(pack, rate.jurisdiction)}`}
              empty="No rates yet."
              archive={archiveTaxRate}
              form={(rate, onClose) => (
                <RateForm rate={rate} levels={pack.tax_levels} onClose={onClose} />
              )}
            />
          </>
        )}
      </div>
    </SettingsFrame>
  )
}
