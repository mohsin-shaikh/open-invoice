// What the three adapters share. Errors name the provider and the status, nothing else: the key,
// the command and the reply's body stay out of them.

export class ProviderError extends Error {
  override name = "ProviderError"
  // The provider's HTTP status when it answered with an error, for the log.
  status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

// Stands for an answer that can't be used, such as broken arguments. checkCalls drops it.
export const UNUSABLE_CALL = { name: "", arguments: "" }

export async function postJson(
  provider: string,
  send: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response
  try {
    response = await send(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    throw new ProviderError(`${provider} couldn't be reached.`)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new ProviderError(`${provider} answered HTTP ${response.status}.`, response.status)
  }
  const reply: unknown = await response.json().catch(() => null)
  if (typeof reply !== "object" || reply === null) throw new ProviderError(`${provider} sent an unreadable reply.`)
  return reply
}

export const tokenCount = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0)
