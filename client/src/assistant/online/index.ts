// Turns the online model's calls into steps: each area's file exports its handlers, and this joins
// them. A tool without one of its own is mapped as the on-device model's is (needle/tools.ts), so
// the on-device planner never sees anything here.

import { TOOLS, type ToolCall } from "@open-invoice/shared"
import { finishCreate, stepsFor, UnknownCall } from "../needle/tools.ts"
import type { PlanStep } from "../plan.ts"
import type { OnlinePlanning } from "../planCommand.ts"
import { contactsHandlers } from "./contacts.ts"
import { documentHandlers } from "./documents.ts"
import { paymentsHandlers } from "./payments.ts"
import { recurringHandlers } from "./recurring.ts"
import { reportsHandlers } from "./reports.ts"
import { settingsHandlers } from "./settings.ts"
import { stockHandlers } from "./stock.ts"
import { workHandlers } from "./work.ts"
import { navigationHandlers } from "./navigate.ts"
import { beginCursor, leaveEditor, showDraft, type Handlers, type OnlineCursor } from "./shared.ts"

export const HANDLERS: Handlers = {
  ...navigationHandlers,
  ...documentHandlers,
  ...paymentsHandlers,
  ...contactsHandlers,
  ...stockHandlers,
  ...workHandlers,
  ...recurringHandlers,
  ...reportsHandlers,
  ...settingsHandlers,
}

const shared = new Set(TOOLS.map((tool) => tool.name))
// Calls that carry on with the document this plan is making, so it isn't closed before them.
const onSameDocument = new Set(["set_document_details", "edit_line", "remove_line"])

// The print dialog is the browser's, so printing comes last.
const prints = (call: ToolCall) => call.name === "document_action" && call.arguments.action === "print"

// Calls that fill in the draft that's open, and leave it as open as it was.
const fillsDraft = new Set(["add_line_item", "set_tax", "set_currency", "set_due_date", "set_discount", "set_notes", "pick_client"])

/** Whether a call leaves a draft it made or changed in its editor. */
function leavesDraft({ name, arguments: args }: ToolCall) {
  if (name === "document_action") return ["copy", "credit", "invoice"].includes(String(args.action))
  if (name === "create_document") return args.kind === "credit_note"
  return onSameDocument.has(name) || name === "bill_work"
}

export function mapOnlineCalls(calls: ToolCall[], cursor: OnlineCursor) {
  const steps: PlanStep[] = []
  const skipped: string[] = []
  let inEditor = false
  for (const call of [...calls].sort((a, b) => Number(prints(a)) - Number(prints(b)))) {
    try {
      const handler = Object.hasOwn(HANDLERS, call.name) ? HANDLERS[call.name] : undefined
      if (!handler) steps.push(...stepsFor(call, cursor))
      else {
        // The mapping the on-device model shares closes a new document by itself.
        if (!shared.has(call.name) && !onSameDocument.has(call.name)) steps.push(...finishCreate(cursor))
        const made = handler(call.arguments, cursor)
        steps.push(...made)
        if (made.length && !fillsDraft.has(call.name)) inEditor = leavesDraft(call)
        continue
      }
      if (!fillsDraft.has(call.name)) inEditor = false
    } catch (error) {
      if (!(error instanceof UnknownCall)) throw error
      skipped.push(error.message)
    }
  }
  steps.push(...finishCreate(cursor))
  const all = steps.map((step) => (step.ref === "Done" && step.action === "press" && !step.resolve ? leaveEditor(step) : step))
  return { steps: inEditor ? [...all, showDraft] : all, skipped }
}

export const online: OnlinePlanning = {
  maxSteps: 40,
  begin: beginCursor,
  map: (calls, cursor) => mapOnlineCalls(calls, cursor as OnlineCursor),
}
