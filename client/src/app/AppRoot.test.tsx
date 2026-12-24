import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test } from "vitest"
import { closeBooks, renderBooks } from "../test/books"
import { AppRoot } from "./AppRoot"
import { createDatabase } from "./testing"

afterEach(closeBooks)

test("the app mounts at the root", async () => {
  window.history.replaceState(null, "", "/")
  const user = userEvent.setup()
  render(<AppRoot />)
  await createDatabase(user)
  await user.click(screen.getByRole("button", { name: "Close file" }))
  await screen.findByRole("button", { name: "Reopen books.db" })
})

test.each([
  ["/", "Home"],
  ["/invoices", "Invoices"],
  ["/invoices/new", "New invoice"],
  ["/settings", "Business"],
  ["/settings/business", "Business"],
  ["/settings/invoices", "Invoicing"],
  ["/settings/numbering", "Numbering"],
  ["/settings/taxes", "Taxes"],
  ["/settings/modules", "Settings"],
  ["/settings/files", "Settings"],
  ["/settings/import", "Import"],
  ["/settings/assistant", "Settings"],
  ["/reports/profit", "Profit and loss"],
  ["/next", "Page not found"],
  ["/next/invoices", "Page not found"],
])("%s opens directly by its address", async (path, title) => {
  await renderBooks(path)
  expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy()
  expect(window.location.pathname).toBe(path)
})
