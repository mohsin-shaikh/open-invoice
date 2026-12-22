import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import { saveParty } from "../db/repos/parties"
import { FileStatus } from "./FileStatus"
import { renderWithStore } from "./test-utils"

afterEach(() => vi.restoreAllMocks())

test("shows the file, a failed save with a retry, and asks to close", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const write = vi.fn(async () => {})
  const onClose = vi.fn()
  const { store } = await renderWithStore(<FileStatus closeFailed onClose={onClose} />, { write })
  const user = userEvent.setup()
  expect(screen.getByText("books.db")).toBeTruthy()
  expect(screen.getByRole("status").textContent).toBe("Saved")
  expect(screen.queryByRole("alert")).toBeNull()

  write.mockRejectedValueOnce(new Error("disk full"))
  await store.write((db) => saveParty(db, { name: "A", is_client: true }))
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Couldn't save"))
  expect(screen.getByRole("alert").textContent).toContain("Still open")

  await user.click(screen.getByRole("button", { name: "Retry save" }))
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"))
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Close file" }))
  expect(onClose).toHaveBeenCalledOnce()
})
