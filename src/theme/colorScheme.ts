import { createColorScheme, createLocalStorage } from "@ui-sdk/core"

export const colorScheme = createColorScheme({
  storage: createLocalStorage("invoice-builder:color-scheme"),
  global: true,
})
