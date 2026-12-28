import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import { getCloudSetting, saveCloudSetting } from "../../db/repos/cloud"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { recordPayment } from "../../db/repos/payments"
import { fakeCloud } from "../../test/cloud"
import { routes as invoiceRoutes } from "../invoices"
import { renderRoutes } from "../test-utils"
import { routes as settingsRoutes } from "."

afterEach(() => {
  toast.dismiss()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ID = "11111111-1111-4111-8111-111111111111"

// The one sync of a store asks through the page's own fetch.
function server() {
  const cloud = fakeCloud()
  vi.stubGlobal("fetch", cloud.fetcher)
  return cloud
}

async function open(path: string, { account = "business-a", currency = "USD", issued = true } = {}) {
  const view = await renderRoutes([...invoiceRoutes, ...settingsRoutes], "invoices")
  await act(() =>
    view.store.write((db) => {
      if (account) saveCloudSetting(db, { business_id: account })
      const lines = [{ id: "one-1", name: "Work", quantity: "1", unit_price: "100" }]
      saveDraft(db, { id: ID, type: "invoice", party_id: view.client, currency, issue_date: "2026-01-01", due_date: "2026-02-01", lines })
      if (issued) {
        issueDocument(db, ID)
        recordPayment(db, { document_id: ID, amount: 4000, paid_on: "2026-01-05", method: "Check" })
      }
    })
  )
  await act(() => view.router.navigate(`/${path}`))
  return view
}

test("signing in asks for a code, moves to its field, and puts the books with the account", async () => {
  const cloud = server()
  cloud.server.email = null
  const { user, store } = await open("settings/cloud", { account: "" })
  const email = await screen.findByRole("textbox", { name: "Your email" })
  expect(email.closest("[data-agent-hidden]")).not.toBeNull()
  await user.type(email, "ada@example.com{Enter}")
  const code = await screen.findByRole("textbox", { name: "Enter the code from the email marked KXTR" })
  expect(document.activeElement).toBe(code)
  expect(code.getAttribute("autocomplete")).toBe("one-time-code")
  expect(code.getAttribute("inputmode")).toBe("numeric")
  await user.type(code, "123456{Enter}")
  expect(screen.getByText("Enter the 8 digits from the email.")).toBeTruthy()
  await user.clear(code)
  await user.type(code, "1234 5678{Enter}")
  expect(await screen.findByText("These books are with this account.")).toBeTruthy()
  expect(cloud.server.requests.find((one) => one.call === "POST /sign-in")!.body).toEqual({
    email: "ada@example.com",
    code: "12345678",
    request: "1".padStart(43, "r"),
  })
  expect(await store.write(getCloudSetting)).toMatchObject({ business_id: "business-a" })
})

test("a new code is tried with its own request, and a refused one keeps the old", async () => {
  const cloud = server()
  cloud.server.email = null
  const { user } = await open("settings/cloud", { account: "" })
  await user.type(await screen.findByRole("textbox", { name: "Your email" }), "ada@example.com{Enter}")
  const again = await screen.findByRole("button", { name: "Send a new code" })
  cloud.server.fail = (call) => (call === "POST /code" ? { status: 429, error: "rate_limited", retryAfter: 3600 } : null)
  await user.click(again)
  expect(await screen.findByText("Too many tries. Wait 60 minutes, then try again.")).toBeTruthy()
  expect(screen.getByRole("textbox", { name: /marked KXTR/ })).toBeTruthy()
  cloud.server.fail = null
  await user.click(again)
  await user.type(await screen.findByRole("textbox", { name: /marked MWHA/ }), "12345678{Enter}")
  await waitFor(() => expect(cloud.calls()).toContain("POST /sign-in"))
  expect(cloud.server.requests.find((one) => one.call === "POST /sign-in")!.body!.request).toBe("2".padStart(43, "r"))
})

test("an agent can't see the code or sign in", async () => {
  const cloud = server()
  cloud.server.email = null
  const { user } = await open("settings/cloud", { account: "" })
  await user.type(await screen.findByRole("textbox", { name: "Your email" }), "ada@example.com{Enter}")
  await user.type(await screen.findByRole("textbox", { name: /marked KXTR/ }), "12345678")
  const agent = createAgent()
  const seen = await act(async () => JSON.stringify(agent.snapshot()))
  expect(seen).not.toContain("12345678")
  expect(seen).not.toContain("marked KXTR")
  const done = await act(() => agent.act({ steps: [{ ref: "Sign in", action: "press" }] }))
  expect(done.ok).toBe(false)
  expect(cloud.calls()).not.toContain("POST /sign-in")
})

test("books with another account are moved only after asking", async () => {
  const cloud = server()
  cloud.server.business = "business-b"
  const { user, store } = await open("settings/cloud")
  await user.click(await screen.findByRole("button", { name: "Use this account…" }))
  const dialog = await screen.findByRole("alertdialog")
  const confirm = within(dialog).getByRole("button", { name: "Use this account" })
  expect(confirm.getAttribute("data-agent-confirm")).toBeTruthy()
  expect(await store.write(getCloudSetting)).toMatchObject({ business_id: "business-a" })
  await user.click(confirm)
  await waitFor(async () => expect(await store.write(getCloudSetting)).toMatchObject({ business_id: "business-b" }))
})

test("turning off asks first, and says when the server can't be reached", async () => {
  const cloud = server()
  cloud.server.fail = (call) => (call === "DELETE /invoices" ? "offline" : null)
  const { user, store } = await open("settings/cloud")
  await user.click(await screen.findByRole("button", { name: "Turn off…" }))
  const dialog = await screen.findByRole("alertdialog")
  const confirm = within(dialog).getByRole("button", { name: "Turn off" })
  expect(confirm.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(confirm)
  expect(await screen.findByText("The server can't be reached. Try again in a moment.")).toBeTruthy()
  expect(await store.write(getCloudSetting)).toMatchObject({ business_id: "business-a" })
  expect(screen.getByRole("button", { name: "Delete account…" })).toBeTruthy()
})

test("a payment link from elsewhere is refused, saying which are taken", async () => {
  server()
  const { user } = await open("settings/cloud")
  const link = await screen.findByRole("textbox", { name: "Usual payment link" })
  await user.type(link, "https://example.com/pay{Enter}")
  expect(await screen.findByText(/Stripe, Square, PayPal or Venmo$/)).toBeTruthy()
})

test.each([
  ["books with no account", { account: "" }],
  ["another currency", { currency: "EUR" }],
  ["a draft", { issued: false }],
])("there is no Send for %s", async (_, options) => {
  server()
  await open(`invoices/${ID}`, options)
  await screen.findByRole("heading", { level: 1, name: /invoice/i })
  expect(screen.queryByRole("button", { name: "Send…" })).toBeNull()
})

test("sending once, however often it's pressed, gives the link and notes it in history", async () => {
  const cloud = server()
  const { user } = await open(`invoices/${ID}`)
  await user.click(await screen.findByRole("button", { name: "Send…" }))
  const dialog = await screen.findByRole("dialog", { name: /^Send invoice/ })
  const email = await within(dialog).findByRole<HTMLInputElement>("textbox", { name: "Client's email" })
  expect(email.value).toBe("ap@globex.test")
  const payment = within(dialog).getByRole("textbox", { name: "Payment link" })
  await user.type(payment, "http://paypal.me/x")
  const send = within(dialog).getByRole("button", { name: "Send" })
  expect(send.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(send)
  expect(within(dialog).getByText(/must be an https link to Stripe, Square, PayPal or Venmo/)).toBeTruthy()
  expect(document.activeElement).toBe(payment)
  await user.clear(payment)

  // Twice at once: the fake server answers too fast for a double click to be one.
  fireEvent.click(send)
  fireEvent.click(send)
  const link = await within(dialog).findByRole<HTMLInputElement>("textbox", { name: "Client's link" })
  expect(link.value).toBe("https://pay.test/i/token-1")
  await waitFor(() => expect(document.activeElement).toBe(link))
  expect(cloud.calls().filter((call) => call === `PUT /invoices/${ID}`)).toHaveLength(1)
  expect(cloud.server.invoices.get(ID)!.settled).toBe(4000)

  const preview = within(dialog).getByRole("link", { name: "See what they see" })
  expect(preview.getAttribute("href")).toBe("https://pay.test/i/token-1#preview")
  const mail = within(dialog).getByRole("link", { name: "Write email" })
  expect(decodeURIComponent(mail.getAttribute("href")!)).toContain("https://pay.test/i/token-1")
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("no"))
  await user.click(within(dialog).getByRole("button", { name: "Copy link" }))
  expect(within(dialog).getByText(/Couldn't copy/)).toBeTruthy()

  await user.click(within(dialog).getByRole("button", { name: "Done" }))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Send…" })))
  expect(await screen.findByText("Put online for ap@globex.test")).toBeTruthy()

  await user.click(screen.getByRole("button", { name: "Close link…" }))
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Close link" }))
  expect(await screen.findByText("The link is closed.")).toBeTruthy()
  expect(await screen.findByText("Link closed")).toBeTruthy()
})

const emails = (cloud: ReturnType<typeof fakeCloud>) =>
  cloud.server.requests.filter((request) => request.call === `POST /invoices/${ID}/email`)

async function openSend() {
  const view = await open(`invoices/${ID}`)
  await view.user.click(await screen.findByRole("button", { name: "Send…" }))
  const dialog = await screen.findByRole("dialog", { name: /^Send invoice/ })
  await within(dialog).findByRole("textbox", { name: "Client's email" })
  return { ...view, dialog, inside: within(dialog) }
}

test("Send emails the client by default, says from whom, and history says so", async () => {
  const cloud = server()
  const { user, dialog, inside } = await openSend()
  const check = inside.getByRole("checkbox", { name: "Email it to the client" })
  expect(check.getAttribute("aria-checked")).toBe("true")
  expect(dialog.textContent).toMatch(/From “.+ via Open Invoice”, with a PDF\. Replies go to /)
  const send = inside.getByRole("button", { name: "Send" })
  expect(send.getAttribute("data-agent-confirm")).toContain("emails its link and a PDF to ap@globex.test")
  await user.click(send)
  expect(await inside.findByText("Emailed to ap@globex.test.")).toBeTruthy()
  expect(emails(cloud)).toHaveLength(1)
  expect(inside.queryByRole("button", { name: /again/i })).toBeNull()
  // What's settled is told before the email is asked for.
  const calls = cloud.calls()
  expect(calls.indexOf(`PUT /invoices/${ID}/settled`)).toBeLessThan(calls.indexOf(`POST /invoices/${ID}/email`))
  await user.click(inside.getByRole("button", { name: "Done" }))
  expect(await screen.findByText("Emailed to ap@globex.test")).toBeTruthy()
})

test("with the box off, nothing is emailed", async () => {
  const cloud = server()
  const { user, inside } = await openSend()
  await user.click(inside.getByRole("checkbox", { name: "Email it to the client" }))
  const send = inside.getByRole("button", { name: "Send" })
  expect(send.getAttribute("data-agent-confirm")).not.toMatch(/email/i)
  await user.click(send)
  await inside.findByRole("textbox", { name: "Client's link" })
  await waitFor(() => expect(inside.getByRole("button", { name: "Done" })).toHaveProperty("disabled", false))
  expect(emails(cloud)).toEqual([])
})

test("a lost reply is asked about with the same ID, and the dialog stays while it runs", async () => {
  const cloud = server()
  cloud.server.fail = (call) => (call.endsWith("/email") ? "offline" : null)
  const { user, inside } = await openSend()
  await user.click(inside.getByRole("button", { name: "Send" }))
  expect(await inside.findByText(/may have gone out/)).toBeTruthy()
  cloud.server.fail = null
  cloud.server.emailAnswer = { status: "sent", pdf: false, error: null }
  await user.click(inside.getByRole("button", { name: "Check again" }))
  expect(await inside.findByText(/went without one/)).toBeTruthy()
  const [first, second] = emails(cloud)
  expect(second.body!.email_id).toBe(first.body!.email_id)
  await user.click(inside.getByRole("button", { name: "Done" }))
  expect(await screen.findByText("Emailed to ap@globex.test, without a PDF")).toBeTruthy()
})

test.each([
  [{ status: "failed", pdf: false, error: "email_refused" }, /can't get email from this server/, "Try email again"],
  [{ status: "failed", pdf: false, error: "email_unverified" }, /only email addresses verified/, "Try email again"],
  [{ status: "unknown", pdf: false, error: null }, /never heard how it went/, "Email again"],
] as const)("an email answered %o says so, and another try has a new ID", async (answer, said, button) => {
  const cloud = server()
  cloud.server.emailAnswer = answer
  const { user, inside } = await openSend()
  await user.click(inside.getByRole("button", { name: "Send" }))
  expect(await inside.findByText(said)).toBeTruthy()
  expect(inside.getByRole("textbox", { name: "Client's link" })).toBeTruthy()
  const again = inside.getByRole("button", { name: button })
  expect(again.getAttribute("data-agent-confirm")).toContain("ap@globex.test")
  await user.click(again)
  await waitFor(() => expect(emails(cloud)).toHaveLength(2))
  expect(emails(cloud)[1].body!.email_id).not.toBe(emails(cloud)[0].body!.email_id)
})

test("when what's paid can't be told, nothing is emailed until it can", async () => {
  const cloud = server()
  cloud.server.fail = (call) => (call.endsWith("/settled") ? { status: 500, error: "internal" } : null)
  const { user, inside } = await openSend()
  await user.click(inside.getByRole("button", { name: "Send" }))
  expect(await inside.findByText("Nothing was emailed.")).toBeTruthy()
  expect(emails(cloud)).toEqual([])
  cloud.server.fail = null
  await user.click(inside.getByRole("button", { name: "Try email again" }))
  expect(await inside.findByText("Emailed to ap@globex.test.")).toBeTruthy()
  expect(inside.queryByText(/wrong amount due/)).toBeNull()
})

test("a limit for the day is said as one", async () => {
  const cloud = server()
  cloud.server.fail = (call) => (call.endsWith("/email") ? { status: 429, error: "email_quota", retryAfter: 3600 } : null)
  const { user, inside } = await openSend()
  await user.click(inside.getByRole("button", { name: "Send" }))
  expect(await inside.findByText(/That's all the emails for today/)).toBeTruthy()
})

test("an agent can't email a client without being allowed", async () => {
  const cloud = server()
  const { inside } = await openSend()
  const agent = createAgent({ allow: (step) => !step.confirm })
  const refused = await act(() => agent.act({ steps: [{ ref: "Send", action: "press" }] }))
  expect(refused.ok).toBe(false)
  expect(inside.getByRole("button", { name: "Send" })).toBeTruthy()
  expect(cloud.calls().filter((call) => call.startsWith("PUT") || call.endsWith("/email"))).toEqual([])
})
