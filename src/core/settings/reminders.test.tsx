import { screen, waitFor } from "@testing-library/react"
import { expect, test } from "vitest"
import { DEFAULT_SETTINGS, getSetting } from "../../db/repos/settings"
import { renderRoutes } from "../test-utils"
import { routes } from "."

test("reminder text is previewed, saved and reset", async () => {
  const { user, db } = await renderRoutes(routes, "settings/invoices")
  const subject = await screen.findByRole("textbox", { name: "Subject" })
  const sample = screen.getByRole("figure", { name: "Sample reminder" })
  await user.clear(subject)
  await user.click(screen.getByRole("button", { name: "Save" }))
  expect(await screen.findByRole("link", { name: /Reminder subject/ })).toBeTruthy()

  await user.type(subject, "{{number} is {{days_late} days late {{huh}")
  expect(sample.textContent).toContain("INV-0042 is 14 days late {huh}")
  await user.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() =>
    expect(getSetting(db, "reminder_subject")).toBe("{number} is {days_late} days late {huh}"),
  )

  await user.click(screen.getByRole("button", { name: "Reset to default" }))
  expect((subject as HTMLInputElement).value).toBe(DEFAULT_SETTINGS.reminder_subject)
})
