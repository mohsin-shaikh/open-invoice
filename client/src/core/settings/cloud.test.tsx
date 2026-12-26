import { act, screen, waitFor, within } from "@testing-library/react"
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
  const code = await screen.findByRole("textbox", { name: "Code from the email" })
  expect(document.activeElement).toBe(code)
  expect(code.getAttribute("autocomplete")).toBe("one-time-code")
  expect(code.getAttribute("inputmode")).toBe("numeric")
  await user.type(code, "123456{Enter}")
  expect(await screen.findByText("These books are with this account.")).toBeTruthy()
  expect(await store.write(getCloudSetting)).toMatchObject({ business_id: "business-a" })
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

  await user.dblClick(send)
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
