// Runs one command through the online planner and the real app, with scripted calls in place of the
// server's model. Render the books first (renderBooks).

import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { checkCalls, ONLINE_TOOLS, type ToolCall } from "@open-invoice/shared"
import { planWithHosted } from "../assistant/hosted"
import { runCommand, type Bridge, type Planner } from "../assistant/runner"
import { closeBooks } from "./books"

export const bridge = async () => (await import("../agent/agent")).agent as unknown as Bridge

export const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ name, arguments: args })

/** The calls as the server would pass them on. */
export function online(calls: ToolCall[]): Planner {
  return async (command, page, { today, lastClient }) => {
    const checked = checkCalls(calls, ONLINE_TOOLS)
    if (checked.dropped) throw new Error(`Calls the server would drop: ${JSON.stringify(calls)}`)
    const planned = await planWithHosted(command, page, async () => checked.calls, { today, lastClient })
    return { ...planned, replies: [], generateMs: [], by: { model: "online" } }
  }
}

export async function ask(command: string, ...calls: ToolCall[]) {
  return runCommand(command, { bridge: await bridge(), planner: online(calls) })
}

/** Answers the question the app asks before it lets an agent do something. */
export async function answer(button: "Allow" | "Don't allow") {
  const dialog = await screen.findByRole("alertdialog", { name: "Allow the assistant to do this?" }, { timeout: 5000 })
  const words = dialog.textContent ?? ""
  await userEvent.click(screen.getByRole("button", { name: button }))
  return words
}

/** closeBooks, once whatever the test left open is closed: a dialog hides the way out. */
export async function leave() {
  for (let tries = 0; tries < 4 && screen.queryByRole("dialog"); tries++) await userEvent.keyboard("{Escape}")
  for (let tries = 0; tries < 4 && screen.queryByRole("alertdialog"); tries++) await userEvent.keyboard("{Escape}")
  await closeBooks()
}
