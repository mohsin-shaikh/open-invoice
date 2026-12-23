import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import { openDatabase } from "../db/open"
import { listParties, saveParty } from "../db/repos/parties"
import { loadSql } from "../db/testing"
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

test("download a copy saves the current file under its name", async () => {
  const clicks: string[] = []
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:books")
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(this.download)
  })
  await renderWithStore(<FileStatus closeFailed={false} onClose={() => {}} />)
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "Download a copy" }))
  expect(clicks).toEqual(["books.db"])
})

test("download a copy still works when the books can't be saved", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const blobs: Blob[] = []
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob)
    return "blob:books"
  })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  const write = async () => {
    throw new Error("disk full")
  }
  const { store } = await renderWithStore(<FileStatus closeFailed={false} onClose={() => {}} />, { write })
  await store.write((db) => saveParty(db, { name: "Unsaved Ltd", is_client: true }))
  await userEvent.click(screen.getByRole("button", { name: "Download a copy" }))
  await waitFor(() => expect(blobs).toHaveLength(1))
  const copy = openDatabase(await loadSql(), new Uint8Array(await blobs[0].arrayBuffer()))
  expect(listParties(copy).map((party) => party.name)).toContain("Unsaved Ltd")
})
