import type { ReactNode } from "react"
import { StoreContext } from "./hooks.ts"
import type { Store } from "./store.ts"

export function StoreProvider({ store, children }: { store: Store; children: ReactNode }) {
  return <StoreContext value={store}>{children}</StoreContext>
}
