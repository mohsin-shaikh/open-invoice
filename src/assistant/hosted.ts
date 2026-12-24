// Plans a command with the hosted model, through our server. What leaves the computer is built here
// and nowhere else: see docs/phase-9.md, "What leaves the computer".

import { TOOLS_VERSION, type CallsRequest, type ToolCall } from "@open-invoice/shared"
import type { PageContext } from "./page.ts"
import { isoDay } from "./plan.ts"
import { planCommand, type Planned } from "./planCommand.ts"

export type AskHosted = (request: CallsRequest) => Promise<ToolCall[]>

// The kind of page that's open: anything that isn't a plain word, such as a record's ID, is ":id".
const template = (path: string) =>
  path
    .replace(/\/+$/, "")
    .split("/")
    .map((segment) => (/^[a-z-]*$/.test(segment) ? segment : ":id"))
    .join("/")

export function callsRequest(command: string, page: PageContext, today: Date): CallsRequest {
  return { version: TOOLS_VERSION, command: command.trim(), page: template(page.path), today: isoDay(today) }
}

// One turn, since a hosted model can return several calls at once. What ask throws is thrown on.
export function planWithHosted(
  command: string,
  page: PageContext,
  ask: AskHosted,
  { today, lastClient }: { today?: Date; lastClient?: string } = {},
): Promise<Planned> {
  return planCommand(
    command,
    page,
    async (round) => ({ calls: await ask(callsRequest(command, page, round.today)) }),
    { today, rounds: 1, lastClient },
  )
}
