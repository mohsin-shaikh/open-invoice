// Needle 3 decoding on onnxruntime (web or node): one graph serves the prompt and each new token,
// with a KV cache, a 2-position conv state and the engram rows as inputs. Greedy, forced <think>
// first, stop at </tool_call>, <|im_end|> or end of text. Follows the Runner in
// mrfakename/needle3-ONNX code/model.py and the worker in mrfakename/needle3-webgpu (Apache 2.0).

import { ENGRAM_TABLES, ENGRAM_WINDOW, engramInputs } from "./engram.ts"
import type { Tokenizer } from "./tokenizer.ts"

// The parts of onnxruntime's API we use; onnxruntime-web and onnxruntime-node both fit.
export type TensorLike = { data: unknown; dims: readonly number[]; dispose?: () => void }
export type TensorCtor = new (type: string, data: unknown, dims: readonly number[]) => TensorLike
export type SessionLike = { run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>> }

const LAYERS = 20
const KV_HEADS = 2
const QK = 48
const VD = 64
const CONV = 800
// Room for Needle's reasoning plus a few calls; a reply cut short has no closing tag.
export const MAX_NEW_TOKENS = 400

type State = { conv: TensorLike; key: TensorLike; value: TensorLike; past: number; tokens: number[] }

export type ToolSchema = { name: string; description: string; parameters: Record<string, unknown> }

export function prefixText(system: string, tools: ToolSchema[]) {
  const head = system ? `<|im_start|>system\n${system}<|im_end|>\n` : ""
  return `${head}<|im_start|>user\n<tools>${JSON.stringify(tools)}</tools>`
}

export const turnText = (query: string) => `\n${query}<|im_end|>\n<|im_start|>assistant\n`

// What one reply cost, for the dev box and the console.
export type CompleteStats = {
  prefixTokens: number
  prefixCached: boolean
  queryTokens: number
  newTokens: number
  prefillMs: number
  decodeMs: number
  // Stopped at the token budget instead of a stop token.
  cutOff: boolean
}

export class NeedleModel {
  lastStats?: CompleteStats
  private session: SessionLike
  private Tensor: TensorCtor
  private tokenizer: Tokenizer
  private slots: number
  private ids: { bos: number; think: number; stops: Set<number> }
  private cached?: { key: string; state: State }

  constructor(session: SessionLike, Tensor: TensorCtor, tokenizer: Tokenizer, slots: number) {
    this.session = session
    this.Tensor = Tensor
    this.tokenizer = tokenizer
    this.slots = slots
    const id = (text: string, fallback: number) => {
      try {
        return tokenizer.id(text)
      } catch {
        return fallback
      }
    }
    this.ids = {
      bos: 2,
      think: id("<think>", 6),
      stops: new Set([id("</tool_call>", 11), id("<|im_end|>", 5), 1]),
    }
  }

  private empty(): State {
    const { Tensor } = this
    return {
      conv: new Tensor("float32", new Float32Array(LAYERS * 2 * CONV), [LAYERS, 1, 2, CONV]),
      key: new Tensor("float32", new Float32Array(0), [LAYERS, 1, KV_HEADS, 0, QK]),
      value: new Tensor("float32", new Float32Array(0), [LAYERS, 1, KV_HEADS, 0, VD]),
      past: 0,
      tokens: [],
    }
  }

  // Feeds `fresh` tokens after `state`, returning the logits of the last one and the new state.
  private async step(state: State, fresh: number[]) {
    const { Tensor } = this
    const tokens = [...state.tokens, ...fresh]
    const S = fresh.length
    const engram = engramInputs(tokens, state.past - ENGRAM_WINDOW, state.past + S, this.slots)
    const out = await this.session.run({
      input_ids: new Tensor("int64", BigInt64Array.from(fresh, BigInt), [1, S]),
      engram_idx: new Tensor("int64", engram.idx, [1, ENGRAM_WINDOW + S, ENGRAM_TABLES]),
      engram_ok: new Tensor("float32", engram.ok, [1, ENGRAM_WINDOW + S, ENGRAM_TABLES]),
      past_len: new Tensor("int64", BigInt64Array.from([BigInt(state.past)]), [1]),
      conv_state: state.conv,
      past_key: state.key,
      past_value: state.value,
    })
    const next: State = {
      conv: out.conv_state_out,
      key: out.present_key,
      value: out.present_value,
      past: state.past + S,
      tokens,
    }
    return { logits: out.logits.data as Float32Array, next }
  }

  private release(state: State) {
    if (state === this.cached?.state) return
    state.conv.dispose?.()
    state.key.dispose?.()
    state.value.dispose?.()
  }

  // Reads the system line and tools into the cache and runs a couple of decode steps, so the
  // first real command only pays for its own words.
  async warm(system: string, tools: ToolSchema[]) {
    await this.complete(system, tools, "hello", 2)
  }

  // The model's raw reply (from <think> on) to one query with these tools.
  async complete(system: string, tools: ToolSchema[], query: string, maxNewTokens = MAX_NEW_TOKENS): Promise<string> {
    const key = system + JSON.stringify(tools)
    const started = performance.now()
    const prefixCached = this.cached?.key === key
    if (this.cached?.key !== key) {
      if (this.cached) {
        const old = this.cached.state
        this.cached = undefined
        this.release(old)
      }
      const prefix = [this.ids.bos, ...this.tokenizer.encode(prefixText(system, tools))]
      const { next } = await this.step(this.empty(), prefix)
      this.cached = { key, state: next }
    }

    let state = this.cached!.state
    const queryIds = this.tokenizer.encode(turnText(query))
    let { logits, next } = await this.step(state, queryIds)
    state = next
    const prefilled = performance.now()
    const out: number[] = []
    let cutOff = false
    for (;;) {
      const token = out.length === 0 ? this.ids.think : argmax(logits)
      out.push(token)
      if (this.ids.stops.has(token)) break
      if (out.length >= maxNewTokens) {
        cutOff = true
        break
      }
      const result = await this.step(state, [token])
      this.release(state)
      state = result.next
      logits = result.logits
    }
    this.release(state)
    this.lastStats = {
      prefixTokens: this.cached!.state.past,
      prefixCached,
      queryTokens: queryIds.length,
      newTokens: out.length,
      prefillMs: Math.round(prefilled - started),
      decodeMs: Math.round(performance.now() - prefilled),
      cutOff,
    }
    return this.tokenizer.text(out)
  }
}

function argmax(values: Float32Array) {
  let best = 0
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i
  return best
}

export type ToolCall = { name: string; arguments: Record<string, unknown> }

// "<think>…</think><tool_call>[{"name":…,"arguments":{…}}]</tool_call>"
export function parseReply(text: string): { reasoning: string; calls: ToolCall[] } | { error: string } {
  const reasoning = /<think>([\s\S]*?)(<\/think>|$)/.exec(text)?.[1].trim() ?? ""
  const body = /<tool_call>([\s\S]*?)(<\/tool_call>|$)/.exec(text)?.[1]
  if (body === undefined) return { error: "The model didn't write a call list (<tool_call>…</tool_call>)." }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return { error: "The model's call list isn't valid JSON." }
  }
  const list = Array.isArray(parsed) ? parsed : [parsed]
  const calls: ToolCall[] = []
  for (const item of list) {
    if (!item || typeof item !== "object" || typeof (item as ToolCall).name !== "string")
      return { error: "A call has no function name." }
    const args = (item as ToolCall).arguments
    calls.push({ name: (item as ToolCall).name, arguments: args && typeof args === "object" ? args : {} })
  }
  return { reasoning, calls }
}
