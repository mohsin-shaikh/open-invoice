// Reader for Needle 3's .cact archive (Cactus Compute, Apache 2.0).
// Ported from mrfakename/needle3-ONNX code/cact.py (Apache 2.0). It dequantises each record to
// float32 the way the reference exporter does: CQ records are LSB-packed Lloyd-Max indices per
// group along the input axis, scaled by an fp16 norm and rotated back by a Walsh-Hadamard matrix.

const TAG = 0x05e12a84
const FP16 = 1
const FP32 = 2
const CQ = 3
const HEADER_BYTES = 48 * 4 + 4 // "<48If"
const RECORD_BYTES = 44 // "<BBHIIIIQQII"
const CODEBOOK_BITS = [2, 3, 4]

export type CactRecord = {
  dtype: number
  shape: number[]
  offset: number
  nbytes: number
  group: number
  bits: number
}

export type CactConfig = Record<string, number> & { engram_slots: number }

export type Cact = {
  bytes: Uint8Array
  config: CactConfig
  records: CactRecord[]
  codebooks: Record<number, Float32Array>
}

const configNames = [
  "kv_window", "kv_bits", "vocab_size", "out_vocab", "d_model", "num_heads", "num_kv_heads",
  "num_layers", "qk_head_dim", "v_head_dim", "max_seq_len", "hada_n", "mhc_lanes",
  "sliding_window", "gmask_lo", "gmask_hi", "qkv_conv_taps", "engram_slots", "engram_sub_dim",
  "num_engram_tables", "engram_conv_taps", "engram_conv_dilation", "engram_seed_heads",
]

export function parseCact(bytes: Uint8Array): Cact {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (offset: number) => view.getUint32(offset, true)
  if (u32(0) !== TAG) throw new Error("This isn't a Needle 3 .cact archive.")
  const count = u32(4)
  const codebookCount = u32(8)
  const config = Object.fromEntries(configNames.map((name, i) => [name, u32((3 + i) * 4)])) as CactConfig

  let offset = HEADER_BYTES
  const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + codebookCount * 4))
  const codebooks: Record<number, Float32Array> = {}
  let at = 0
  for (const bits of CODEBOOK_BITS) {
    codebooks[bits] = all.subarray(at, at + (1 << bits))
    at += 1 << bits
  }
  offset += codebookCount * 4

  const records: CactRecord[] = []
  for (let i = 0; i < count; i++) {
    const ndim = view.getUint8(offset + 1)
    records.push({
      dtype: view.getUint8(offset),
      shape: Array.from({ length: ndim }, (_, d) => u32(offset + 4 + d * 4)),
      offset: Number(view.getBigUint64(offset + 20, true)),
      nbytes: Number(view.getBigUint64(offset + 28, true)),
      group: u32(offset + 36),
      bits: u32(offset + 40),
    })
    offset += RECORD_BYTES
  }
  return { bytes, config, records, codebooks }
}

export function halfToFloat(half: number) {
  const sign = half & 0x8000 ? -1 : 1
  const exponent = (half >> 10) & 0x1f
  const fraction = half & 0x3ff
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024)
  if (exponent === 31) return fraction ? NaN : sign * Infinity
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024)
}

// In-place Walsh-Hadamard transform of x[start .. start+n), Sylvester order, scaled by 1/sqrt(n):
// the same as multiplying the row by cact.py's hadamard(n), which is symmetric.
function hadamard(x: Float32Array, start: number, n: number) {
  for (let h = 1; h < n; h <<= 1) {
    for (let i = start; i < start + n; i += h << 1) {
      for (let j = i; j < i + h; j++) {
        const a = x[j]
        const b = x[j + h]
        x[j] = a + b
        x[j + h] = a - b
      }
    }
  }
  const scale = 1 / Math.sqrt(n)
  for (let i = start; i < start + n; i++) x[i] *= scale
}

const blob = (cact: Cact, record: CactRecord) =>
  cact.bytes.subarray(record.offset, record.offset + record.nbytes)

// A record's raw bytes (the tokenizer is stored this way).
export const recordBytes = (cact: Cact, index: number) => blob(cact, cact.records[index])

// Any numeric record as float32, row-major in its shape.
export function dequant(cact: Cact, index: number): Float32Array {
  const record = cact.records[index]
  const data = blob(cact, record)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = record.shape.reduce((a, b) => a * b, 1)

  if (record.dtype === FP16) {
    const out = new Float32Array(size)
    for (let i = 0; i < size; i++) out[i] = halfToFloat(view.getUint16(i * 2, true))
    return out
  }
  if (record.dtype === FP32) {
    const out = new Float32Array(size)
    for (let i = 0; i < size; i++) out[i] = view.getFloat32(i * 4, true)
    return out
  }
  if (record.dtype !== CQ) throw new Error(`Record ${index} isn't numeric.`)

  const [rows, cols] = record.shape
  const { group, bits } = record
  const padded = Math.ceil(cols / group) * group
  const packedPerRow = (padded * bits) / 8
  const normsAt = rows * packedPerRow
  const codebook = cact.codebooks[bits]
  const mask = (1 << bits) - 1
  const out = new Float32Array(rows * cols)
  const row = new Float32Array(padded)

  for (let r = 0; r < rows; r++) {
    // Every 8 indices are packed little-endian into `bits` bytes (at most 32 bits for 4-bit codes).
    for (let chunk = 0; chunk < padded / 8; chunk++) {
      let word = 0
      const base = r * packedPerRow + chunk * bits
      for (let b = 0; b < bits; b++) word = (word | (data[base + b] << (8 * b))) >>> 0
      for (let i = 0; i < 8; i++) row[chunk * 8 + i] = codebook[(word >>> (i * bits)) & mask]
    }
    for (let g = 0; g < padded / group; g++) {
      const norm = halfToFloat(view.getUint16(normsAt + (r * (padded / group) + g) * 2, true))
      for (let i = g * group; i < (g + 1) * group; i++) row[i] *= norm
      hadamard(row, g * group, group)
    }
    out.set(row.subarray(0, cols), r * cols)
  }
  return out
}
