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

// What the Worker does with /i/<token>, for development: the client's invoice page. Its headers are the
// Worker's to set, and would stop Vite's own scripts here.
function invoicePage(): Plugin {
  return {
    name: 'invoice-page',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/i/')) return next()
        const html = await readFile(new URL('invoice.html', import.meta.url), 'utf8')
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(await server.transformIndexHtml(req.url, html))
      })
    },
  }
}

const entry = (name: string) => fileURLToPath(new URL(name, import.meta.url))

export default defineConfig({
  plugins: [react(), webmcpRelay(), invoicePage()],
  // Two pages in one build: the app, and the invoice a client opens.
  build: { rolldownOptions: { input: { index: entry('index.html'), invoice: entry('invoice.html') } } },
  server: {
    port: 5173,
    strictPort: true,
    // Not the string form, which changes Host: the Worker refuses a change whose Origin isn't its own address,
    // and a browser here sends this server's.
    proxy: { "/api": { target: "http://localhost:8787" } },
  },
})
