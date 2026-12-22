import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import { ErrorBoundary } from "./ErrorBoundary"

afterEach(() => vi.restoreAllMocks())

test("shows the problem in place of the page and can try again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  let broken = true
  function Page() {
    if (broken) throw new Error("boom")
    return <p>Fine now</p>
  }
  render(
    <ErrorBoundary>
      <Page />
    </ErrorBoundary>,
  )
  expect(screen.getByRole("alert").textContent).toContain("This page hit a problem")
  broken = false
  await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }))
  expect(screen.getByText("Fine now")).toBeTruthy()
})
