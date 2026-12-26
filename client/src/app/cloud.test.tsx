import { screen, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { closeBooks, renderBooks, seedBooks } from "../test/books"

afterEach(async () => {
  await closeBooks()
  vi.restoreAllMocks()
})

test("books with no cloud setting make no request over opening, paying and coming back", async () => {
  const { ids } = await seedBooks({ clients: [{ name: "Globex" }], issued: [{ client: "Globex" }] })
  const fetcher = vi.spyOn(globalThis, "fetch")
  const { user } = await renderBooks(`/invoices/${ids["INV-0001"]}`)
  expect(screen.queryByRole("button", { name: "Send…" })).toBeNull()
  const form = await screen.findByRole("form", { name: "Record a payment" })
  await user.click(within(form).getByRole("button", { name: "Record payment" }))
  await screen.findByText(/^Payment of .* recorded$/)
  window.dispatchEvent(new Event("focus"))
  window.dispatchEvent(new Event("online"))
  // Longer than the wait after a change.
  await new Promise((resolve) => setTimeout(resolve, 2000))
  expect(fetcher).not.toHaveBeenCalled()
})
