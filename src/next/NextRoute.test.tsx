import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test } from "vitest"
import App from "../app/App"
import { renderApp, seed } from "../test/app"
import { createDatabase } from "./testing"

test("the app mounts the rewrite at /next, outside the old layout", async () => {
  window.history.replaceState(null, "", "/next")
  const user = userEvent.setup()
  render(<App />)
  await createDatabase(user)
  expect(document.querySelector(".app")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Close file" }))
  await screen.findByRole("button", { name: "Reopen books.db" })
})

test.each([
  ["/", "Dashboard"],
  ["/invoices", "Invoices"],
  ["/clients", "Clients"],
])("the old app's %s still works", async (path, title) => {
  await seed({ number: "INV-0001", toName: "Initech" })
  await renderApp(path)
  expect(await screen.findByRole("heading", { level: 2, name: title })).toBeTruthy()
  expect(document.querySelector(".nx-shell, .nx-connect")).toBeNull()
})
