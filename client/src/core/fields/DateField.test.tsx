import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { expect, test, vi } from "vitest"
import { DateField } from "./DateField"

test("a half-typed date is reported and explained, not silently dropped", async () => {
  const changed = vi.fn()
  const incomplete = vi.fn()
  function Example() {
    const [value, setValue] = useState("2026-12-05")
    return (
      <>
        <DateField
          label="Due date"
          value={value}
          onValueChange={(next) => {
            changed(next)
            setValue(next)
          }}
          onIncompleteChange={incomplete}
        />
        <button>Elsewhere</button>
      </>
    )
  }
  const user = userEvent.setup()
  render(<Example />)
  const year = screen.getByRole("spinbutton", { name: "year" })

  await user.click(year)
  await user.keyboard("{Backspace}")
  await waitFor(() => expect(incomplete).toHaveBeenLastCalledWith(true))
  expect(changed).toHaveBeenLastCalledWith("")
  expect(screen.queryByText("Finish the date, or clear it.")).toBeNull()

  await user.click(screen.getByRole("button", { name: "Elsewhere" }))
  expect(screen.getByText("Finish the date, or clear it.")).toBeTruthy()

  await user.click(year)
  await user.keyboard("2027")
  await waitFor(() => expect(incomplete).toHaveBeenLastCalledWith(false))
  expect(changed).toHaveBeenLastCalledWith("2027-12-05")
  // The hidden announcer keeps the last message a while, so it's left out.
  expect(screen.queryByText("Finish the date, or clear it.", { ignore: "[data-ui-sdk-announcer]" })).toBeNull()
})
