import { describe, expect, test } from "vitest"
import { ENGRAM_WINDOW } from "./engram"
import { NeedleModel, parseReply, type SessionLike, type TensorLike } from "./model"
import { Tokenizer } from "./tokenizer"
import { floatToHalf } from "./weights"
import { halfToFloat } from "./cact"

// A tokenizer blob in the archive's layout: count, unknown id at 16, flags at 20 and 21, then
// (float32 score, uint8 type, uint16 length, bytes) per piece.
function blob(pieces: [string, number, number][], addPrefix = true) {
  const encoder = new TextEncoder()
  const parts = pieces.map(([text]) => encoder.encode(text))
  const size = 24 + parts.reduce((sum, part) => sum + 7 + part.length, 0)
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, pieces.length, true)
  view.setUint32(16, 0, true)
  view.setUint8(20, addPrefix ? 1 : 0)
  view.setUint8(21, 1)
  let offset = 24
  pieces.forEach(([, score, type], i) => {
    view.setFloat32(offset, score, true)
    view.setUint8(offset + 4, type)
    view.setUint16(offset + 5, parts[i].length, true)
    bytes.set(parts[i], offset + 7)
    offset += 7 + parts[i].length
  })
  return bytes
}

const vocab: [string, number, number][] = [
  ["<unk>", 0, 1],
  ["</s>", 0, 2],
  ["<s>", 0, 2],
  ["<|im_start|>", 0, 3],
  ["<|im_end|>", 0, 3],
  ["<|im_end|>x", 0, 0], // longer pieces aren't markers unless user-defined
  ["<think>", 0, 3],
  ["▁", -1, 0],
  ["a", -2, 0],
  ["b", -2, 0],
  ["c", -2, 0],
  ["ab", -0.5, 0],
  ["bc", -0.1, 0],
  ["▁a", -3, 0],
  ["<0xC3>", 0, 4],
  ["<0xA9>", 0, 4],
]

describe("Tokenizer", () => {
  const tokenizer = new Tokenizer(blob(vocab))
  const ids = (text: string) => tokenizer.encode(text).map((id) => tokenizer.pieces[id].text)

  test("merges the highest-scoring pair first", () => {
    // "bc" (-0.1) beats "ab" (-0.5), which then can't form; "▁a" (-3) still can.
    expect(ids("abc")).toEqual(["▁a", "bc"])
    expect(ids("ab")).toEqual(["▁", "ab"])
  })

  test("matches user markers whole and falls back to bytes", () => {
    expect(ids("<|im_start|>ab<think>")).toEqual(["▁", "<|im_start|>", "ab", "<think>"])
    expect(ids("é")).toEqual(["▁", "<0xC3>", "<0xA9>"])
  })

  test("decodes back to text", () => {
    expect(tokenizer.decode(tokenizer.encode("abc é"))).toBe("abc é")
    expect(tokenizer.text([tokenizer.id("<think>"), tokenizer.id("ab")])).toBe("<think>ab")
  })
})

test("float16 round trip", () => {
  for (const value of [0, 1, -2.5, 0.1, 65504, 1e-5, -3.14159]) {
    expect(halfToFloat(floatToHalf(value))).toBeCloseTo(value, Math.abs(value) < 1e-3 ? 6 : 2)
  }
})

class FakeTensor implements TensorLike {
  type: string
  data: unknown
  dims: readonly number[]
  constructor(type: string, data: unknown, dims: readonly number[]) {
    this.type = type
    this.data = data
    this.dims = dims
  }
}

describe("NeedleModel", () => {
  test("feeds the prompt once, forces <think>, then decodes greedily to </tool_call>", async () => {
    const pieces: [string, number, number][] = [...vocab, ["<tool_call>", 0, 3], ["</tool_call>", 0, 3]]
    const tokenizer = new Tokenizer(blob(pieces))
    const script = [tokenizer.id("ab"), tokenizer.id("<tool_call>"), tokenizer.id("c"), tokenizer.id("</tool_call>")]
    const feeds: Record<string, FakeTensor>[] = []
    const session: SessionLike = {
      async run(input) {
        feeds.push(input as Record<string, FakeTensor>)
        const S = input.input_ids.dims[1]
        const past = Number((input.past_len.data as BigInt64Array)[0])
        const logits = new Float32Array(pieces.length)
        // The prompt and turn steps' logits are ignored (<think> is forced); then follow the script.
        const next = script[feeds.length - 3]
        if (next !== undefined) logits[next] = 1
        return {
          logits: new FakeTensor("float32", logits, [1, pieces.length]),
          conv_state_out: new FakeTensor("float32", input.conv_state.data, input.conv_state.dims),
          present_key: new FakeTensor("float32", new Float32Array(0), [20, 1, 2, past + S, 48]),
          present_value: new FakeTensor("float32", new Float32Array(0), [20, 1, 2, past + S, 64]),
        }
      },
    }
    const model = new NeedleModel(session, FakeTensor, tokenizer, 18432)
    const reply = await model.complete("sys", [], "abc")
    expect(reply).toBe("<think>ab<tool_call>c</tool_call>")

    // Prompt, turn, then one step per generated token except the last.
    expect(feeds).toHaveLength(2 + 4)
    for (const feed of feeds) {
      const S = feed.input_ids.dims[1]
      expect(feed.engram_idx.dims).toEqual([1, ENGRAM_WINDOW + S, 6])
      expect(feed.past_key.dims[3]).toBe(Number((feed.past_len.data as BigInt64Array)[0]))
    }
    expect((feeds[0].input_ids.data as BigInt64Array)[0]).toBe(2n) // BOS
    expect(Number((feeds[2].input_ids.data as BigInt64Array)[0])).toBe(tokenizer.id("<think>"))

    // A second query with the same system and tools reuses the cached prompt.
    feeds.length = 0
    await model.complete("sys", [], "abc")
    expect(feeds[0].input_ids.dims[1]).toBe(tokenizer.encode("\nabc<|im_end|>\n<|im_start|>assistant\n").length)
  })
})

describe("parseReply", () => {
  test("reads the call list", () => {
    expect(parseReply('<think>tax</think><tool_call>[{"name":"set_tax","arguments":{"percent":18}}]</tool_call>')).toEqual({
      reasoning: "tax",
      calls: [{ name: "set_tax", arguments: { percent: 18 } }],
    })
    expect(parseReply("<think>no tool fits</think><tool_call>[]</tool_call>")).toEqual({ reasoning: "no tool fits", calls: [] })
    expect(parseReply("<think>hmm")).toEqual({ error: "The model didn't write a call list (<tool_call>…</tool_call>)." })
  })
})

describe("tools", () => {
  test("a call for a function we don't have is skipped, and the rest still run", async () => {
    const { startCursor, stepsForCalls } = await import("./tools")
    const cursor = startCursor({ path: "/next", labels: ["New client: press", "New invoice: press"] })
    const { steps, skipped } = stepsForCalls(
      [
        { name: "send_email", arguments: {} },
        { name: "add_client", arguments: { name: "Acme", email: "info@therateacme.com", address: "dummy", phone: "1" } },
      ],
      cursor,
    )
    expect(skipped).toEqual(['No function "send_email".'])
    expect(steps.map((step) => step.ref)).toEqual(["New client", "Client name", "Client email", "Billing address line 1", "Save"])
  })
})
