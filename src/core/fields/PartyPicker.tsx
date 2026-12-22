import { toast } from "@ui-sdk/react/toast"
import { useQuery, useStore } from "../../db/hooks"
import { getParty, partiesQuery, saveParty, type Party } from "../../db/repos/parties"
import type { LabelledProps } from "./Labelled"
import { SearchPicker } from "./SearchPicker"

export type PartyPickerProps = Omit<LabelledProps, "label"> & {
  label?: string
  role?: "client" | "supplier"
  value: string | null
  onValueChange: (id: string | null, party: Party | null) => void
  id?: string
  disabled?: boolean
}

export function PartyPicker({
  role = "client",
  label = role === "client" ? "Client" : "Supplier",
  value,
  onValueChange,
  ...field
}: PartyPickerProps) {
  const store = useStore()
  const { data, error } = useQuery(partiesQuery({ role, includeArchived: true }))
  if (error) throw error
  const parties = data ?? []

  const create = async (name: string) => {
    try {
      const party = await store.write((db, actor) => {
        const flag = role === "client" ? { is_client: true } : { is_supplier: true }
        return getParty(db, saveParty(db, { name, ...flag }, actor))!
      })
      onValueChange(party.id, party)
    } catch (failure) {
      console.error(failure)
      toast(`Couldn't add ${name}`)
    }
  }

  return (
    <SearchPicker
      {...field}
      label={label}
      value={value}
      options={parties
        .filter((party) => !party.archived_at || party.id === value)
        .map((party) => ({
          value: party.id,
          label: party.name,
          detail: party.email ?? undefined,
        }))}
      onValueChange={(id) => onValueChange(id, parties.find((party) => party.id === id) ?? null)}
      onCreate={create}
      emptyText={`No ${role}s yet. Type a name to add one.`}
      placeholder="Search by name or email"
    />
  )
}
