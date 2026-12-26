// Caches the app shell, its scripts, styles, and the sql.js WebAssembly file.

const CACHE = "open-invoice-v1"
const SHELL = ["/index.html", "/favicon.svg", "/manifest.webmanifest"]
// Vite preview sends Vary: Origin; ignore it so a cached script still matches offline.
const MATCH = { ignoreVary: true }

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  // The next navigation is controlled. Claiming mid-load can abort Vite's module requests.
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          // "needle3-" holds an on-device model's download, which nothing reads any more.
          .filter((key) => (key.startsWith("open-invoice-") && key !== CACHE) || key.startsWith("needle3-"))
          .map((key) => caches.delete(key)),
      ),
    ),
  )
})

// The invoice page a client opens, and its address. It's none of the app's, and is never kept.
function isInvoice(url) {
  return url.pathname.startsWith("/i/") || url.pathname === "/invoice.html"
}

function shouldCache(url) {
  if (url.origin !== self.location.origin) return false
  if (url.pathname === "/sw.js") return false
  if (url.pathname.startsWith("/api/")) return false
  if (isInvoice(url)) return false
  return true
}

async function store(cache, request, response) {
  if (!response || !response.ok || response.type === "opaque") return
  await cache.put(request, response.clone())
}

// Every route is the same page, so one copy, kept current, stands in for all of them offline. A copy
// per URL would bring back whatever version that URL was last loaded with.
async function page(request) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    const html = (response.headers.get("content-type") || "").includes("text/html")
    if (html && !response.redirected) {
      try {
        await store(cache, "/index.html", response)
      } catch {
        // A cache write failure must not hide a good network response.
      }
    }
    return response
  } catch (error) {
    const shell = await cache.match("/index.html", MATCH)
    if (shell) return shell
    throw error
  }
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    if (shouldCache(new URL(request.url))) {
      try {
        await store(cache, request, response)
      } catch {
        // A cache write failure must not hide a good network response.
      }
    }
    return response
  } catch (error) {
    const cached = await cache.match(request, MATCH)
    if (cached) return cached
    throw error
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname === "/sw.js") return
  // The server's answers are never cached, and never stood in for.
  if (url.pathname.startsWith("/api/")) return
  // Left to the browser: kept as a page, it would stand in for the app.
  if (isInvoice(url)) return
  const isPage = request.mode === "navigate" && request.destination === "document"
  event.respondWith(isPage ? page(request) : networkFirst(request))
})

self.addEventListener("message", (event) => {
  const data = event.data
  if (!data || data.type !== "open-invoice-cache" || !Array.isArray(data.urls)) return
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      for (const href of data.urls) {
        try {
          const url = new URL(href, self.location.origin)
          if (!shouldCache(url)) continue
          if (await cache.match(url.href, MATCH)) continue
          const response = await fetch(url.href)
          await store(cache, url.href, response)
        } catch {
          // Left for a later visit if this URL cannot be fetched now.
        }
      }
    }),
  )
})
