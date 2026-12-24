// Whether the assistant is turned on, and the access code. Both stay in this browser and never go in
// the books, which people share. Never log the code.

import { keep, readKept } from "./kept"

export type SetupState = { on: boolean; code: string }

const keys = { model: "assistant:model", code: "assistant:access-code" }

export function createSetup() {
  const listeners = new Set<() => void>()
  let state: SetupState | undefined

  // Both are needed, so nothing is sent until the person has turned it on with a code.
  const read = (): SetupState => {
    const code = readKept(keys.code) ?? ""
    return { on: readKept(keys.model) === "online" && code !== "", code }
  }

  // The same object until something changes, as useSyncExternalStore needs.
  const getState = () => {
    const next = read()
    if (!state || next.on !== state.on || next.code !== state.code) state = next
    return state
  }

  const set = (model: string | null, code: string | null) => {
    keep(keys.model, model)
    keep(keys.code, code)
    listeners.forEach((listener) => listener())
  }

  // Another tab turning it off has to reach this one.
  if (typeof window !== "undefined")
    window.addEventListener("storage", () => listeners.forEach((listener) => listener()))

  return {
    getState,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    turnOn: (code: string) => set("online", code.trim()),
    turnOff: () => set(null, null),
  }
}

export type Setup = ReturnType<typeof createSetup>

export const assistantSetup = createSetup()
