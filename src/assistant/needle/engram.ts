// Needle 3's engram n-gram hashing. The model reads hashed n-gram table rows as an input, and
// the hash depends only on token ids, so we compute it. A port of engram_indices() in
// mrfakename/needle3-ONNX code/model.py (Apache 2.0).

export const ENGRAM_WINDOW = 9 // dilation 3 x (4 taps - 1)
const ORDERS = [2, 3]
const HEADS = 3
const SEED = 0x9e3779b9
const PRIME = 0x01000193
export const ENGRAM_TABLES = ORDERS.length * HEADS

// Rows for positions [from, to) of `tokens`. Positions before 0 stay zero (and not ok).
export function engramInputs(tokens: readonly number[], from: number, to: number, slots: number) {
  const rows = to - from
  const idx = new BigInt64Array(rows * ENGRAM_TABLES)
  const ok = new Float32Array(rows * ENGRAM_TABLES)
  for (let r = 0; r < rows; r++) {
    const p = from + r
    if (p < 0) continue
    let t = 0
    for (const [oi, order] of ORDERS.entries()) {
      for (let h = 0; h < HEADS; h++) {
        let acc = Math.imul(SEED, oi * HEADS + h + 1) >>> 0
        for (let j = 0; j < order; j++) {
          const token = p - j >= 0 ? tokens[p - j] : 0
          acc = Math.imul((acc ^ token) >>> 0, PRIME) >>> 0
        }
        acc = (acc ^ (acc >>> 15)) >>> 0
        idx[r * ENGRAM_TABLES + t] = BigInt((acc % slots) + t * slots)
        ok[r * ENGRAM_TABLES + t] = p >= order - 1 ? 1 : 0
        t++
      }
    }
  }
  return { idx, ok, rows }
}
