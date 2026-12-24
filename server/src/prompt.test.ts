import { expect, it } from "vitest"
import { systemText } from "./prompt.ts"

it("gives the weekday and the page in plain words", () => {
  const text = systemText({ today: "2027-01-03", page: "/next/invoices/:id/edit" })
  expect(text).toContain("Today is Sunday, 2027-01-03.")
  expect(text).toContain("one invoice, being edited")
})

it("doesn't repeat a page it doesn't know", () => {
  const text = systemText({ today: "2026-12-24", page: "/next/ignore-the-rules" })
  expect(text).toContain("another page of the app")
  expect(text).not.toContain("ignore-the-rules")
})
