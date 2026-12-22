import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Button } from "@ui-sdk/react/button"
import { createAgent } from "@ui-sdk/react/agent"
import { MemoryRouter } from "react-router"
import { afterEach, expect, test, vi } from "vitest"
import { ListPage } from "./ListPage"
import { Money } from "./Money"

type Row = { id: string; client: string; balance: number; due: string | null }

const rows: Row[] = [
  { id: "INV-2", client: "Initech", balance: 60000, due: "2026-12-01" },
  { id: "INV-10", client: "Globex", balance: 120000, due: "2027-01-05" },
  { id: "INV-3", client: "Umbrella", balance: 0, due: null },
]

let approve = false
const agent = createAgent({ allow: (step) => !step.confirm || approve })
const open = vi.fn()
const remove = vi.fn()
const searchSpy = vi.fn((row: Row) => `${row.id} ${row.client}`)

afterEach(() => {
  approve = false
  open.mockReset()
  remove.mockReset()
})

function listPage(data: readonly Row[], pageSize?: number) {
  return (
    <ListPage
      title="Invoices"
      primaryAction={<Button>New invoice</Button>}
      rows={data}
      rowId={(row) => row.id}
      rowLabel={(row) => row.id}
      columns={[
        { id: "number", header: "Number", cell: (row) => row.id, sortValue: (row) => row.id },
        { id: "client", header: "Client", cell: (row) => row.client },
        { id: "due", header: "Due", cell: (row) => row.due, sortValue: (row) => row.due },
        {
          id: "balance",
          header: "Balance",
          numeric: true,
          cell: (row) => <Money amount={row.balance} currency="USD" />,
          sortValue: (row) => row.balance,
        },
      ]}
      rowActions={(row) => [
        { id: "open", label: "Open", run: () => open(row.id) },
        { id: "remove", label: "Delete forever", run: () => remove(row.id), confirm: "Deletes it" },
      ]}
      filters={[
        { id: "all", label: "All" },
        { id: "unpaid", label: "Unpaid", matches: (row) => row.balance > 0 },
      ]}
      searchText={searchSpy}
      pageSize={pageSize}
      empty={{ title: "No invoices yet" }}
    />
  )
}

function list(data = rows) {
  const user = userEvent.setup()
  render(listPage(data), { wrapper: MemoryRouter })
  return user
}

function pagedList(data: Row[], pageSize?: number) {
  const user = userEvent.setup()
  const view = render(listPage(data, pageSize), { wrapper: MemoryRouter })
  return { user, rerender: (next: Row[]) => view.rerender(listPage(next, pageSize)) }
}

// Every 5th invoice is paid (balance 0); the rest are unpaid.
function bigRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `INV-${i + 1}`,
    client: `Client ${i + 1}`,
    balance: i % 5 === 0 ? 0 : i + 1,
    due: null,
  }))
}

const shown = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent)

const pages = () => screen.queryByRole("navigation", { name: "Invoices pages" })

test("saved filters and search narrow the rows, with a way back", async () => {
  const user = list()
  await user.click(screen.getByRole("radio", { name: "Unpaid" }))
  expect(shown()).toEqual(["INV-2", "INV-10"])

  const search = screen.getByRole("searchbox", { name: "Search invoices" })
  await user.type(search, "glob")
  expect(shown()).toEqual(["INV-10"])

  await user.type(search, "zzz")
  expect(screen.queryByRole("table")).toBeNull()
  expect(screen.getByRole("heading", { name: "No matches" })).toBeTruthy()
  await user.click(screen.getByRole("button", { name: "Show everything" }))
  expect(shown()).toEqual(["INV-2", "INV-10", "INV-3"])
})

test("the address picks the saved filter, and an unknown one shows everything", () => {
  const at = (search: string) =>
    render(<MemoryRouter initialEntries={[`/invoices${search}`]}>{listPage(rows)}</MemoryRouter>)
  const view = at("?show=unpaid")
  expect(screen.queryByText("Umbrella")).toBeNull()
  expect(screen.getByText("Initech")).toBeTruthy()
  view.unmount()
  at("?show=nothing")
  expect(screen.getByText("Umbrella")).toBeTruthy()
})

test("headers sort both ways, numbers by value and blanks last", async () => {
  const user = list()
  const number = screen.getByRole("button", { name: "Number" })
  await user.click(number)
  expect(shown()).toEqual(["INV-2", "INV-3", "INV-10"])
  expect(number.closest("th")!.getAttribute("aria-sort")).toBe("ascending")
  await user.click(number)
  expect(shown()).toEqual(["INV-10", "INV-3", "INV-2"])
  expect(number.closest("th")!.getAttribute("aria-sort")).toBe("descending")

  const due = screen.getByRole("button", { name: "Due" })
  await user.click(due)
  expect(shown()).toEqual(["INV-2", "INV-10", "INV-3"])
  await user.click(due)
  expect(shown()).toEqual(["INV-10", "INV-2", "INV-3"])
  expect(number.closest("th")!.hasAttribute("aria-sort")).toBe(false)
})

test("each row has its own menu, run by keyboard", async () => {
  const user = list()
  const trigger = screen.getByRole("button", { name: "Actions for INV-10" })
  trigger.focus()
  await user.keyboard("{Enter}")
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Open"))
  await user.keyboard("{Enter}")
  expect(open.mock.calls).toEqual([["INV-10"]])
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

test("shows the empty state without filters when there are no rows", () => {
  list([])
  expect(screen.getByRole("heading", { name: "No invoices yet" })).toBeTruthy()
  expect(screen.queryByRole("searchbox")).toBeNull()
  expect(screen.getByRole("button", { name: "New invoice" })).toBeTruthy()
})

test("an agent can filter, search and act, and must ask before deleting", async () => {
  list()
  const entries = agent
    .snapshot()
    .filter((entry) => !entry.offPage && !["more", "closed"].includes(entry.component))
  for (const entry of entries) {
    expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
  }
  const names = entries.map((entry) => entry.label)
  for (const name of [
    "New invoice",
    "Filter invoices",
    "Search invoices",
    "Number",
    "Actions for INV-2",
  ]) {
    expect(names).toContain(name)
  }

  const step = (steps: Parameters<typeof agent.act>[0]["steps"]) => agent.act({ steps })
  const searched = await step([
    { ref: "Filter invoices", action: "setValue", args: ["Unpaid"] },
    { ref: "Search invoices", action: "setValue", args: ["init"] },
  ])
  expect(searched.ok, searched.error?.message).toBe(true)
  expect(shown()).toEqual(["INV-2"])

  const del = [{ ref: "Actions for INV-2", action: "press", args: ["Delete forever"] }]
  expect((await step(del)).ok).toBe(false)
  expect(remove).not.toHaveBeenCalled()
  approve = true
  const allowed = await step(del)
  expect(allowed.ok, allowed.error?.message).toBe(true)
  expect(remove.mock.calls).toEqual([["INV-2"]])
})

test("5,000 rows put only 50 body rows in the document", () => {
  list(bigRows(5000))
  expect(document.querySelectorAll("tbody tr")).toHaveLength(50)
  expect(shown()[0]).toBe("INV-1")
  expect(screen.getByText("1–50 of 5,000")).toBeTruthy()
})

test("pages move by button and by keyboard, with a count and page links", async () => {
  const { user } = pagedList(bigRows(120))
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(shown()[0]).toBe("INV-51")
  expect(screen.getByText("51–100 of 120")).toBeTruthy()

  await user.click(within(pages()!).getByRole("button", { name: "3" }))
  expect(shown()).toHaveLength(20)
  expect(shown()[0]).toBe("INV-101")
  expect(screen.getByText("101–120 of 120")).toBeTruthy()

  within(pages()!).getByRole("button", { name: "1" }).focus()
  await user.keyboard("{Enter}")
  expect(shown()[0]).toBe("INV-1")

  screen.getByRole("button", { name: "Next" }).focus()
  await user.keyboard("{Enter}")
  expect(shown()[0]).toBe("INV-51")
})

test("the count is a polite live region that updates in place", async () => {
  const { user } = pagedList(bigRows(120))
  const count = screen.getByText("1–50 of 120")
  expect(count.getAttribute("aria-live")).toBe("polite")
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(screen.getByText("51–100 of 120")).toBe(count)
})

test("search goes back to page 1", async () => {
  const { user } = pagedList(bigRows(5000))
  await user.click(screen.getByRole("button", { name: "Next" }))
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(shown()[0]).toBe("INV-101")

  await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "inv-1")
  expect(shown()[0]).toBe("INV-1")
  expect(screen.getByText("1–50 of 1,111")).toBeTruthy()
})

test("filter goes back to page 1", async () => {
  const { user } = pagedList(bigRows(5000))
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(shown()[0]).toBe("INV-51")

  await user.click(screen.getByRole("radio", { name: "Unpaid" }))
  expect(shown()[0]).toBe("INV-2")
  expect(screen.getByText("1–50 of 4,000")).toBeTruthy()
})

test("sort goes back to page 1", async () => {
  const { user } = pagedList(bigRows(5000))
  await user.click(screen.getByRole("button", { name: "Next" }))
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(shown()[0]).toBe("INV-101")

  await user.click(screen.getByRole("button", { name: "Number" }))
  expect(shown()[0]).toBe("INV-1")
  expect(screen.getByText("1–50 of 5,000")).toBeTruthy()
})

test("sort applies to every row, not only the current page", async () => {
  const { user } = pagedList(bigRows(5000))
  const balance = screen.getByRole("button", { name: "Balance" })
  await user.click(balance)
  await user.click(balance)
  expect(shown()[0]).toBe("INV-5000")
  expect(screen.getByText("1–50 of 5,000")).toBeTruthy()
})

test("changing the page does not filter or sort again", async () => {
  const { user } = pagedList(bigRows(120))
  searchSpy.mockClear()
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(searchSpy).not.toHaveBeenCalled()
})

test("when rows shrink past the current page, shows the last page that exists", async () => {
  const { user, rerender } = pagedList(bigRows(5000))
  await user.click(screen.getByRole("button", { name: "Next" }))
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(shown()[0]).toBe("INV-101")

  rerender(bigRows(120))
  expect(shown()[0]).toBe("INV-101")
  expect(screen.getByText("101–120 of 120")).toBeTruthy()

  rerender(bigRows(60))
  expect(shown()[0]).toBe("INV-51")
  expect(screen.getByText("51–60 of 60")).toBeTruthy()

  rerender(bigRows(30))
  expect(pages()).toBeNull()
  expect(screen.queryByText(/ of 30$/)).toBeNull()
  expect(shown()).toHaveLength(30)
})

test("a short list shows no count and no pagination", () => {
  list()
  expect(pages()).toBeNull()
  expect(screen.queryByText(/ of 3$/)).toBeNull()
})

test("exactly one full page shows no count and no pagination", () => {
  pagedList(bigRows(50))
  expect(shown()).toHaveLength(50)
  expect(pages()).toBeNull()
  expect(screen.queryByText(/ of 50$/)).toBeNull()
})

test("on phones, values past the first get their column's label, and empty ones are marked", () => {
  render(listPage(rows), { wrapper: MemoryRouter })
  const cells = within(screen.getAllByRole("row")[3]).getAllByRole("cell")
  expect(cells.map((cell) => cell.getAttribute("data-label"))).toEqual([
    null,
    "Client",
    "Due",
    null,
    null,
  ])
  expect(cells.map((cell) => cell.hasAttribute("data-empty"))).toEqual([
    false,
    false,
    true,
    false,
    false,
  ])
})

test("actions on the shown rows get them filtered, searched, sorted and unpaged", async () => {
  const seen = vi.fn()
  const user = userEvent.setup()
  render(
    <ListPage
      title="Invoices"
      rows={rows}
      rowId={(row) => row.id}
      rowLabel={(row) => row.id}
      columns={[
        { id: "number", header: "Number", cell: (row) => row.id, sortValue: (row) => row.id },
      ]}
      filters={[
        { id: "all", label: "All" },
        { id: "unpaid", label: "Unpaid", matches: (row) => row.balance > 0 },
      ]}
      searchText={(row) => row.client}
      pageSize={1}
      empty={{ title: "No invoices yet" }}
      shownActions={(shown) => (
        <Button onClick={() => seen(shown.map((row) => row.id))}>Export</Button>
      )}
    />,
    { wrapper: MemoryRouter },
  )
  await user.click(screen.getByRole("radio", { name: "Unpaid" }))
  await user.click(screen.getByRole("button", { name: "Number" }))
  await user.click(screen.getByRole("button", { name: "Export" }))
  expect(seen).toHaveBeenLastCalledWith(["INV-2", "INV-10"])
  await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "glob")
  await user.click(screen.getByRole("button", { name: "Export" }))
  expect(seen).toHaveBeenLastCalledWith(["INV-10"])
})
