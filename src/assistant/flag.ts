import type { AssistantModelName } from "./model"

// The assistant is a dev-only spike. Turn it on with ?assistant in the URL (Gemma 3 270M) or
// ?assistant=needle (Needle 3); it stays on for this browser. ?assistant=off hides it again.
const key = "assistant"

export function assistantEnabled() {
  if (!import.meta.env.DEV || typeof window === "undefined") return false
  const param = new URLSearchParams(window.location.search).get(key)
  if (param === "off") localStorage.removeItem(key)
  else if (param === "needle") localStorage.setItem(key, "needle")
  else if (param !== null) localStorage.setItem(key, "on")
  return localStorage.getItem(key) !== null
}

export function assistantModelName(): AssistantModelName {
  return localStorage.getItem(key) === "needle" ? "needle-3" : "gemma-3-270m"
}
