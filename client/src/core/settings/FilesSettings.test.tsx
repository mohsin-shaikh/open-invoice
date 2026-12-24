import { screen, waitFor } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { afterEach, expect, test, vi } from "vitest"
import type { Database } from "sql.js"
import { getOrganization, updateOrganization } from "../../db/repos/settings"
import { saveParty } from "../../db/repos/parties"
import type { Store } from "../../db/store"
import { fakeStorage } from "../../app/fakeStorage"
import { backupDay, backupName, keepBeforeUpgrade } from "../../db/backups"
import { renderRoutes } from "../test-utils"
import { routes } from "."

const agent = createAgent({ allow: (step) => !step.confirm })

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, "storage")
})

const open = async () => {
  fakeStorage()
  return renderRoutes(routes, "settings/files")
}

const read = <T,>(store: Store, run: (db: Database) => T) =>
  store.query({ key: "test", areas: [], read: run })

test("lists backups newest first, with Download and Restore", async () => {
  const { store } = await open()
  await store.backups.make("2026-12-20")
  await store.backups.make("2026-12-22")
  await store.backups.make("2026-12-21")
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Download / })).toHaveLength(3))
  const names = screen.getAllByRole("button", { name: /^Download / }).map(
    (button) => button.getAttribute("aria-label"),
  )
  expect(names).toEqual([
    "Download books-2026-12-22.db",
    "Download books-2026-12-21.db",
    "Download books-2026-12-20.db",
  ])
  expect(screen.getByRole("button", { name: "Restore books-2026-12-22.db" })).toBeTruthy()
})

test("the copy from before an update is told apart from the day's copy", async () => {
  const { store } = await open()
  const { id } = await read(store, getOrganization)
  const place = { id, directory: async () => "choose" as const }
  await keepBeforeUpgrade(place, new Uint8Array([1]), 7)
  await store.backups.make()
  const today = backupName(backupDay())
  expect(await screen.findByText(`books-${backupDay()}-v7.db (before an update)`)).toBeTruthy()
  expect(screen.getByText(today)).toBeTruthy()
})

test("restore asks first and leaves the books until it is confirmed", async () => {
  const { user, store } = await open()
  await store.write((db, actor) => saveParty(db, { name: "Initech", is_client: true }, actor))
  await waitFor(async () => expect(await store.backups.list()).not.toHaveLength(0))
  const name = backupName(backupDay())
  await store.write((db, actor) => updateOrganization(db, { name: "Changed" }, actor))
  expect((await read(store, getOrganization)).name).toBe("Changed")

  await user.click(await screen.findByRole("button", { name: `Restore ${name}` }))
  expect(await screen.findByRole("alertdialog", { name: "Restore this backup?" })).toBeTruthy()
  expect((await read(store, getOrganization)).name).toBe("Changed")

  await user.click(screen.getByRole("button", { name: "Keep these books" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect((await read(store, getOrganization)).name).toBe("Changed")

  await user.click(screen.getByRole("button", { name: `Restore ${name}` }))
  await user.click(await screen.findByRole("button", { name: "Restore books" }))
  await waitFor(async () => expect((await read(store, getOrganization)).name).toBe("Acme"))
})

test("a failed backup is said on the Files page", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const { store } = await renderRoutes(routes, "settings/files")
  await store.write((db, actor) => saveParty(db, { name: "Initech", is_client: true }, actor))
  await waitFor(() => expect(store.backups.problem.get()).toBeTruthy())
  expect(await screen.findByText(store.backups.problem.get()!)).toBeTruthy()
})

test("an agent can find Download and Restore, and restore needs a person", async () => {
  const { store } = await open()
  await store.write((db, actor) => saveParty(db, { name: "Initech", is_client: true }, actor))
  await waitFor(async () => expect(await store.backups.list()).not.toHaveLength(0))
  const name = backupName(backupDay())
  await screen.findByRole("button", { name: `Download ${name}` })
  const labels = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== "more" && entry.component !== "closed")
    .map((entry) => entry.label)
  for (const label of [`Download ${name}`, `Restore ${name}`]) {
    expect(labels).toContain(label)
  }
  expect(
    (
      await agent.act({
        steps: [{ ref: `Restore ${name}`, action: "press", args: ["Restore books"] }],
      })
    ).ok,
  ).toBe(false)
})

test("backups that can't be read are said, not shown as none", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  await renderRoutes(routes, "settings/files")
  expect(await screen.findByText(/couldn't be read/)).toBeTruthy()
  expect(screen.queryByText("No backups yet.")).toBeNull()
})

test("a download that fails says so", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const { user, store } = await open()
  await store.backups.make()
  const button = await screen.findByRole("button", { name: /^Download books-/ })
  vi.spyOn(store.backups, "read").mockRejectedValue(new Error("That backup isn't here."))
  await user.click(button)
  expect(await screen.findByText(/couldn't be downloaded/)).toBeTruthy()
})

test("a folder that needs permission again can be reconnected, and its backups come back", async () => {
  const { user, store, folder } = await open()
  folder.access = "ready"
  await store.backups.make("2026-12-20")
  folder.access = "permission"
  await store.backups.make("2026-12-21")
  await user.click(await screen.findByRole("button", { name: "Reconnect folder" }))
  expect(await screen.findByRole("button", { name: "Download books-2026-12-20.db" })).toBeTruthy()
  expect(screen.getByRole("button", { name: "Download books-2026-12-21.db" })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Reconnect folder" })).toBeNull()
})
