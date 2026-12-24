import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const relayFiles: Record<string, string> = {
  '/webmcp-relay/embed.js': 'text/javascript',
  '/webmcp-relay/widget.html': 'text/html',
}

// Served raw so Vite's HTML handling doesn't inject its client into the relay's blob iframe.
function webmcpRelay(): Plugin {
  const dir = new URL('../node_modules/@mcp-b/webmcp-local-relay/dist/browser/', import.meta.url)
  return {
    name: 'webmcp-relay',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        const type = relayFiles[path]
        if (!type) return next()
        const file = fileURLToPath(new URL(path.slice('/webmcp-relay/'.length), dir))
        res.setHeader('Content-Type', `${type}; charset=utf-8`)
        res.end(await readFile(file))
      })
    },
  }
}

// Cross-origin isolation, so the assistant's model can use several WebAssembly threads
// (SharedArrayBuffer). The app loads nothing from other origins without CORS, and the WebMCP
// relay's frame is a blob URL, which inherits the page's policy. A production host needs the same
// two headers on the page and its scripts. ISOLATION=off npm run dev turns them off.
const isolation =
  process.env.ISOLATION === "off"
    ? undefined
    : { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }

export default defineConfig({
  plugins: [react(), webmcpRelay()],
  server: {
    port: 5173,
    strictPort: true,
    headers: isolation,
    proxy: { "/api": "http://localhost:8787" },
  },
  preview: { headers: isolation },
  // onnxruntime-web starts its WASM threads from its own file (ort.webgpu.bundle.min.mjs, next to
  // import.meta.url). Pre-bundled into .vite/deps, that file isn't there, so serve it as it ships.
  optimizeDeps: { exclude: ["onnxruntime-web"] },
})
