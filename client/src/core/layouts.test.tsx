import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createAgent } from "@ui-sdk/react/agent"
import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { useState } from "react"
import { expect, test, vi } from "vitest"
import { FieldRow, FormPage, FormSection, type FormError } from "./FormPage"
import { Money } from "./Money"
import { RecordPage } from "./RecordPage"
import { StatusBadge } from "./StatusBadge"

const agent = createAgent()

function Form({ onSave, onCancel }: { onSave: () => void; onCancel: () => void }) {
  const [name, setName] = useState("")
  const [errors, setErrors] = useState<FormError[]>([])
  return (
    <FormPage
      title="New client"
      errors={errors}
      onCancel={onCancel}
      onSubmit={() => {
        if (name) onSave()
        setErrors(name ? [] : [{ message: "Enter a name", fieldId: "name" }])
      }}
    >
      <FormSection title="Who">
        <FieldRow>
          <Field>
            <FieldLabel>Client name</FieldLabel>
            <Input id="name" value={name} onValueChange={setName} />
          </Field>
        </FieldRow>
      </FormSection>
    </FormPage>
  )
}

test("a failed save focuses the summary, whose links focus the field", async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  const onCancel = vi.fn()
  render(<Form onSave={onSave} onCancel={onCancel} />)
  const save = screen.getByRole("button", { name: "Save" })

  await user.click(save)
  const summary = screen.getByRole("heading", { name: "1 problem to fix" }).parentElement
  expect(document.activeElement).toBe(summary)
  await user.click(screen.getByRole("link", { name: "Enter a name" }))
  const input = screen.getByRole("textbox", { name: "Client name" })
  expect(document.activeElement).toBe(input)

  await user.type(input, "Globex{Enter}")
  expect(onSave).toHaveBeenCalledOnce()
  expect(screen.queryByRole("link", { name: "Enter a name" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Cancel" }))
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onSave).toHaveBeenCalledOnce()
})

test("an agent can fill in and save a form", async () => {
  const onSave = vi.fn()
  render(<Form onSave={onSave} onCancel={() => {}} />)
  const entries = agent.snapshot().filter((entry) => !entry.offPage)
  for (const entry of entries) expect(entry.label).toBeTruthy()

  let result = await agent.act({
      steps: [{ ref: "Client name", action: "setValue", args: ["Globex"] }],
    })
  expect(result.ok, result.error?.message).toBe(true)
  result = await agent.act({ steps: [{ ref: "Save", action: "press" }] })
  expect(result.ok, result.error?.message).toBe(true)
  expect(onSave).toHaveBeenCalledOnce()
})

test("record page puts the status and side column beside the document", () => {
  render(
    <RecordPage
      title="INV-0042"
      status={<StatusBadge label="Overdue" tone="bad" />}
      actions={<Button>Record payment</Button>}
      aside="History"
    >
      Document
    </RecordPage>,
  )
  expect(screen.getByRole("heading", { name: "INV-0042" })).toBeTruthy()
  expect(screen.getByText("Overdue").dataset.tone).toBe("bad")
  expect(screen.getByRole("complementary", { name: "Details" }).textContent).toBe("History")
  expect(screen.getByRole("button", { name: "Record payment" })).toBeTruthy()
})

test.each([
  [120000, "USD", "$1,200.00"],
  [-5, "USD", "-$0.05"],
  [1200, "JPY", "¥1,200"],
  [9007199254740991, "USD", "$90,071,992,547,409.91"],
])("money %i %s", (amount, currency, text) => {
  const { container } = render(<Money amount={amount} currency={currency} />)
  expect(container.textContent).toBe(text)
})
