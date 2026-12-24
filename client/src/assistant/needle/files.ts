// Where Needle 3's files come from. The archive is Cactus Compute's needle3.cact (35 MB, Apache
// 2.0), as re-hosted with the ONNX graph by mrfakename/needle3-ONNX (Apache 2.0). The graph is
// about 1.8 MB; its 243 MB of weights are rebuilt locally from the archive. No sign-up or terms.

// The archive revision the graph's manifest was built against (as pinned by the authors' demo).
const REVISION = "a27b28c35d53ba24d972a7eafd17cd7e11cfaaf3"
const REPO = `https://huggingface.co/mrfakename/needle3-ONNX/resolve/${REVISION}`
const SPACE = "https://huggingface.co/spaces/mrfakename/needle3-webgpu/resolve/main"

// Cache Storage, where the files are kept. Older caches start with the same prefix.
export const CACHE = "needle3-a27b28c"
const CACHE_PREFIX = "needle3-"

export type GraphKind = "fp32" | "fp16"

export const ARCHIVE_URLS = [`${REPO}/needle3.cact`]

// Tried in order: the model repo at the pinned revision, then the demo Space.
export function graphUrls(kind: GraphKind) {
  const name = kind === "fp16" ? "model_fp16" : "model"
  return {
    graph: [`${REPO}/onnx/${name}.onnx`, `${SPACE}/${name}.onnx`],
    manifest: [`${REPO}/onnx/${name}.json`, `${SPACE}/${name}.json`],
  }
}

export async function fetchFirst(urls: string[], fetcher: typeof fetch = fetch): Promise<Response> {
  const failures: string[] = []
  for (const url of urls) {
    try {
      const response = await fetcher(url)
      if (response.ok) return response
      failures.push(`${url}: HTTP ${response.status}`)
    } catch (error) {
      failures.push(`${url}: ${String(error)}`)
    }
  }
  throw new Error(`Couldn't download a Needle 3 file. ${failures.join("; ")}`)
}

// The files one load needs, each as the addresses it can come from. `runtime` is onnxruntime's
// WebAssembly file, which the app serves itself.
export function neededFiles(kind: GraphKind, runtime: string): string[][] {
  const { graph, manifest } = graphUrls(kind)
  return [ARCHIVE_URLS, [runtime], graph, manifest]
}

const absolute = (url: string) => new URL(url, globalThis.location?.href).href

// Drops what isn't looked up any more, such as copies kept under a redirect's address.
async function prune(cache: Cache, runtime: string) {
  const known = new Set(
    [...neededFiles("fp32", runtime), ...neededFiles("fp16", runtime)].flat().map(absolute),
  )
  for (const request of await cache.keys()) if (!known.has(absolute(request.url))) await cache.delete(request)
  for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name)
}

export async function openFiles(runtime: string) {
  const cache = await caches.open(CACHE).catch(() => undefined)
  if (cache) await prune(cache, runtime).catch(() => undefined)
  return cache
}

// A file from the cache, or downloaded and kept under the first of its addresses, which is where it
// is looked for. `mustKeep` fails when it can't be kept.
export async function cachedFile(
  cache: Cache | undefined,
  urls: string[],
  { onProgress, mustKeep }: { onProgress?: (fraction: number) => void; mustKeep?: boolean } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  if (mustKeep && !cache) throw new Error("This browser won't let the app keep files.")
  for (const url of urls) {
    const hit = await cache?.match(url)
    if (hit) return new Uint8Array(await hit.arrayBuffer())
  }
  const response = await fetchFirst(urls)
  const total = Number(response.headers.get("content-length")) || 0
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    if (total) onProgress?.(Math.min(1, loaded / total))
  }
  const bytes = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  try {
    await cache?.put(urls[0], new Response(bytes))
  } catch (error) {
    if (mustKeep) throw error
  }
  return bytes
}

export async function hasFiles(files: string[][]) {
  if (!(await caches.has(CACHE))) return false
  const cache = await caches.open(CACHE)
  for (const urls of files) {
    let found = false
    for (const url of urls) found ||= Boolean(await cache.match(url))
    if (!found) return false
  }
  return true
}

export async function removeFiles() {
  for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX)) await caches.delete(name)
}
