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
  const dir = new URL('./node_modules/@mcp-b/webmcp-local-relay/dist/browser/', import.meta.url)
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

// ASSISTANT_THREADS=1 npm run dev makes the page cross-origin isolated, so the assistant's model
// can use several WebAssembly threads. Off by default: it changes what other pages and frames the
// app can load, and hasn't been checked against the WebMCP relay.
const isolated = process.env.ASSISTANT_THREADS
  ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" }
  : undefined

export default defineConfig({
  plugins: [react(), webmcpRelay()],
  server: { port: 5173, strictPort: true, headers: isolated },
})
