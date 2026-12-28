import { PAPER_READY } from "@open-invoice/shared"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createPdf, type BrowserBinding } from "./pdf.ts"

const URL = "https://pay.example.com/i/token#preview"
const answering = (response: () => Response) => {
  const asked: [string, object][] = []
  const binding: BrowserBinding = { quickAction: async (action, options) => (asked.push([action, options]), response()) }
  return { binding, asked }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("the PDF", () => {
  it("is asked for as the paper prints it, once it's drawn", async () => {
    const { binding, asked } = answering(() => new Response("%PDF-1.7 the rest"))
    expect(new TextDecoder().decode(await createPdf(binding).print(URL))).toBe("%PDF-1.7 the rest")
    expect(asked).toEqual([
      [
        "pdf",
        expect.objectContaining({
          url: URL,
          cacheTTL: 0,
          waitForSelector: expect.objectContaining({ selector: PAPER_READY }),
          pdfOptions: { printBackground: true, preferCSSPageSize: true },
        }),
      ],
    ])
    // The page's own content policy holds: nothing is put into it, and a failure isn't passed over.
    for (const option of ["addScriptTag", "addStyleTag", "bestAttempt", "waitForTimeout"])
      expect(asked[0][1]).not.toHaveProperty(option)
  })

  it("is refused unless it's a PDF of a size that can be emailed", async () => {
    const bad = [
      [() => new Response("%PDF- an error page", { status: 422 }), "refused"],
      [() => Response.json({ success: false }), "not_pdf"],
      [() => new Response("%PDF-" + "x".repeat(20)), "too_large"],
    ] as const
    for (const [response, code] of bad)
      await expect(createPdf(answering(response).binding, { max: 20 }).print(URL)).rejects.toMatchObject({ code })
  })

  it("is given up on after its time", async () => {
    vi.useFakeTimers()
    const printed = createPdf({ quickAction: () => new Promise(() => {}) }).print(URL)
    const refused = expect(printed).rejects.toMatchObject({ code: "timeout" })
    await vi.advanceTimersByTimeAsync(20_000)
    await refused
  })
})
