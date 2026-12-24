import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { saveParty } from "../../db/repos/parties"
import { renderWithStore } from "../test-utils"
import { ReminderDialog } from "."

afterEach(() => vi.restoreAllMocks())

function Harness() {
  const [id, setId] = useState<string | null>(null)
  return (
    <>
      <button onClick={() => setId("inv")}>Remind</button>
      <ReminderDialog invoiceId={id} onClose={() => setId(null)} />
    </>
  )
}

async function open({ email = true } = {}) {
  const view = await renderWithStore(<Harness />)
  const { store, client, item } = view
  await act(() =>
    store.write((db) => {
      if (!email) saveParty(db, { id: client, email: null })
      saveDraft(db, {
        id: "inv",
        type: "invoice",
        party_id: client,
        issue_date: "2020-01-01",
        due_date: "2020-02-01",
        lines: [{ id: "l", item_id: item, quantity: "2", unit_price: "120" }],
      })
      issueDocument(db, "inv")
    }),
  )
  await view.user.click(screen.getByRole("button", { name: "Remind" }))
  await screen.findByRole("dialog", { name: "Payment reminder" })
  return view
}

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const mail = () => screen.getByRole("link", { name: "Open in mail app" })
// jsdom can't follow a mailto link.
const stay = (event: Event) => event.preventDefault()

test("it is filled in, and opening the mail app is noted without claiming it was sent", async () => {
  const { user } = await open()
  expect(field("To").value).toBe("ap@globex.test")
  expect(field("Subject").value).toBe("Reminder: invoice INV-0001 from Acme")
  expect(field("Message").value).toContain("Hi Hank,")
  expect(field("Message").value).toContain("$240.00")
  expect(screen.queryByText(/Last opened/)).toBeNull()
  expect(mail().getAttribute("href")).toMatch(/^mailto:ap@globex\.test\?subject=Reminder%3A/)

  window.addEventListener("click", stay)
  await user.click(mail())
  window.removeEventListener("click", stay)
  expect(await screen.findByText(/^Last opened /)).toBeTruthy()
  expect(screen.getByRole("dialog").textContent).not.toMatch(/reminder (was )?sent|last sent/i)
  expect(
    screen.getByRole("link", { name: "save invoice INV-0001 as PDF" }).getAttribute("href"),
  ).toBe("/next/invoices/inv/print")
})

test("copy says it worked only when it did", async () => {
  const { user } = await open()
  const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("no"))
  await user.click(screen.getByRole("button", { name: "Copy" }))
  expect(screen.getByRole("status").textContent).toMatch(/^Couldn't copy/)
  write.mockResolvedValueOnce()
  await user.click(screen.getByRole("button", { name: "Copy" }))
  expect(screen.getByRole("status").textContent).toBe("Copied the subject and message.")
  expect(write).toHaveBeenLastCalledWith(
    `Reminder: invoice INV-0001 from Acme\n\n${field("Message").value}`,
  )
})

test("a missing address is said, and a message too long for a link points to Copy", async () => {
  const { user } = await open({ email: false })
  expect(field("To").value).toBe("")
  expect(screen.getByText("This client has no email address. Type one here.")).toBeTruthy()
  await user.click(field("Message"))
  await user.paste("x".repeat(2000))
  expect(screen.getByRole("alert").textContent).toContain("Use Copy")
  expect(screen.queryByRole("link", { name: "Open in mail app" })).toBeNull()
})

test("Escape closes it without asking and returns the focus", async () => {
  await open()
  const user = userEvent.setup()
  await user.type(field("Subject"), " edited")
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remind" }))
})
