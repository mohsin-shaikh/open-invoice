// Whether the assistant shows, from the URL and remembered for this browser. ?assistant=off hides
// it and ?assistant brings it back.

import { keep, readKept } from "./kept"

const key = "assistant"

function setting() {
  if (typeof window === "undefined") return null
  const param = new URLSearchParams(window.location.search).get(key)
  if (param !== null) keep(key, param === "off" ? "off" : "on")
  return readKept(key)
}

// On unless hidden.
export const assistantShown = () => setting() !== "off"
