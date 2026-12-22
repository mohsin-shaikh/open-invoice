import { screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { renderAt } from "../test-utils"
import { ModuleOffPage, NotFoundPage, ReportsPage } from "./pages"

test.each([
  ["Reports", <ReportsPage key="p" />],
  ["Page not found", <NotFoundPage key="p" />],
  ["Time is off", <ModuleOffPage name="Time" key="p" />],
])("%s has a heading", (title, page) => {
  renderAt(page)
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title)
})

test.each([
  ["Go to Home", <NotFoundPage key="p" />, "/next"],
  ["Go to Settings", <ModuleOffPage name="Time" key="p" />, "/next/settings/modules"],
])("%s leads there", async (name, page, path) => {
  const { user, router } = renderAt(page, "/next/nowhere")
  await user.click(screen.getByRole("link", { name }))
  expect(router.state.location.pathname).toBe(path)
})
