import { createContext, useContext, useMemo, useSyncExternalStore } from "react"
import type { Query, SaveStatus, Store } from "./store.ts"

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error("There is no StoreProvider above this component")
  return store
}

type Result<T> = { data: T | undefined; error: unknown }

const today = () => new Date().toDateString()

function untilTomorrow() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime()
}

function observe<T>(store: Store, query: Query<T>) {
  let result: Result<T> = { data: undefined, error: undefined }
  let latest = 0

  return {
    get: () => result,
    subscribe(changed: () => void) {
      let day = today()
      let timer: ReturnType<typeof setTimeout> | undefined
      // Only the newest read counts, so a slow one can't put older data back.
      const load = () => {
        const ticket = ++latest
        day = today()
        const settle = (next: Result<T>) => {
          if (ticket !== latest) return
          result = next
          changed()
        }
        store.query(query).then(
          (data) => settle({ data, error: undefined }),
          (error: unknown) => settle({ data: result.data, error })
        )
      }
      const stop = store.subscribe(query.areas, load)
      // Timers stall while a computer sleeps, so coming back to the page checks the date too.
      const check = () => {
        if (today() !== day) load()
      }
      const wait = () => {
        timer = setTimeout(() => {
          check()
          wait()
        }, untilTomorrow() + 1000)
      }
      if (query.daily) {
        wait()
        document.addEventListener("visibilitychange", check)
        window.addEventListener("focus", check)
      }
      load()
      return () => {
        latest++
        stop()
        clearTimeout(timer)
        document.removeEventListener("visibilitychange", check)
        window.removeEventListener("focus", check)
      }
    },
  }
}

export function useQuery<T>(query: Query<T>): Result<T> {
  const store = useStore()
  // A query is rebuilt on every render; its key says when it's a different one.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const observer = useMemo(() => observe(store, query), [store, query.key])
  return useSyncExternalStore(observer.subscribe, observer.get)
}

export function useSaveStatus(): SaveStatus {
  const { saveStatus } = useStore()
  return useSyncExternalStore(saveStatus.subscribe, saveStatus.get)
}
