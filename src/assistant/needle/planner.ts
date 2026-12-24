// Asks Needle 3 for function calls and plans them (../planCommand.ts). Needle answers each query
// with a list of calls, so one reply usually covers a command. We then ask again, telling it what's
// done, until it has nothing new to add or we reach the round cap.

import type { PageContext } from "../page.ts"
import { describeCall, planCommand, type NextCalls, type Planned } from "../planCommand.ts"
import { TOOLS, type ToolSchema } from "@open-invoice/shared"
import { parseReply } from "./model.ts"
import { systemPrompt } from "./tools.ts"

export type NeedleComplete = (system: string, tools: ToolSchema[], query: string) => Promise<string>

export const DEFAULT_ROUNDS = 3

export async function planWithNeedle(
  command: string,
  page: PageContext,
  complete: NeedleComplete,
  {
    today = new Date(),
    rounds = DEFAULT_ROUNDS,
    feedback = false,
    lastClient,
  }: {
    today?: Date
    rounds?: number
    // Also tell Needle what couldn't be done and why. Off by default: any change to the follow-up
    // query changes what Needle answers, so it's measured first (npm run eval -- --feedback).
    feedback?: boolean
    // The client the conversation was last about, for "update the email to …".
    lastClient?: string
  } = {},
): Promise<Planned & { replies: string[]; generateMs: number[] }> {
  const replies: string[] = []
  const generateMs: number[] = []
  const system = systemPrompt(today)

  const next: NextCalls = async ({ done, failed }) => {
    // Worded exactly as before the feedback option, so runs without it ask Needle the same thing.
    const couldnt = feedback && failed.length ? `Couldn't do: ${failed.join(" ")} ` : ""
    const query = done.length
      ? `${command.trim()}\nAlready done: ${done.map(describeCall).join(", ")}. ${couldnt}If that covers it, call no function.`
      : command.trim()
    const started = performance.now()
    const reply = await complete(system, TOOLS, query)
    generateMs.push(Math.round(performance.now() - started))
    replies.push(reply)
    return parseReply(reply)
  }

  return { ...(await planCommand(command, page, next, { today, rounds, lastClient })), replies, generateMs }
}
