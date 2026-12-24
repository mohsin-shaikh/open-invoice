// Needle 3's SentencePiece-style tokenizer, read from the last record of the .cact archive.
// Written from the behaviour of mrfakename/needle3-webgpu's needle.js (Apache 2.0): score-ordered
// BPE over code points, user-defined markers like <|im_start|> matched whole, byte fallback.

const META = "\u2581" // "▁"
const UNKNOWN = 1
const CONTROL = 2
const USER = 3
const BYTE = 4

type Piece = { text: string; score: number; type: number }

export class Tokenizer {
  readonly pieces: Piece[]
  private ids = new Map<string, number>()
  private bytes = new Map<number, number>()
  private markers: string[]
  private unknown: number
  private addPrefix: boolean
  private byteFallback: boolean

  constructor(blob: Uint8Array) {
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
    const count = view.getUint32(0, true)
    this.unknown = view.getUint32(16, true)
    this.addPrefix = view.getUint8(20) === 1
    this.byteFallback = view.getUint8(21) === 1
    const decoder = new TextDecoder()
    this.pieces = []
    let offset = 24
    for (let id = 0; id < count; id++) {
      const score = view.getFloat32(offset, true)
      const type = view.getUint8(offset + 4)
      const length = view.getUint16(offset + 5, true)
      offset += 7
      const text = decoder.decode(blob.subarray(offset, offset + length))
      offset += length
      this.pieces.push({ text, score, type })
      if (!this.ids.has(text)) this.ids.set(text, id)
      if (type === BYTE) this.bytes.set(parseInt(text.slice(3, 5), 16), id)
    }
    this.markers = this.pieces
      .filter((piece) => piece.type === USER)
      .map((piece) => piece.text)
      .sort((a, b) => b.length - a.length)
  }

  id(text: string) {
    const id = this.ids.get(text)
    if (id === undefined) throw new Error(`No token "${text}".`)
    return id
  }

  encode(text: string): number[] {
    if (!text) return []
    let input = text.replaceAll(" ", META)
    if (this.addPrefix) input = META + input
    const out: number[] = []
    let pending = ""
    let i = 0
    while (i < input.length) {
      if (input[i] === "<") {
        const marker = this.markers.find((candidate) => input.startsWith(candidate, i))
        if (marker) {
          out.push(...this.bpe(pending))
          pending = ""
          out.push(this.ids.get(marker)!)
          i += marker.length
          continue
        }
      }
      pending += input[i]
      i++
    }
    out.push(...this.bpe(pending))
    return out
  }

  // Repeatedly merges the adjacent pair whose joined text is the highest-scoring piece
  // (ties: leftmost). A binary heap of candidates, with stale entries skipped.
  private bpe(text: string): number[] {
    if (!text) return []
    const symbols = Array.from(text)
    const n = symbols.length
    const prev = Array.from({ length: n }, (_, i) => i - 1)
    const next = Array.from({ length: n }, (_, i) => (i + 1 < n ? i + 1 : -1))
    const alive = new Array<boolean>(n).fill(true)
    type Candidate = { a: number; b: number; score: number; pos: number; text: string }
    const heap: Candidate[] = []
    const better = (x: Candidate, y: Candidate) => x.score > y.score || (x.score === y.score && x.pos < y.pos)
    const push = (item: Candidate) => {
      heap.push(item)
      let i = heap.length - 1
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (!better(heap[i], heap[parent])) break
        ;[heap[i], heap[parent]] = [heap[parent], heap[i]]
        i = parent
      }
    }
    const pop = () => {
      const top = heap[0]
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        let i = 0
        for (;;) {
          const l = 2 * i + 1
          const r = l + 1
          let best = i
          if (l < heap.length && better(heap[l], heap[best])) best = l
          if (r < heap.length && better(heap[r], heap[best])) best = r
          if (best === i) break
          ;[heap[i], heap[best]] = [heap[best], heap[i]]
          i = best
        }
      }
      return top
    }
    const consider = (a: number, b: number) => {
      if (a < 0 || b < 0) return
      const joined = symbols[a] + symbols[b]
      const id = this.ids.get(joined)
      if (id === undefined) return
      push({ a, b, score: this.pieces[id].score, pos: a, text: joined })
    }
    for (let i = 0; i + 1 < n; i++) consider(i, i + 1)

    while (heap.length) {
      const { a, b, text: joined } = pop()
      if (!alive[a] || !alive[b] || next[a] !== b || symbols[a] + symbols[b] !== joined) continue
      symbols[a] = joined
      alive[b] = false
      next[a] = next[b]
      if (next[b] >= 0) prev[next[b]] = a
      consider(prev[a], a)
      consider(a, next[a])
    }

    const out: number[] = []
    for (let i = 0; i >= 0 && i < n; i = next[i]) {
      const id = this.ids.get(symbols[i])
      if (id !== undefined) out.push(id)
      else if (this.byteFallback) {
        for (const byte of new TextEncoder().encode(symbols[i])) out.push(this.bytes.get(byte) ?? this.unknown)
      } else out.push(this.unknown)
    }
    return out
  }

  // Every piece's text, control markers like <think> and <tool_call> included, as the reference
  // comparison script reads the model's reply.
  text(ids: number[]): string {
    const bytes: number[] = []
    const encoder = new TextEncoder()
    for (const id of ids) {
      const piece = this.pieces[id]
      if (!piece) continue
      if (piece.type === BYTE) bytes.push(parseInt(piece.text.slice(3, 5), 16))
      else bytes.push(...encoder.encode(piece.text))
    }
    return new TextDecoder().decode(new Uint8Array(bytes)).replaceAll(META, " ")
  }

  decode(ids: number[]): string {
    const bytes: number[] = []
    const encoder = new TextEncoder()
    for (const id of ids) {
      const piece = this.pieces[id]
      if (!piece || piece.type === CONTROL || piece.type === UNKNOWN) continue
      if (piece.type === BYTE) bytes.push(parseInt(piece.text.slice(3, 5), 16))
      else bytes.push(...encoder.encode(piece.text))
    }
    let text = new TextDecoder().decode(new Uint8Array(bytes)).replaceAll(META, " ")
    if (this.addPrefix && text.startsWith(" ")) text = text.slice(1)
    return text
  }
}
