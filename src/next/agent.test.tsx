import { act, screen, waitFor } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { expect, test } from "vitest"
import { renderNext } from "./testing"

const agent = createAgent()

function labels() {
  const entries = agent
    .snapshot()
    .filter((entry) => !entry.offPage && !["more", "closed"].includes(entry.component))
  for (const entry of entries) {
    expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
  }
  return entries.map((entry) => entry.label)
}

test("an agent can create a database, switch a module and close the file", async () => {
  const { router } = renderNext("/next/settings/modules")
  await screen.findByRole("button", { name: "Create database…" })
  expect(labels()).toEqual(expect.arrayContaining(["Create database…", "Open database…"]))
  const run = async (steps: Parameters<typeof agent.act>[0]["steps"]) => {
    const result = await agent.act({ steps })
    expect(result.ok, result.error?.message).toBe(true)
  }
  await run([{ ref: "Create database…", action: "press" }])
  await screen.findByRole("button", { name: "Create first invoice" })
  expect(labels()).toEqual(
    expect.arrayContaining(["Business name", "State", "Kind of business", "Tax rate (%)"]),
  )
  await run([
    { ref: "Business name", action: "setValue", args: ["Initech"] },
    { ref: "Kind of business", action: "setValue", args: ["shop"] },
    { ref: "Create first invoice", action: "press" },
  ])
  await screen.findByRole("navigation", { name: "Main" })
  await act(() => router.navigate("/next/settings/modules"))
  await screen.findByRole("switch", { name: "Time" })
  expect(labels()).toEqual(expect.arrayContaining(["Main", "Time", "Close file", "Theme"]))

  const switched = await agent.act({ steps: [{ ref: "Time", action: "toggle" }] })
  expect(switched.ok, switched.error?.message).toBe(true)
  await waitFor(() => expect(screen.getByRole("link", { name: "Time" })).toBeTruthy())

  const closed = await agent.act({ steps: [{ ref: "Close file", action: "press" }] })
  expect(closed.ok, closed.error?.message).toBe(true)
  await screen.findByRole("button", { name: "Reopen books.db" })
  expect(router.state.location.pathname).toBe("/next/settings/modules")
})
