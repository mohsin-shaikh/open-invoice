import { expect, test } from "vitest"
import { templatePath } from "./page"

test("keeps the home page as a slash and takes record IDs out", () => {
  expect(templatePath("/")).toBe("/")
  expect(templatePath("/invoices/")).toBe("/invoices")
  expect(templatePath("/invoices/new")).toBe("/invoices/new")
  expect(templatePath("/invoices/3f2a9c1e/edit")).toBe("/invoices/:id/edit")
  expect(templatePath("/clients/42")).toBe("/clients/:id")
})
