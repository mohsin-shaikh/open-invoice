import { render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { createMemoryRouter, RouterProvider } from "react-router"
import { vi } from "vitest"
import { books } from "../db/repos/testing"
import { createStore } from "../db/store"
import { StoreProvider } from "../db/StoreProvider"
import type { AppModule, ModuleId } from "./modules"

const ids: ModuleId[] = ["quotes", "recurring", "expenses", "time", "stock"]

export const testModules: AppModule[] = ids.map((id) => {
  const name = id[0].toUpperCase() + id.slice(1)
  return {
    id,
    name,
    description: `About ${id}.`,
    nav: [{ id, label: name, path: id }],
    routes: [{ path: id }],
  }
})

export function renderAt(element: ReactNode, path = "/next") {
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: [path] })
  return { user: userEvent.setup(), router, ...render(<RouterProvider router={router} />) }
}

export function stubNarrowScreen() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 48rem)",
    addEventListener() {},
    removeEventListener() {},
  }))
}

/** Renders over a seeded database with a client, a taxed item and a tax. */
export async function renderWithStore(
  element: ReactNode,
  { write = async () => {} }: { write?: (bytes: Uint8Array) => Promise<void> } = {},
) {
  const seeded = await books()
  const store = createStore({ db: seeded.db, file: { name: "books.db", write } })
  return { ...seeded, store, ...renderAt(<StoreProvider store={store}>{element}</StoreProvider>) }
}
