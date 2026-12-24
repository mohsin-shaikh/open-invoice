import { serve } from "@hono/node-server"
import { createApp } from "./app.ts"
import { readConfig, type Config } from "./config.ts"
import { createProvider } from "./providers/index.ts"

let config: Config
try {
  config = readConfig(process.env)
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}

const app = createApp({
  config,
  provider: config.assistant && createProvider(config.assistant.provider, config.assistant),
  now: Date.now,
  log: (entry) => console.log(JSON.stringify(entry)),
})

const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
  const on = config.assistant && config.accessCodes.length
  console.log(`Listening on http://localhost:${port}. The assistant is ${on ? "on" : "off"}.`)
})

const stop = () => {
  server.close(() => process.exit(0))
  // A command takes 7 seconds at most; don't wait longer for open connections.
  setTimeout(() => process.exit(0), 8000).unref()
}
process.once("SIGTERM", stop)
process.once("SIGINT", stop)
