// The invoice page printed to a PDF. One adapter, for Cloudflare's BROWSER binding (Browser Run).

import { PAPER_READY } from "@open-invoice/shared"

export type Pdf = { print(url: string): Promise<ArrayBuffer> }

// The binding, as much of it as is used.
export type BrowserBinding = { quickAction(action: "pdf", options: object): Promise<Response> }

// An email takes 25 MiB in all, and an attachment grows by a third on the way.
export const PDF_MAX_BYTES = 10 * 1024 * 1024
// The person is waiting.
export const PDF_TIMEOUT = 20_000

/** Why there's no PDF, as a short code that can be logged: nothing from the page or the browser is in it. */
export class PdfError extends Error {
  readonly code: "timeout" | "refused" | "not_pdf" | "too_large"

  constructor(code: PdfError["code"]) {
    super(`No PDF (${code}).`)
    this.name = "PdfError"
    this.code = code
  }
}

async function read(response: Response, max: number) {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body!.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new PdfError("too_large")
    }
    chunks.push(value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole.buffer
}

export function createPdf(binding: BrowserBinding, { timeout = PDF_TIMEOUT, max = PDF_MAX_BYTES } = {}): Pdf {
  async function print(url: string) {
    const response = await binding.quickAction("pdf", {
      url,
      gotoOptions: { timeout: 15_000 },
      // The drawn paper, not a length of time. A page that can't show the invoice never has it, and then
      // there's an error in place of a PDF.
      waitForSelector: { selector: PAPER_READY, timeout: 15_000 },
      actionTimeout: timeout,
      // Otherwise the same address gets the last PDF again for 5 seconds, with what was due then.
      cacheTTL: 0,
      // The paper's own @page rules set its size, letter or A4, its margins and its page numbers.
      pdfOptions: { printBackground: true, preferCSSPageSize: true },
    })
    if (!response.ok || !response.body) throw new PdfError("refused")
    const content = await read(response, max)
    if (new TextDecoder().decode(content.slice(0, 5)) !== "%PDF-") throw new PdfError("not_pdf")
    return content
  }

  return {
    async print(url) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PdfError("timeout")), timeout)
      })
      try {
        return await Promise.race([print(url), late])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
