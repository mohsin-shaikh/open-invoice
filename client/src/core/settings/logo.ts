import { MAX_LOGO_BYTES } from "../../db/repos/settings"

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"]

const MAX_FILE_BYTES = 20 * 1024 * 1024
const LONGEST_SIDE = 1200
const SMALLEST_SIDE = 16

export class LogoError extends Error {}

export const WRONG_TYPE = "Choose a PNG, JPEG or WebP picture."
const UNREADABLE = "That file couldn't be read as a picture."

const dataUrlBytes = (url: string) => {
  const data = url.slice(url.indexOf(",") + 1)
  return Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
}

const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new LogoError(UNREADABLE))
    reader.readAsDataURL(file)
  })

/** The file as a data URL that fits the limit, scaled down if it has to be. */
export async function prepareLogo(file: File): Promise<string> {
  if (!LOGO_TYPES.includes(file.type)) throw new LogoError(WRONG_TYPE)
  if (file.size > MAX_FILE_BYTES) throw new LogoError("Choose a picture under 20 MB.")
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new LogoError(UNREADABLE)
  }
  try {
    if (file.size <= MAX_LOGO_BYTES) return await readDataUrl(file)
    const longest = Math.max(bitmap.width, bitmap.height)
    const canvas = document.createElement("canvas")
    for (let side = Math.min(longest, LONGEST_SIDE); side >= SMALLEST_SIDE; side *= 0.75) {
      canvas.width = Math.max(1, Math.round((bitmap.width * side) / longest))
      canvas.height = Math.max(1, Math.round((bitmap.height * side) / longest))
      const context = canvas.getContext("2d")
      if (!context) break
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      // PNG and WebP keep transparency; a browser that can't write WebP writes PNG.
      const url = canvas.toDataURL(file.type, 0.9)
      if (dataUrlBytes(url) <= MAX_LOGO_BYTES) return url
    }
    throw new LogoError("That picture couldn't be made small enough. Try a simpler one.")
  } finally {
    bitmap.close()
  }
}
