import { useSyncExternalStore } from "react"

const query = "(max-width: 48rem)"

function subscribe(onChange: () => void) {
  const list = window.matchMedia?.(query)
  list?.addEventListener("change", onChange)
  return () => list?.removeEventListener("change", onChange)
}

export function useNarrow() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query).matches ?? false,
    () => false,
  )
}
