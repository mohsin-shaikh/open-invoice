import { render } from "@testing-library/react"
import { Toast, ToastAction, ToastRegion, ToastTitle } from "@ui-sdk/react/toast"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router"
import { vi } from "vitest"
import { books } from "../db/repos/testing"
import { createStore } from "../db/store"
import { StoreProvider } from "../db/StoreProvider"
import type { AppModule, ModuleId } from "./modules"
import { receiptsIn } from "../db/receipts"
import { memoryFolder } from "../test/folder"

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
  const folder = memoryFolder()
  const receipts = receiptsIn(folder.folder)
  const store = createStore({ db: seeded.db, file: { name: "books.db", write }, receipts })
  return { ...seeded, store, folder, ...renderAt(<StoreProvider store={store}>{element}</StoreProvider>) }
}

/** An area's routes under /next, opened at `path`, over a seeded database. */
export async function renderRoutes(routes: RouteObject[], path: string) {
  const seeded = await books()
  const folder = memoryFolder()
  const receipts = receiptsIn(folder.folder)
  const file = { name: "books.db", write: async () => {} }
  const store = createStore({ db: seeded.db, file, receipts })
  const router = createMemoryRouter([{ path: "next", children: routes }], {
    initialEntries: [`/next/${path}`],
  })
  const view = render(
    <StoreProvider store={store}>
      <RouterProvider router={router} />
      <ToastRegion>
        {(item) => (
          <Toast>
            <ToastTitle />
            {item.action && <ToastAction />}
          </Toast>
        )}
      </ToastRegion>
    </StoreProvider>,
  )
  return { ...seeded, store, folder, router, user: userEvent.setup(), ...view }
}
