// One function for each of the cloud's routes. Nothing here logs: a body can hold an invoice, an
// address, a code or a link.

import type {
  CloudErrorCode,
  CloudStatusAnswer,
  CodeAnswer,
  EmailAnswer,
  EventsAnswer,
  LinkAnswer,
  SendAnswer,
  SentInvoice,
  SettledAnswer,
} from "@open-invoice/shared"

/** The server's codes, its sign-in one, and what can go wrong on the way. */
export type CloudFailure = CloudErrorCode | "wrong_code" | "offline" | "unreachable" | "timeout" | "reply"

// Each says what happened and what to do. A record, so a new code can't be left without one.
const MESSAGES: Record<CloudFailure, string> = {
  offline: "You're offline. Connect to the internet and try again.",
  unreachable: "The server can't be reached. Try again in a moment.",
  timeout: "The server took too long to answer. Try again.",
  reply: "The server sent an answer the app can't read. Reload the app and try again.",
  invalid_request: "The server didn't accept this. Check what you entered and try again.",
  unsupported_version: "The app and the server are different versions. Reload the app and try again.",
  not_signed_in: "You're signed out. Sign in under Settings → Cloud.",
  wrong_code: "That code is wrong or has expired. Ask for a new one.",
  foreign_origin: "The server refused this address. Open the app at its own address and try again.",
  business_stopped: "This account has been stopped. Ask whoever runs the server.",
  not_found: "This invoice isn't on the server any more. Send it again.",
  invoice_changed:
    "The server has another version of this invoice, from another copy of these books. Copy this invoice and send the copy.",
  number_taken:
    "The server already has another invoice with this number. These books may be an older copy: open the newest one.",
  invoice_void: "This invoice is void on the server, so it can't be sent or get a new link.",
  too_large: "This invoice is too large to send. Shorten it or use a smaller logo.",
  link_closed: "This invoice's link is closed, so nothing was emailed. Make a new link, then send again.",
  email_quota:
    "That's all the emails for today: 5 for an invoice and 50 in all. Send the link yourself, or try tomorrow.",
  email_refused:
    "That address can't get email from this server: it bounced or marked one as spam. Check it, or send the link yourself.",
  email_unverified:
    "This server can only email addresses verified in its Cloudflare account. Send the link yourself, or ask whoever runs the server.",
  email_limit: "The server has reached its email limit. Try again later, or send the link yourself.",
  email_setup: "The server's email isn't set up right. Send the link yourself, and tell whoever runs the server.",
  email_failed: "The email couldn't be sent. Try again, or send the link yourself.",
  rate_limited: "The server is taking no more for now. Wait a while, then try again.",
  cloud_off: "The cloud is off on this server.",
  bad_config: "The server's cloud settings are wrong. Ask whoever runs it to check its log.",
  internal: "The server had a problem. Try again in a moment.",
}

function waitFor(seconds: number) {
  const [count, unit] =
    seconds < 90 ? [seconds, "second"] : seconds < 5400 ? [Math.round(seconds / 60), "minute"] : [Math.ceil(seconds / 3600), "hour"]
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}

export class CloudError extends Error {
  readonly code: CloudFailure
  /** Seconds, from a 429's Retry-After. */
  readonly retryAfter?: number
  /** With `invalid_request`: names the field, never its value. */
  readonly problem?: string

  constructor(code: CloudFailure, { retryAfter, problem }: { retryAfter?: number; problem?: string } = {}) {
    // An email's own limit says more than a time to wait.
    super(retryAfter && code !== "email_quota" ? `Too many tries. Wait ${waitFor(retryAfter)}, then try again.` : MESSAGES[code])
    this.name = "CloudError"
    this.code = code
    this.retryAfter = retryAfter
    this.problem = problem
  }
}

export type CloudApiOptions = { fetcher?: typeof fetch; timeout?: number }

const TIMEOUT_MS = 15_000
// An invoice with its logo can be a few megabytes on a slow line.
const SEND_TIMEOUT_MS = 60_000
// The server makes the PDF first, which it gives 20 seconds.
const EMAIL_TIMEOUT_MS = 45_000

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const optionalText = (value: unknown): value is string | null => value === null || typeof value === "string"

// Only an address a browser opens as a page. It goes into links.
function isLink(value: unknown): value is string {
  if (typeof value !== "string") return false
  try {
    return ["https:", "http:"].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

const isCode = (value: Fields) =>
  value.ok === true &&
  typeof value.request === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(value.request) &&
  typeof value.label === "string" &&
  /^[A-Z]{4}$/.test(value.label)
const isStatus = (value: Fields) =>
  typeof value.on === "boolean" && optionalText(value.email) && optionalText(value.business_id)
const isEvent = (value: unknown) =>
  isObject(value) &&
  isAmount(value.number) &&
  value.number > 0 &&
  typeof value.type === "string" &&
  typeof value.document_id === "string" &&
  isObject(value.data) &&
  typeof value.created_at === "string" &&
  !Number.isNaN(Date.parse(value.created_at))
const EMAIL_STATES = ["sending", "sent", "failed", "unknown"]
// A failure this app doesn't know is read as the general one.
const isEmail = (value: Fields) =>
  EMAIL_STATES.includes(value.status as string) && typeof value.pdf === "boolean" && optionalText(value.error)
const isEvents = (value: Fields) =>
  typeof value.more === "boolean" && Array.isArray(value.events) && value.events.every(isEvent)

async function failureFor(response: Response) {
  const body = (await response.json().catch(() => null)) as unknown
  const code = isObject(body) ? body.error : undefined
  const problem = isObject(body) && typeof body.problem === "string" ? body.problem : undefined
  const retry = Number(response.headers.get("retry-after"))
  const retryAfter = response.status === 429 && retry > 0 ? Math.ceil(retry) : undefined
  if (typeof code === "string" && Object.hasOwn(MESSAGES, code)) {
    return new CloudError(code as CloudFailure, { retryAfter, problem })
  }
  // Not one of ours: a proxy's page, or a host with no server.
  return new CloudError(response.status === 429 ? "rate_limited" : response.status >= 500 ? "internal" : "reply", {
    retryAfter,
  })
}

export function createCloudApi({ fetcher, timeout }: CloudApiOptions = {}) {
  async function request<T>(
    method: string,
    path: string,
    valid: (answer: Fields) => boolean,
    body?: object,
    limit = TIMEOUT_MS
  ): Promise<T> {
    const controller = new AbortController()
    let late!: (error: CloudError) => void
    const gaveUp = new Promise<never>((_, reject) => (late = reject))
    const timer = setTimeout(() => {
      late(new CloudError("timeout"))
      controller.abort()
    }, timeout ?? limit)
    const answer = async () => {
      let response: Response
      let text: string
      try {
        response = await (fetcher ?? fetch)(`/api/v1/cloud${path}`, {
          method,
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        })
        if (!response.ok) throw await failureFor(response)
        text = await response.text()
      } catch (error) {
        if (error instanceof CloudError) throw error
        throw new CloudError(navigator.onLine === false ? "offline" : "unreachable")
      }
      let found: unknown
      try {
        found = JSON.parse(text)
      } catch {
        found = null
      }
      if (!isObject(found) || !valid(found)) throw new CloudError("reply")
      return found as T
    }
    try {
      return await Promise.race([answer(), gaveUp])
    } finally {
      clearTimeout(timer)
    }
  }

  const ok = (answer: Fields) => answer.ok === true
  const invoice = (id: string) => `/invoices/${encodeURIComponent(id)}`

  return {
    status: () => request<CloudStatusAnswer>("GET", "/status", isStatus),
    requestCode: (email: string) => request<CodeAnswer>("POST", "/code", isCode, { email }),
    // `request` is from the answer that sent the code.
    signIn: (email: string, code: string, asked: string) =>
      request<{ email: string }>("POST", "/sign-in", (answer) => typeof answer.email === "string", {
        email,
        code,
        request: asked,
      }),
    signOut: () => request("POST", "/sign-out", ok),
    deleteAccount: () => request("DELETE", "/account", ok),
    sendInvoice: (sent: SentInvoice, client_email: string, payment_link: string | null) =>
      request<SendAnswer>(
        "PUT",
        invoice(sent.document_id),
        (answer) => isLink(answer.url) && isAmount(answer.due),
        { invoice: sent, client_email, payment_link },
        SEND_TIMEOUT_MS
      ),
    emailInvoice: (id: string, email_id: string) =>
      request<EmailAnswer>("POST", `${invoice(id)}/email`, isEmail, { email_id }, EMAIL_TIMEOUT_MS),
    tellSettled: (id: string, amount: number) =>
      request<SettledAnswer>("PUT", `${invoice(id)}/settled`, (answer) => isAmount(answer.due), { amount }),
    tellVoid: (id: string) => request("POST", `${invoice(id)}/void`, ok),
    newLink: (id: string) => request<LinkAnswer>("POST", `${invoice(id)}/link`, (answer) => isLink(answer.url)),
    closeLink: (id: string) => request("DELETE", `${invoice(id)}/link`, ok),
    deleteInvoices: () => request("DELETE", "/invoices", ok),
    events: (after: number) => request<EventsAnswer>("GET", `/events?after=${after}`, isEvents),
  }
}

export type CloudApi = ReturnType<typeof createCloudApi>

export const cloudApi = createCloudApi()
