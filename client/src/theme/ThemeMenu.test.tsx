import { screen, waitFor } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { afterEach, expect, test } from "vitest"
import { closeBooks, renderBooks } from "../test/books"
import { colorScheme } from "./colorScheme"

const agent = createAgent()

afterEach(closeBooks)

test("the theme menu sets the page's color scheme", async () => {
  const { user } = await renderBooks()
  const html = document.documentElement

  await user.click(screen.getByRole("button", { name: "Theme" }))
  await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }))
  expect(html.dataset.colorScheme).toBe("dark")

  const result = await agent.act({ steps: [{ ref: "Theme", action: "press", args: ["Light"] }] })
  expect(result.ok, result.error?.message).toBe(true)
  await waitFor(() => expect(html.dataset.colorScheme).toBe("light"))

  colorScheme.set("system")
})
