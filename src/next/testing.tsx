import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createMemoryRouter, RouterProvider } from "react-router"
import { booksFrom, pickedFiles, type FileSource } from "../db/connect"
import { NextApp, type NextAppProps } from "./NextApp"

export function renderNext(
  path = "/next",
  { source, ...props }: NextAppProps & { source?: Partial<FileSource> } = {},
) {
  const books = props.books ?? booksFrom({ ...pickedFiles, ...source })
  const router = createMemoryRouter(
    [{ path: "next/*", element: <NextApp {...props} books={books} /> }],
    { initialEntries: [path] },
  )
  const user = userEvent.setup()
  return { user, router, books, ...render(<RouterProvider router={router} />) }
}

/** Creates a database and goes through setup, then returns to the router's starting page. */
export async function createDatabase(
  user: ReturnType<typeof userEvent.setup>,
  kind = "Services",
  router?: ReturnType<typeof createMemoryRouter>,
) {
  const start = router?.state.location.pathname
  await user.click(await screen.findByRole("button", { name: "Create database…" }))
  await user.type(await screen.findByRole("textbox", { name: "Business name" }), "Acme")
  await user.click(screen.getByRole("radio", { name: new RegExp(`^${kind}`) }))
  await user.click(screen.getByRole("button", { name: "Create first invoice" }))
  await screen.findByRole("navigation", { name: "Main" })
  if (router && start) await act(() => router.navigate(start))
}
