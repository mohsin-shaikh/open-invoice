import {
  Combobox,
  ComboboxClear,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox"
import type { Client } from "../client"

type Props = {
  clients: Client[]
  value: string | null
  onChange: (client: Client | null) => void
  onCreate: (name: string) => Promise<unknown>
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

function ClientPicker({ clients, value, onChange, onCreate }: Props) {
  const byId = new Map(clients.map((client) => [client.id, client]))

  return (
    <Combobox
      value={value && byId.has(value) ? value : null}
      onValueChange={(id) => onChange((id && byId.get(id)) || null)}
      itemToLabel={(id) => byId.get(id)?.name ?? ""}
      autoHighlight
    >
      <ComboboxLabel>Saved client</ComboboxLabel>
      <div className="combo-row">
        <ComboboxInput placeholder="Search by name or email" />
        <ComboboxClear aria-label="Clear client">
          <XIcon />
        </ComboboxClear>
        <ComboboxTrigger aria-label="Show clients" />
      </div>
      <ComboboxContent>
        <ComboboxEmpty>No saved client matches.</ComboboxEmpty>
        <ComboboxList>
          {clients.map((client) => (
            <ComboboxItem
              key={client.id}
              value={client.id}
              label={client.name}
              keywords={client.email ? [client.email] : []}
            >
              <span className="option-text">
                {client.name}
                {client.email && (
                  <span className="muted" aria-hidden="true">
                    {" "}
                    {client.email}
                  </span>
                )}
              </span>
              <ComboboxItemIndicator />
            </ComboboxItem>
          ))}
          <ComboboxCreate onCreate={(query) => onCreate(query.trim())}>
            {(state) =>
              state.pending ? `Adding “${state.query}”…` : `Add “${state.query}” as a client`
            }
          </ComboboxCreate>
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

export { ClientPicker }
