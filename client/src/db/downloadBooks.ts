import { downloadBytes } from "../storage/download.ts"
import { exportDatabase } from "./open.ts"
import type { Store } from "./store.ts"

/** The books as they are now, even if they couldn't be saved: that's when a copy matters most. */
export async function downloadBooks(store: Store) {
  await store.flush()
  const bytes = await store.query({ key: "copy", areas: [], read: exportDatabase })
  downloadBytes(store.fileName, bytes)
}
