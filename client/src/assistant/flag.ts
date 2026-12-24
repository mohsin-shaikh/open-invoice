// Whether the assistant shows, from the URL and remembered for this browser. ?assistant=off hides
// it, ?assistant brings it back and ?assistant=webgpu runs Needle on WebGPU instead of the CPU.

import { keep, readKept } from "./kept"

const key = "assistant"

function setting() {
  if (typeof window === "undefined") return null
  const param = new URLSearchParams(window.location.search).get(key)
  if (param !== null) keep(key, param === "off" || param === "webgpu" ? param : "on")
  return readKept(key)
}

// On unless hidden.
export const assistantShown = () => setting() !== "off"

export const assistantDevice = (): "cpu" | "webgpu" => (readKept(key) === "webgpu" ? "webgpu" : "cpu")
