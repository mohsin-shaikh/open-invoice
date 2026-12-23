import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { useQuery, useSaveStatus, useStore } from "./hooks.ts"
import { openDatabase } from "./open.ts"
import { recordTables, rows } from "./query.ts"
import { partiesQuery, saveParty } from "./repos/parties.ts"
import { saveTaxRate, taxRatesQuery } from "./repos/taxes.ts"
import { createStore, TABLE_AREAS, type Query, type Store } from "./store.ts"
import { StoreProvider } from "./StoreProvider.tsx"
import { loadSql, newDatabase } from "./testing.ts"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function open() {
  const db = await newDatabase()
  const file = { name: "books.db", bytes: new Uint8Array(), write: vi.fn<(bytes: Uint8Array) => Promise<void>>() }
  file.write.mockImplementation(async (bytes) => void (file.bytes = bytes.slice()))
  return { db, file, store: createStore({ db, file }) }
}

const wrapper = (store: Store) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <StoreProvider store={store}>{children}</StoreProvider>
  }

const client = (name: string) => ({ name, is_client: true })

const names = async (bytes: Uint8Array) =>
  rows<{ name: string }>(openDatabase(await loadSql(), bytes), "SELECT name FROM parties ORDER BY name")
    .map(({ name }) => name)

test("every record table belongs to an area", async () => {
  const db = await newDatabase()
  expect(Object.keys(TABLE_AREAS).sort()).toEqual(recordTables(db))
})

test("only the queries reading what a write touched run again", async () => {
  const { store } = await open()
  const parties = partiesQuery()
  const rates = taxRatesQuery()
  const readParties = vi.fn(parties.read)
  const readRates = vi.fn(rates.read)
  const { result } = renderHook(
    () => ({
      parties: useQuery({ ...parties, read: readParties }),
      rates: useQuery({ ...rates, read: readRates }),
      store: useStore(),
    }),
    { wrapper: wrapper(store) }
  )
  await waitFor(() => expect(result.current.parties.data).toEqual([]))
  await waitFor(() => expect(result.current.rates.data).toEqual([]))
  const before = result.current.rates

  await act(() => store.write((db, actor) => saveParty(db, client("Globex"), actor)))
  expect(result.current.parties.data?.map((p) => p.name)).toEqual(["Globex"])
  expect(readParties).toHaveBeenCalledTimes(2)
  expect(readRates).toHaveBeenCalledTimes(1)
  expect(result.current.rates).toBe(before)

  await act(() => store.write((db, actor) => saveTaxRate(db, { name: "State", rate: "6" }, actor)))
  expect(readParties).toHaveBeenCalledTimes(2)
  expect(readRates).toHaveBeenCalledTimes(2)
})

test("results stay the same object between renders", async () => {
  const { store } = await open()
  const { result, rerender } = renderHook(() => useQuery(partiesQuery()), {
    wrapper: wrapper(store),
  })
  await waitFor(() => expect(result.current.data).toBeDefined())
  const first = result.current
  rerender()
  expect(result.current).toBe(first)
})

test("a slow read can't put back what a later write replaced", async () => {
  const { store } = await open()
  const reads: (() => void)[] = []
  const slow: Store = {
    ...store,
    query: async (query) => {
      const data = await store.query(query)
      await new Promise<void>((resolve) => reads.push(resolve))
      return data
    },
  }
  const { result } = renderHook(() => useQuery(partiesQuery()), { wrapper: wrapper(slow) })
  await waitFor(() => expect(reads).toHaveLength(1))
  await act(() => store.write((db) => saveParty(db, client("Globex"))))
  await waitFor(() => expect(reads).toHaveLength(2))
  await act(async () => reads[1]())
  expect(result.current.data).toHaveLength(1)
  await act(async () => reads[0]())
  expect(result.current.data).toHaveLength(1)
})

test("a query that fails reports its error", async () => {
  const { store } = await open()
  const broken: Query<never> = {
    key: "broken",
    areas: [],
    read: () => {
      throw new Error("no")
    },
  }
  const { result } = renderHook(() => useQuery(broken), { wrapper: wrapper(store) })
  await waitFor(() => expect(result.current.error).toEqual(new Error("no")))
})

test("a daily query is read again when the local day changes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date(2026, 0, 1, 23, 59, 0))
  const { store } = await open()
  const read = vi.fn(() => new Date().getDate())
  const { result, unmount } = renderHook(
    () => useQuery({ key: "day", areas: [], daily: true, read }),
    { wrapper: wrapper(store) }
  )
  await waitFor(() => expect(result.current.data).toBe(1))
  await act(() => vi.advanceTimersByTimeAsync(62_000))
  expect(result.current.data).toBe(2)

  // A computer that slept: the date has moved on but the timer hasn't fired.
  vi.setSystemTime(new Date(2026, 0, 5, 9, 0, 0))
  await act(async () => void window.dispatchEvent(new Event("focus")))
  expect(result.current.data).toBe(5)
  expect(read).toHaveBeenCalledTimes(3)
  unmount()
})

test("a write during a slow save ends up in the file", async () => {
  const { store, file } = await open()
  const finish: (() => void)[] = []
  file.write.mockImplementation(
    (bytes) =>
      new Promise((resolve) =>
        finish.push(() => {
          file.bytes = bytes.slice()
          resolve()
        })
      )
  )
  await store.write((db) => saveParty(db, client("First")))
  await vi.waitFor(() => expect(finish).toHaveLength(1))
  await store.write((db) => saveParty(db, client("Second")))
  await store.write((db) => saveParty(db, client("Third")))
  const flush = store.flush()
  finish[0]()
  await vi.waitFor(() => expect(finish).toHaveLength(2))
  expect(await names(file.bytes)).toEqual(["First"])
  finish[1]()
  expect(await flush).toBe(true)
  expect(await names(file.bytes)).toEqual(["First", "Second", "Third"])
  expect(file.write).toHaveBeenCalledTimes(2)
})

test("a failed write rolls back, tells nobody and doesn't save", async () => {
  const { store, file, db } = await open()
  const listener = vi.fn()
  store.subscribe(["parties"], listener)
  await expect(
    store.write((db) => {
      saveParty(db, client("Gone"))
      throw new Error("changed my mind")
    })
  ).rejects.toThrow("changed my mind")
  await expect(store.write(async () => 1)).rejects.toThrow("synchronous")
  expect(rows(db, "SELECT * FROM parties")).toEqual([])
  expect(listener).not.toHaveBeenCalled()
  expect(await store.flush()).toBe(true)
  expect(file.write).not.toHaveBeenCalled()
})

test("a write that changes nothing doesn't save, and foreign keys survive saving", async () => {
  const { store, file, db } = await open()
  const id = await store.write((db) => saveParty(db, client("Globex")))
  await store.flush()
  await store.write((db) => saveParty(db, { id, name: "Globex" }))
  await store.flush()
  expect(file.write).toHaveBeenCalledTimes(1)
  expect(rows(db, "PRAGMA foreign_keys")).toEqual([{ foreign_keys: 1 }])
})

test("leaving is warned about while a save is under way or has failed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { store, file } = await open()
  const warned = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
  const { result } = renderHook(() => useSaveStatus(), { wrapper: wrapper(store) })
  expect(warned()).toBe(false)

  file.write.mockRejectedValueOnce(new Error("disk full"))
  await act(() => store.write((db) => saveParty(db, client("Globex"))))
  expect(warned()).toBe(true)
  await act(async () => expect(await store.close()).toBe(true))
  expect(await names(file.bytes)).toEqual(["Globex"])
  expect(result.current).toBe("saved")
  expect(warned()).toBe(false)
  await expect(store.write(() => 1)).rejects.toThrow("closed")
})

test("a store whose file can't be saved stays open with its data", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { store, file } = await open()
  file.write.mockRejectedValue(new Error("disk full"))
  await store.write((db) => saveParty(db, client("Globex")))
  expect(await store.flush()).toBe(false)
  expect(store.saveStatus.get()).toBe("failed")
  expect(await store.close()).toBe(false)
  await expect(store.query(partiesQuery())).resolves.toHaveLength(1)

  file.write.mockImplementation(async (bytes) => void (file.bytes = bytes.slice()))
  expect(await store.close()).toBe(true)
  expect(await names(file.bytes)).toEqual(["Globex"])
})
