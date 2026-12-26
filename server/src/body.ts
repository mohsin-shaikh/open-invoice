// The request's body as text, or null once it's over the limit, without reading the rest.

export async function readBody(request: Request, max: number) {
  if (Number(request.headers.get("content-length")) > max) return null
  if (!request.body) return ""
  const reader = request.body.getReader()
  // Decoded as it arrives; a byte order mark is left in, for the JSON check to refuse.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true })
  let text = ""
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}
