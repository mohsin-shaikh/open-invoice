import { act, screen, waitFor, within } from "@testing-library/react"
import { Toast, ToastAction, ToastRegion, ToastTitle, toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import type { DocumentDraft } from "../../db/repos/documents"
import { renderWithStore } from "../test-utils"
import { DraftForm } from "./DraftForm"
import { useDraft } from "./useDraft"

afterEach(() => void toast.dismiss())

const initial: DocumentDraft = {
  type: "invoice",
  party_id: null,
  currency: "USD",
  lines: [{ id: "one", kind: "item", name: "Retainer", quantity: "1", unit_price: "10" }],
}

// As a form that saves only when asked would use it: no saver and no dates.
let latest = initial
function Harness() {
  const form = useDraft(initial, (draft) => (latest = draft))
  return (
    <>
      <DraftForm form={form} label="Schedule" />
      <ToastRegion>
        {(item) => (
          <Toast>
            <ToastTitle />
            {item.action && <ToastAction />}
          </Toast>
        )}
      </ToastRegion>
    </>
  )
}

test("edits a draft with nothing to save it and no dates", async () => {
  const { user, client, item } = await renderWithStore(<Harness />)
  await screen.findByRole("form", { name: "Schedule" })
  const pick = async (label: string, option: string, inside = document.body) => {
    await user.click(within(inside).getByRole("combobox", { name: label }))
    await user.click(await screen.findByRole("option", { name: new RegExp(option) }))
  }

  await pick("Client", "Globex")
  await waitFor(() => expect(latest.is_exempt).toBe(true))
  expect(latest.party_id).toBe(client)

  await user.click(screen.getByRole("button", { name: "Add line" }))
  const added = () => screen.getByRole("group", { name: "Line 2" })
  await waitFor(() => expect(added()).toBeTruthy())
  await pick("Item", "Consulting", added())
  await waitFor(() => expect(latest.lines[1].item_id).toBe(item))

  await user.click(screen.getByRole("button", { name: "Remove line 2" }))
  expect(latest.lines).toHaveLength(1)
  await act(async () => user.click(await screen.findByRole("button", { name: "Undo" })))
  expect(latest.lines.map((line) => line.name)).toEqual(["Retainer", "Consulting"])

  await pick("Currency", "EUR")
  // The item has no price in euros, and what was typed stays.
  await waitFor(() => expect(latest.currency).toBe("EUR"))
  expect(latest.lines.map((line) => line.unit_price)).toEqual(["10", ""])
  expect(latest.due_date).toBeUndefined()
  expect(latest.issue_date).toBeUndefined()
  // The preview draws without dates too.
  const preview = screen.getByRole("region", { name: "Preview" })
  await waitFor(() => expect(within(preview).getAllByText("Retainer")).toBeTruthy())
})
