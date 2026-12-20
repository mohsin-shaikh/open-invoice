export type DevicePath = "webgpu-f16" | "webgpu" | "wasm"

// navigator.gpu existing isn't enough: requestAdapter() can still return null.
export async function pickDevice(): Promise<DevicePath> {
  const gpu = (globalThis.navigator as Navigator & { gpu?: GpuLike } | undefined)?.gpu
  const adapter = await gpu?.requestAdapter().catch(() => null)
  if (!adapter) return "wasm"
  return adapter.features.has("shader-f16") ? "webgpu-f16" : "webgpu"
}

type GpuLike = { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> }
