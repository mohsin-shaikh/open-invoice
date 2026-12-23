import { describe, expect, test } from "vitest"
import { contrastWithWhite, DEFAULT_ACCENT, readableAccent } from "./color.ts"

const hex = (value: number) => `#${value.toString(16).padStart(6, "0")}`

describe("accent color", () => {
  test("reaches 4.5:1 with white for any color", () => {
    let seed = 7
    const colors = Array.from({ length: 5000 }, () => {
      seed = (seed * 48271) % 2147483647
      return hex(seed % 0x1000000)
    })
    for (const color of [...colors, "#ffffff", "#ffff00", "#00FFFF", "#777777", "#000000"]) {
      const result = readableAccent(color)
      expect(result, color).toMatch(/^#[0-9a-f]{6}$/)
      expect(contrastWithWhite(result), color).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("leaves a color that already reads well alone, and only darkens others", () => {
    expect(readableAccent("#245c4f")).toBe("#245c4f")
    expect(readableAccent("#767676")).toBe("#767676")
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(readableAccent("#ffd400").slice(at, at + 2), 16))
    expect(b).toBe(0)
    expect(r).toBeGreaterThan(g)
  })

  test("falls back to the default for anything else", () => {
    for (const color of [undefined, null, "", "red", "#fff", "#12345g"]) {
      expect(readableAccent(color)).toBe(DEFAULT_ACCENT)
    }
    expect(contrastWithWhite(DEFAULT_ACCENT)).toBeGreaterThanOrEqual(4.5)
  })
})
