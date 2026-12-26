import { configDefaults, defineConfig, mergeConfig } from "vitest/config"
import viteConfig from "./client/vite.config.ts"

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: "app",
            environment: "jsdom",
            setupFiles: ["./client/src/test/setup.ts"],
            css: false,
            exclude: [...configDefaults.exclude, "server/**"],
          },
        },
        // The server has no page, and Miniflare can't start inside jsdom.
        {
          test: {
            name: "server",
            environment: "node",
            include: ["server/**/*.test.ts"],
            // Some make hundreds of calls to a real D1, which is slow while other work runs. One that times out
            // keeps writing to the database the next ones use, and they fail too.
            testTimeout: 30_000,
          },
        },
      ],
    },
  })
)
