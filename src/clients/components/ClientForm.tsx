import { Field, FieldGroup, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Textarea } from "@ui-sdk/react/textarea"
import type { Client } from "../client"

type Props = {
  id: string
  client: Client
  onChange: (client: Client) => void
  onSubmit: () => void
}

function ClientForm({ id, client, onChange, onSubmit }: Props) {
  const set = <K extends keyof Client>(key: K, value: Client[K]) =>
    onChange({ ...client, [key]: value })

  return (
    <form
      id={id}
      className="section client-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel>Name</FieldLabel>
          <Input
            value={client.name}
            required
            autoComplete="organization"
            onValueChange={(value) => set("name", value)}
          />
        </Field>
        <Field>
          <FieldLabel>Email</FieldLabel>
          <Input type="email" value={client.email} onValueChange={(value) => set("email", value)} />
        </Field>
        <Field>
          <FieldLabel>Address</FieldLabel>
          <Textarea
            value={client.address}
            autoResize
            onValueChange={(value) => set("address", value)}
          />
        </Field>
      </FieldGroup>
    </form>
  )
}

export { ClientForm }
