// Where Needle 3's files come from. The archive is Cactus Compute's needle3.cact (35 MB, Apache
// 2.0), as re-hosted with the ONNX graph by mrfakename/needle3-ONNX (Apache 2.0). The graph is
// about 1.8 MB; its 243 MB of weights are rebuilt locally from the archive. No sign-up or terms.

// The archive revision the graph's manifest was built against (as pinned by the authors' demo).
const REVISION = "a27b28c35d53ba24d972a7eafd17cd7e11cfaaf3"
const REPO = `https://huggingface.co/mrfakename/needle3-ONNX/resolve/${REVISION}`
const SPACE = "https://huggingface.co/spaces/mrfakename/needle3-webgpu/resolve/main"

export type GraphKind = "fp32" | "fp16"

export const ARCHIVE_URLS = [`${REPO}/needle3.cact`]

// Tried in order: the model repo at the pinned revision, then the demo Space.
export function graphUrls(kind: GraphKind) {
  const name = kind === "fp16" ? "model_fp16" : "model"
  return {
    graph: [`${REPO}/onnx/${name}.onnx`, `${SPACE}/${name}.onnx`],
    manifest: [`${REPO}/onnx/${name}.json`, `${SPACE}/${name}.json`],
  }
}

export async function fetchFirst(urls: string[], fetcher: typeof fetch = fetch): Promise<Response> {
  const failures: string[] = []
  for (const url of urls) {
    try {
      const response = await fetcher(url)
      if (response.ok) return response
      failures.push(`${url}: HTTP ${response.status}`)
    } catch (error) {
      failures.push(`${url}: ${String(error)}`)
    }
  }
  throw new Error(`Couldn't download a Needle 3 file. ${failures.join("; ")}`)
}
