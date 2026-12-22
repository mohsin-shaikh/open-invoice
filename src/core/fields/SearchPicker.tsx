import {
  Combobox,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox"
import { useEffect, useState } from "react"
import { Labelled, type LabelledProps } from "./Labelled"

export type PickerOption = { value: string; label: string; detail?: string }

export type SearchPickerProps = LabelledProps & {
  options: readonly PickerOption[]
  value: string | null
  onValueChange: (value: string | null) => void
  /** Offered when what was typed names no option. */
  onCreate?: (name: string) => unknown
  createLabel?: (name: string) => string
  emptyText?: string
  id?: string
  placeholder?: string
  disabled?: boolean
}

// Only this many are in the page at once, so a long list stays quick.
const LIMIT = 50

function search(options: readonly PickerOption[], query: string) {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return options
  const ranked: PickerOption[][] = [[], [], []]
  for (const option of options) {
    const label = option.label.toLowerCase()
    if (label === wanted) ranked[0].push(option)
    else if (label.startsWith(wanted)) ranked[1].push(option)
    else if (`${label} ${option.detail?.toLowerCase() ?? ""}`.includes(wanted)) {
      ranked[2].push(option)
    }
  }
  return ranked.flat()
}

export function SearchPicker({
  options,
  value,
  onValueChange,
  onCreate,
  createLabel = (name) => `Create “${name}”`,
  emptyText = "Nothing to choose from.",
  id,
  placeholder,
  disabled,
  ...field
}: SearchPickerProps) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [byAgent, setByAgent] = useState(false)
  const selected = options.find((option) => option.value === value)
  const matches = search(options, query)
  const typed = query.trim()
  const exact = options.some((option) => option.label.toLowerCase() === typed.toLowerCase())
  // An agent can only choose an option, so a name it searches for is one. A person gets "Create …".
  const creating = Boolean(byAgent && onCreate && typed && !exact)
  const shown = matches.slice(0, LIMIT)
  if (!query && selected && !shown.includes(selected)) shown.unshift(selected)
  if (creating) shown.push({ value: typed, label: typed })
  if (pending && !shown.some((option) => option.value === pending)) shown.push({ value: pending, label: pending })
  useEffect(() => {
    if (selected) setPending(null)
  }, [selected])

  return (
    <Labelled {...field}>
      <Combobox
        value={selected?.value ?? pending}
        onValueChange={(next) => {
          if (typeof next === "string" && creating && next === typed && !options.some((option) => option.value === next)) {
            setPending(typed)
            void Promise.resolve(onCreate?.(typed)).finally(() => setPending(null))
            return
          }
          onValueChange(typeof next === "string" ? next : null)
        }}
        itemToLabel={(item) =>
          options.find((option) => option.value === item)?.label ??
          (item === pending || (creating && item === typed) ? (pending ?? typed) : "")
        }
        filter={false}
        autoHighlight
        disabled={disabled}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setQuery("")
        }}
        onQueryChange={(next, { reason }) => {
          // The chosen option's label is written here too, which mustn't filter the list. When the value
          // changes from outside that's also "imperative", but the list is closed; an agent opens it first.
          const agent = reason === "imperative" && open
          // An agent's search for a whole label arrives as that option's value.
          const text = agent ? (options.find((option) => option.value === next)?.label ?? next) : next
          setQuery(reason === "input-change" || agent ? text : "")
          setByAgent(agent)
        }}
      >
        <div className="nx-picker">
          <ComboboxInput id={id} placeholder={placeholder} />
          <ComboboxTrigger aria-label={`Show ${field.label.toLowerCase()} choices`} />
        </div>
        <ComboboxContent className="nx-options">
          <ComboboxEmpty>{options.length ? "Nothing matches." : emptyText}</ComboboxEmpty>
          <ComboboxList>
            {shown.map((option) => (
              <ComboboxItem key={option.value} value={option.value} label={option.label}>
                <span>
                  {option.label}
                  {option.detail && (
                    <span className="nx-muted" aria-hidden="true">
                      {" "}
                      {option.detail}
                    </span>
                  )}
                </span>
                <ComboboxItemIndicator />
              </ComboboxItem>
            ))}
            {onCreate && (
              <ComboboxCreate
                onCreate={async (name) => {
                  await onCreate(name.trim())
                  setQuery("")
                  setOpen(false)
                }}
              >
                {(state) => createLabel(state.query.trim())}
              </ComboboxCreate>
            )}
          </ComboboxList>
          {matches.length > LIMIT && (
            <p className="nx-more nx-muted">Type to search all {matches.length}.</p>
          )}
        </ComboboxContent>
      </Combobox>
    </Labelled>
  )
}
