import { toast } from "@ui-sdk/react/toast"
import { useRef, type KeyboardEvent } from "react"
import { flushSync } from "react-dom"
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

/** The item a scanned code names, as `findByCode` would: its barcode, else its SKU ignoring case. */
function byCode(items: readonly ItemWithPrices[], code: string) {
  if (!code) return undefined
  const usable = items.filter((item) => !item.archived_at)
  const wanted = code.toLowerCase()
  return (
    usable.find((item) => item.barcode === code) ??
    usable.find((item) => item.sku?.toLowerCase() === wanted)
  )
}

export function ItemPicker({ label = "Item", value, onValueChange, ...field }: ItemPickerProps) {
  const store = useStore()
  const { data, error } = useQuery(itemsQuery({ includeArchived: true }))
  const arrowed = useRef(false)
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

  // A scanner types a code and Enter at once. Taken here, before the list sees it, so that the item
  // with that code is picked, never whatever the list happens to have highlighted.
  const takeCode = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") arrowed.current = true
    const input = event.target
    if (event.key !== "Enter" || arrowed.current || !(input instanceof HTMLInputElement)) return
    const found = byCode(items, input.value.trim())
    if (!found) return
    event.preventDefault()
    event.stopPropagation()
    flushSync(() => onValueChange(found.id, found))
    // Leaving closes the list and puts the chosen item's name in the field.
    input.blur()
    input.focus()
  }

  return (
    <div
      style={{ display: "contents" }}
      onKeyDownCapture={takeCode}
      onInputCapture={() => {
        arrowed.current = false
      }}
    >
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
    </div>
  )
}
