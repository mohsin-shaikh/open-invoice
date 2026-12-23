import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createAgent } from "@ui-sdk/react/agent"
import { useState } from "react"
import { expect, test, vi } from "vitest"
import type { ModuleId } from "./modules"
import { ModuleSettings } from "./ModuleSettings"
import { testModules } from "./test-utils"

const agent = createAgent()

function Harness({ onChange }: { onChange: (id: ModuleId, on: boolean) => void }) {
  const [enabled, setEnabled] = useState<ModuleId[]>(["stock"])
  return (
    <ModuleSettings
      modules={testModules}
      enabled={enabled}
      onChange={(id, on) => {
        setEnabled((ids) => (on ? [...ids, id] : ids.filter((other) => other !== id)))
        onChange(id, on)
      }}
    />
  )
}

test("each switch is named, described and reports the one change", async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Harness onChange={onChange} />)
  expect(screen.getByText(/Nothing is deleted/)).toBeTruthy()
  expect(screen.getAllByRole("switch")).toHaveLength(5)

  for (const module of testModules) {
    const control = screen.getByRole("switch", { name: module.name })
    const description = control.getAttribute("aria-describedby")!
    expect(document.getElementById(description)!.textContent).toBe(module.description)
  }

  screen.getByRole("switch", { name: "Quotes" }).focus()
  await user.keyboard(" ")
  expect(onChange).toHaveBeenLastCalledWith("quotes", true)
  screen.getByRole("switch", { name: "Stock" }).focus()
  await user.keyboard(" ")
  expect(onChange).toHaveBeenLastCalledWith("stock", false)
})

test("an agent can find and flip every module", async () => {
  const onChange = vi.fn()
  render(<Harness onChange={onChange} />)
  const names = agent
    .snapshot()
    .filter((entry) => !entry.offPage)
    .map((entry) => entry.label)
  for (const module of testModules) expect(names).toContain(module.name)

  const result = await agent.act({
      steps: testModules.map((module) => ({ ref: module.name, action: "setChecked", args: [true] })),
    })
  expect(result.ok, result.error?.message).toBe(true)
  expect(onChange.mock.calls).toEqual(
    ["quotes", "recurring", "expenses", "time"].map((id) => [id, true]),
  )
})
