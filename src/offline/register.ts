import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url"

const MESSAGE = "open-invoice-cache"

function urlsToCache() {
  const urls = new Set<string>()
  urls.add(new URL("/index.html", location.origin).href)
  urls.add(new URL(wasmUrl, location.origin).href)
  for (const entry of performance.getEntriesByType("resource")) urls.add(entry.name)
  return [...urls]
}

async function cacheLoaded(registration: ServiceWorkerRegistration) {
  const worker = registration.active ?? (await navigator.serviceWorker.ready).active
  worker?.postMessage({ type: MESSAGE, urls: urlsToCache() })
}

function watchLoaded(registration: ServiceWorkerRegistration) {
  let timer = 0
  const send = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void cacheLoaded(registration), 300)
  }
  send()
  if (document.readyState === "complete") send()
  else window.addEventListener("load", send, { once: true })
  try {
    // Lazy routes can finish after the first pass; cache them as they arrive.
    new PerformanceObserver(send).observe({ type: "resource", buffered: true })
  } catch {
    // The worker still caches later fetches if this API is missing.
  }
}

/** Registers in development and production so a local check can turn the network off. */
export function registerServiceWorker() {
  if (!navigator.serviceWorker) return
  void navigator.serviceWorker
    .register("/sw.js")
    .then(async (registration) => {
      await navigator.serviceWorker.ready
      watchLoaded(registration)
    })
    .catch(() => {
      // The app still runs if the worker cannot be registered.
    })
}
