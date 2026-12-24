// The person's choice of model, the access code and whether to keep the offline model. All of it
// stays in this browser and never goes in the books, which people share. Never log the code.

import { keep, readKept } from "./kept"

export type AssistantChoice = "online" | "device" | null

export type ChoiceState = { model: AssistantChoice; code: string; keepOffline: boolean }

const keys = { model: "assistant:model", code: "assistant:access-code", keepOffline: "assistant:keep-offline" }

export function createChoice() {
  const listeners = new Set<() => void>()
  let state: ChoiceState | undefined

  const read = (): ChoiceState => {
    const model = readKept(keys.model)
    return {
      model: model === "online" || model === "device" ? model : null,
      code: readKept(keys.code) ?? "",
      keepOffline: readKept(keys.keepOffline) === "1",
    }
  }

  // The same object until something changes, as useSyncExternalStore needs.
  const getState = () => {
    const next = read()
    if (!state || next.model !== state.model || next.code !== state.code || next.keepOffline !== state.keepOffline)
      state = next
    return state
  }

  const set = (key: string, value: string | null) => {
    keep(key, value)
    listeners.forEach((listener) => listener())
  }

  // Another tab turning Online off has to reach this one.
  if (typeof window !== "undefined")
    window.addEventListener("storage", () => listeners.forEach((listener) => listener()))

  return {
    getState,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    setModel: (model: AssistantChoice) => set(keys.model, model),
    setCode: (code: string) => set(keys.code, code.trim() || null),
    setKeepOffline: (on: boolean) => set(keys.keepOffline, on ? "1" : null),
  }
}

export type Choice = ReturnType<typeof createChoice>

export const assistantChoice = createChoice()
