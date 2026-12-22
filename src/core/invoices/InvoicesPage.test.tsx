import { act, screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import { issueDocument, listDocuments, saveDraft } from "../../db/repos/documents"
import { saveParty } from "../../db/repos/parties"
import { renderRoutes } from "../test-utils"
import { routes } from "."
import { csvCell } from "./csv"

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const cells = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .slice(0, -1)
        .map((cell) => cell.textContent),
    )

async function seeded() {
  const view = await renderRoutes(routes, "invoices")
  const { store, client, item } = view
  await screen.findByRole("heading", { name: "No invoices yet" })
  const draft = (id: string, party_id: string, due_date: string) => ({
    id,
    type: "invoice" as const,
    party_id,
    issue_date: "2020-01-01",
    due_date,
    lines: [{ id: `${id}-1`, item_id: item, quantity: "2", unit_price: "120" }],
  })
  await act(() =>
    store.write((db) => {
      const other = saveParty(db, { name: '=HYPERLINK("x"), Inc', is_client: true })
      saveDraft(db, draft("late", client, "2020-02-01"))
      issueDocument(db, "late")
      saveDraft(db, draft("later", other, "2999-01-01"))
    }),
  )
  await screen.findByRole("table", { name: "Invoices" })
  return view
}

test("invoices show client, dates, state, total and balance, and filter", async () => {
  const { user } = await seeded()
  expect(cells()).toEqual(
    expect.arrayContaining([
      ["INV-0001", "Globex", "Jan 1, 2020", "Feb 1, 2020", "Overdue", "$240.00", "Balance: $240.00"],
      [
        "Draft",
        '=HYPERLINK("x"), Inc',
        "Jan 1, 2020",
        "Jan 1, 2999",
        "Draft",
        "$240.00",
        "Balance: $240.00",
      ],
    ]),
  )
  await user.click(screen.getByRole("radio", { name: "Overdue" }))
  expect(cells()).toHaveLength(1)
  expect(screen.getByRole("link", { name: "New invoice" })).toBeTruthy()
})

test("CSV cells are quoted, and ones that would be formulas are escaped", () => {
  expect(["=1+1", "+x", "-x", "@x", "\tx", "\rx"].map(csvCell)).toEqual([
    "'=1+1",
    "'+x",
    "'-x",
    "'@x",
    "'\tx",
    "\"'\rx\"",
  ])
  expect(["-12.50", "+3", "0.00", "a-b"].map(csvCell)).toEqual(["-12.50", "+3", "0.00", "a-b"])
  expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"')
})

test("the export holds the rows shown, with plain amounts", async () => {
  const { user } = await seeded()
  let blob: Blob | undefined
  URL.createObjectURL = vi.fn((value: Blob | MediaSource) => {
    blob = value as Blob
    return "blob:csv"
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})

  await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "hyperlink")
  await user.click(screen.getByRole("button", { name: "Export CSV" }))
  await waitFor(() => expect(blob).toBeTruthy())
  const bytes = new Uint8Array(await blob!.arrayBuffer())
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  const [header, row, ...rest] = new TextDecoder().decode(bytes).split("\r\n")
  expect(rest).toEqual([])
  expect(header).toContain("Number,Status,Client,Client email")
  expect(row).toContain('"\'=HYPERLINK(""x""), Inc"')
  expect(row).toContain(",Consulting,240.00,0.00,0.00,,0.00,240.00,0.00,0.00,240.00,")
})

test("row actions follow the state, and deleting a draft can be undone", async () => {
  const { user, store } = await seeded()
  const items = async (label: string) => {
    await user.click(screen.getByRole("button", { name: `Actions for ${label}` }))
    return (await screen.findAllByRole("menuitem")).map((item) => item.textContent)
  }
  expect(await items("INV-0001")).toEqual([
    "Open",
    "Record payment",
    "Mark paid",
    "Remind…",
    "Print / Save PDF",
    "Copy",
    "Void…",
  ])
  await user.keyboard("{Escape}")
  expect(await items('draft for =HYPERLINK("x"), Inc')).toEqual([
    "Open",
    "Edit",
    "Issue…",
    "Print / Save PDF",
    "Copy",
    "Delete",
  ])
  const remove = screen.getByRole("menuitem", { name: "Delete" })
  expect(remove.getAttribute("data-agent-confirm")).toBe("Deletes this draft")
  await user.click(remove)
  const all = () => store.write((db) => listDocuments(db))
  await waitFor(async () => expect(await all()).toHaveLength(1))
  await user.click(await screen.findByRole("button", { name: "Undo" }))
  await waitFor(async () => expect(await all()).toHaveLength(2))
})

test("an agent can't void without being allowed", async () => {
  const { store, user } = await seeded()
  await user.click(screen.getByRole("button", { name: "Actions for INV-0001" }))
  await user.click(await screen.findByRole("menuitem", { name: "Void…" }))
  const agent = createAgent({ allow: (step) => !step.confirm })
  const dialog = await screen.findByRole("alertdialog", { name: "Void INV-0001?" })
  const confirm = within(dialog).getByRole("button", { name: "Void invoice" })
  expect(confirm.getAttribute("data-agent-confirm")).toBe("Voids INV-0001 for good")
  const refused = await act(() =>
    agent.act({ steps: [{ ref: "Void invoice", action: "press" }] }),
  )
  expect(refused.ok).toBe(false)
  const [status] = await store.write((db) =>
    listDocuments(db)
      .filter((row) => row.number === "INV-0001")
      .map((row) => row.status),
  )
  expect(status).toBe("issued")
})
