import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createMemoryRouter, RouterProvider } from "react-router"
import { render } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { documentsQuery } from "../db/repos/documents"
import type { Store } from "../db/store"
import { disk } from "../test/disk"
import { fakeStorage } from "./fakeStorage"
import NextRoute from "./NextRoute"
import { createDatabase } from "./testing"

type Exposed = {
  store: Store
  seed(count: number): Promise<void>
  timeSave(): Promise<{ export: number; write: number }>
}
const exposed = () => (window as unknown as { books?: Exposed }).books

afterEach(() => Reflect.deleteProperty(navigator, "storage"))

test("?file=browser works without a picker and exposes window.books", async () => {
  const stored = fakeStorage()
  window.history.replaceState(null, "", "/next?file=browser")
  const router = createMemoryRouter([{ path: "next/*", element: <NextRoute /> }], {
    initialEntries: ["/next/invoices"],
  })
  const user = userEvent.setup()
  render(<RouterProvider router={router} />)
  await createDatabase(user, "Services", router)
  expect(screen.getByText("books-dev.db")).toBeTruthy()
  expect(stored.has("books-dev.db")).toBe(true)
  expect(disk.read("books")).toBeNull()

  await act(() => exposed()!.seed(105))
  await act(() => exposed()!.seed(1))
  const invoices = await exposed()!.store.query(documentsQuery({ type: "invoice" }))
  expect(invoices).toHaveLength(106)
  expect(invoices.every((invoice) => invoice.status === "issued")).toBe(true)
  await screen.findByRole("table", { name: "Invoices" })

  const times = await exposed()!.timeSave()
  expect(times.export).toBeGreaterThanOrEqual(0)
  expect(times.write).toBeGreaterThanOrEqual(0)

  await user.click(screen.getByRole("button", { name: "Close file" }))
  await waitFor(() => expect(exposed()).toBeUndefined())
}, 20_000)
