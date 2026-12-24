import { defineConfig, mergeConfig } from "vitest/config"
import viteConfig from "./client/vite.config.ts"

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      setupFiles: ["./client/src/test/setup.ts"],
      css: false,
    },
  })
)
