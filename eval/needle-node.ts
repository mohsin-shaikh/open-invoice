// Loads Needle 3 in Node on onnxruntime-node (CPU, fp32 graph), for the eval.
// Downloads the 35 MB archive and the 1.8 MB graph once into eval/.cache/needle3, rebuilds the
// graph's weights file there from the archive, and reuses all of it on later runs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseCact, recordBytes } from "../client/src/assistant/needle/cact.ts"
import { ARCHIVE_URLS, fetchFirst, graphUrls } from "../client/src/assistant/needle/files.ts"
import { NeedleModel, type TensorCtor } from "../client/src/assistant/needle/model.ts"
import { Tokenizer } from "../client/src/assistant/needle/tokenizer.ts"
import { buildWeights, type Manifest } from "../client/src/assistant/needle/weights.ts"

const dir = new URL("./.cache/needle3/", import.meta.url).pathname

async function cached(name: string, urls: string[]) {
  const path = `${dir}${name}`
  if (!existsSync(path)) {
    console.log(`Downloading ${name}…`)
    const response = await fetchFirst(urls)
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()))
  }
  return new Uint8Array(readFileSync(path))
}

export async function loadNeedle() {
  mkdirSync(dir, { recursive: true })
  const urls = graphUrls("fp32")
  const archive = await cached("needle3.cact", ARCHIVE_URLS)
  await cached("model.onnx", urls.graph)
  const manifest = JSON.parse(new TextDecoder().decode(await cached("model.json", urls.manifest))) as Manifest

  const cact = parseCact(archive)
  const dataPath = `${dir}${manifest.data}`
  if (!existsSync(dataPath)) {
    console.log(`Rebuilding ${manifest.data} (${Math.round(manifest.size / 1e6)} MB) from the archive…`)
    writeFileSync(dataPath, buildWeights(cact, manifest))
  }
  const tokenizer = new Tokenizer(recordBytes(cact, cact.records.length - 1))

  const ort = await import("onnxruntime-node")
  // The graph names its weights file, so loading it by path finds the file next to it.
  const session = await ort.InferenceSession.create(`${dir}model.onnx`, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    logSeverityLevel: 3,
  })
  return new NeedleModel(session, ort.Tensor as unknown as TensorCtor, tokenizer, cact.config.engram_slots)
}
