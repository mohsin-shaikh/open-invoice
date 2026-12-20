// The assistant is a dev-only spike. Turn it on with ?assistant in the URL (it stays on for this
// browser), and off with ?assistant=off.
const key = "assistant"

export function assistantEnabled() {
  if (!import.meta.env.DEV || typeof window === "undefined") return false
  const param = new URLSearchParams(window.location.search).get(key)
  if (param === "off") localStorage.removeItem(key)
  else if (param !== null) localStorage.setItem(key, "on")
  return localStorage.getItem(key) === "on"
}
