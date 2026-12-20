import { createConfirm } from "@ui-sdk/react/alert-dialog"

export type AgentRequest = { action: string }

export const askPerson = createConfirm<AgentRequest>()
