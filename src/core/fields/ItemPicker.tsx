import { toast } from "@ui-sdk/react/toast"
import { useQuery, useStore } from "../../db/hooks"
import { getItem, itemsQuery, saveItem, type ItemWithPrices } from "../../db/repos/items"
import type { LabelledProps } from "./Labelled"
import { SearchPicker } from "./SearchPicker"

export type ItemPickerProps = Omit<LabelledProps, "label"> & {
  label?: string
  value: string | null
  onValueChange: (id: string | null, item: ItemWithPrices | null) => void
  id?: string
  disabled?: boolean
}

export function ItemPicker({ label = "Item", value, onValueChange, ...field }: ItemPickerProps) {
  const store = useStore()
  const { data, error } = useQuery(itemsQuery({ includeArchived: true }))
  if (error) throw error
  const items = data ?? []

  const create = async (name: string) => {
    try {
      const item = await store.write(
        (db, actor) => getItem(db, saveItem(db, { type: "service", name }, actor))!,
      )
      onValueChange(item.id, item)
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
      options={items
        .filter((item) => !item.archived_at || item.id === value)
        .map((item) => ({ value: item.id, label: item.name, detail: item.sku ?? undefined }))}
      onValueChange={(id) => onValueChange(id, items.find((item) => item.id === id) ?? null)}
      onCreate={create}
      emptyText="No items yet. Type a name to add one."
      placeholder="Search by name or SKU"
    />
  )
}
