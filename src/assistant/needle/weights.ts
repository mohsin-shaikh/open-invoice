// Rebuilds the ONNX graph's external weights file (about 243 MB) from the 35 MB .cact archive,
// following the graph's manifest, so only the archive has to be downloaded.
// Written from the behaviour of buildWeights() in mrfakename/needle3-webgpu (Apache 2.0).

import { dequant, type Cact } from "./cact.ts"

export type Manifest = {
  // The external data file name the graph refers to.
  data: string
  size: number
  tensors: { record: number; dtype: string; offset: number; length: number }[]
}

// float32 → IEEE half, round to nearest even.
export function floatToHalf(value: number) {
  const f32 = new Float32Array(1)
  const u32 = new Uint32Array(f32.buffer)
  f32[0] = value
  const x = u32[0]
  const sign = (x >>> 16) & 0x8000
  const exponent = (x >>> 23) & 0xff
  let mantissa = x & 0x7fffff
  if (exponent === 0xff) return sign | 0x7c00 | (mantissa ? 0x200 : 0)
  let e = exponent - 127 + 15
  if (e >= 0x1f) return sign | 0x7c00
  if (e <= 0) {
    if (e < -10) return sign
    mantissa |= 0x800000
    const shift = 14 - e
    let half = mantissa >>> shift
    const rest = mantissa & ((1 << shift) - 1)
    const middle = 1 << (shift - 1)
    if (rest > middle || (rest === middle && half & 1)) half++
    return sign | half
  }
  let half = (e << 10) | (mantissa >>> 13)
  const rest = mantissa & 0x1fff
  if (rest > 0x1000 || (rest === 0x1000 && half & 1)) half++
  return sign | half
}

export function buildWeights(cact: Cact, manifest: Manifest, onProgress?: (done: number, total: number) => void) {
  const out = new Uint8Array(manifest.size)
  const view = new DataView(out.buffer)
  const total = manifest.tensors.reduce((sum, tensor) => sum + tensor.length, 0)
  let done = 0
  for (const tensor of manifest.tensors) {
    const values = dequant(cact, tensor.record)
    if (tensor.dtype === "float16") {
      for (let i = 0; i < values.length; i++) view.setUint16(tensor.offset + i * 2, floatToHalf(values[i]), true)
    } else if (tensor.dtype === "int64") {
      for (let i = 0; i < values.length; i++) view.setBigInt64(tensor.offset + i * 8, BigInt(Math.round(values[i])), true)
    } else {
      for (let i = 0; i < values.length; i++) view.setFloat32(tensor.offset + i * 4, values[i], true)
    }
    done += tensor.length
    onProgress?.(done, total)
  }
  return out
}
