export const DEFAULT_ACCENT = "#1f4e79"

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

function luminance(hex: string) {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05)

/**
 * The accent, darkened as far as needed to reach 4.5:1 with white, so it works both as text on the
 * paper and behind white text. Anything but `#rrggbb` gives the default.
 */
export function readableAccent(color: string | null | undefined): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return DEFAULT_ACCENT
  const rgb = channels(color)
  for (let step = 200; ; step--) {
    const hex = `#${rgb.map((c) => Math.round((c * step) / 200).toString(16).padStart(2, "0")).join("")}`
    if (contrastWithWhite(hex) >= 4.5) return hex
  }
}
