// What the assistant no longer reads is taken out of this browser.

import { keep } from "./kept"

const keys = ["assistant:keep-offline", "assistant:needle-3:avoid-webgpu", "assistant:needle-3:single-thread"]

export const removeOldKeys = () => keys.forEach((key) => keep(key, null))
