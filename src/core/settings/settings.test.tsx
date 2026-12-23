import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { Outlet } from "react-router"
import { afterEach, describe, expect, test, vi } from "vitest"
import { draftOf, getDocument, issueDocument, saveDraft } from "../../db/repos/documents"
import {
  getImage,
  getOrganization,
  getSetting,
  listSequences,
  MAX_LOGO_BYTES,
} from "../../db/repos/settings"
import { listTaxGroups, listTaxRates } from "../../db/repos/taxes"
import type { Store } from "../../db/store"
import type { Database } from "sql.js"
import { ModulesContext } from "../modules"
import { renderRoutes, testModules } from "../test-utils"
import { routes } from "."
import { combinedRate } from "./rates"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const open = (path: string) =>
  renderRoutes(
    [
      {
        element: (
          <ModulesContext value={testModules}>
            <Outlet />
          </ModulesContext>
        ),
        children: routes,
      },
    ],
    path,
  )

const read = <T,>(store: Store, run: (db: Database) => T) =>
  store.query({ key: "test", areas: [], read: run })

const box = (name: string) => screen.findByRole("textbox", { name })
const value = async (name: string) => ((await box(name)) as HTMLInputElement).value

type User = Awaited<ReturnType<typeof open>>["user"]

async function retype(user: User, name: string, text: string) {
  const input = await box(name)
  await user.clear(input)
  if (text) await user.type(input, text)
}

const save = (user: User) => user.click(screen.getByRole("button", { name: "Save" }))

describe("business", () => {
  test("saves the details and says so", async () => {
    const { user, store } = await open("settings")
    await retype(user, "Business name", "  Initech ")
    await retype(user, "EIN", "12-3456789")
    await retype(user, "City", "Austin")
    await save(user)
    await screen.findAllByText("Business details saved")
    expect(await read(store, getOrganization)).toMatchObject({
      name: "Initech",
      tax_id: "12-3456789",
      city: "Austin",
      country_code: "US",
      default_currency: "USD",
    })
    expect(screen.getByText("A new currency applies to new records only.")).toBeTruthy()
  })

  test("names the tax ID and the tax country from the country pack", async () => {
    await open("settings/business")
    expect(await box("EIN")).toBeTruthy()
    const country = screen.getByText("Tax country: United States")
    expect(country.querySelector("input, button")).toBeNull()
  })

  test.each(["", "   "])("refuses a name of %j beside its field", async (name) => {
    const { user, store } = await open("settings/business")
    await retype(user, "Business name", name)
    await save(user)
    expect(await screen.findByRole("link", { name: "Business name is required" })).toBeTruthy()
    expect((await box("Business name")).getAttribute("aria-invalid")).toBe("true")
    expect((await read(store, getOrganization)).name).toBe("Acme")
  })

  test("asks before leaving with unsaved changes", async () => {
    const { user, router } = await open("settings")
    await retype(user, "Business name", "Changed")
    await user.click(screen.getByRole("link", { name: "Taxes" }))
    expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Stay" }))
    expect(router.state.location.pathname).toBe("/next/settings")
  })

  test("doesn't ask once saved", async () => {
    const { user, router } = await open("settings")
    await retype(user, "Business name", "Changed")
    await save(user)
    await screen.findAllByText("Business details saved")
    await user.click(screen.getByRole("link", { name: "Numbering" }))
    expect(router.state.location.pathname).toBe("/next/settings/numbering")
  })
})

const png = (size: number, type = "image/png") => new File([new Uint8Array(size)], "logo", { type })

const choose = (file: File) =>
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })

/** A canvas whose PNG shrinks with its area. */
function mockCanvas(width: number, height: number) {
  const close = vi.fn()
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close })))
  const sizes: [number, number][] = []
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as RenderingContext as never)
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
    type,
  ) {
    sizes.push([this.width, this.height])
    const bytes = Math.floor((this.width * this.height) / 2)
    return `data:${type};base64,${"A".repeat(Math.ceil(bytes / 3) * 4)}`
  })
  return { sizes, close }
}

const logo = async (store: Store) => {
  const { logo_image_id } = await read(store, getOrganization)
  return logo_image_id ? read(store, (db) => getImage(db, logo_image_id)) : null
}

describe("logo", () => {
  test("keeps a small picture as it is, then removes it with an undo", async () => {
    const { sizes } = mockCanvas(100, 40)
    const { user, store } = await open("settings/invoices")
    await screen.findByRole("button", { name: "Choose logo" })
    choose(png(30))
    expect(await screen.findByRole("img", { name: "Your logo" })).toBeTruthy()
    const saved = await logo(store)
    expect(saved).toMatch(/^data:image\/png;base64,/)
    expect(sizes).toEqual([])

    const remove = screen.getByRole("button", { name: "Remove logo" })
    expect(remove.getAttribute("data-agent-confirm")).toBeTruthy()
    await user.click(remove)
    await waitFor(() => expect(screen.queryByRole("img", { name: "Your logo" })).toBeNull())
    await user.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(async () => expect(await logo(store)).toBe(saved))
  })

  test("scales a large picture down until it fits, keeping its type", async () => {
    const { sizes, close } = mockCanvas(4000, 2000)
    const { store } = await open("settings/invoices")
    await screen.findByRole("button", { name: "Choose logo" })
    choose(png(MAX_LOGO_BYTES + 1, "image/webp"))
    await screen.findByRole("img", { name: "Your logo" })
    expect(sizes).toEqual([
      [1200, 600],
      [900, 450],
    ])
    const saved = (await logo(store))!
    expect(saved).toMatch(/^data:image\/webp;/)
    expect((saved.length * 3) / 4).toBeLessThanOrEqual(MAX_LOGO_BYTES)
    expect(close).toHaveBeenCalled()
  })

  test("says what is wrong with a file that isn't a picture", async () => {
    const { store } = await open("settings/invoices")
    await screen.findByRole("button", { name: "Choose logo" })
    choose(new File(["hello"], "notes.txt", { type: "text/plain" }))
    expect(await screen.findByText("Choose a PNG, JPEG or WebP picture.")).toBeTruthy()

    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("bad")))
    choose(png(10))
    expect(await screen.findByText("That file couldn't be read as a picture.")).toBeTruthy()
    expect(await logo(store)).toBeNull()
  })
})

describe("invoicing", () => {
  test("saves the look and the defaults", async () => {
    const { user, store } = await open("settings/invoices")
    await user.click(await screen.findByRole("radio", { name: "Modern" }))
    await retype(user, "Payment terms (days)", "14")
    await user.type(await box("Notes"), "Thank you")
    const code = await box("Accent color code")
    await user.clear(code)
    await user.type(code, "#ffee00{Enter}")
    expect(await screen.findByText(/too light to read/)).toBeTruthy()
    await save(user)
    await screen.findAllByText("Invoicing settings saved")
    expect(await read(store, (db) => getSetting(db, "layout"))).toBe("modern")
    expect(await read(store, (db) => getSetting(db, "terms_days"))).toBe(14)
    expect(await read(store, (db) => getSetting(db, "notes"))).toBe("Thank you")
    expect(await read(store, (db) => getSetting(db, "accent_color"))).toBe("#ffee00")
  })

  test("refuses terms that aren't a number of days", async () => {
    const { user, store } = await open("settings/invoices")
    await retype(user, "Payment terms (days)", "soon")
    await save(user)
    expect(
      await screen.findByRole("link", { name: "Payment terms must be a whole number of days" }),
    ).toBeTruthy()
    expect(await read(store, (db) => getSetting(db, "terms_days"))).toBe(30)
  })

  test("shows one sample paper that follows the form", async () => {
    const { user } = await open("settings/invoices")
    const paper = await screen.findByRole("article", { name: "Draft invoice" })
    expect(paper.dataset.layout).toBe("classic")
    await user.click(screen.getByRole("radio", { name: "Modern" }))
    expect(paper.dataset.layout).toBe("modern")
    expect(screen.getAllByRole("article")).toHaveLength(1)
  })
})

describe("numbering", () => {
  test("lists the types that are on, with a live example, and saves", async () => {
    const { user, store } = await open("settings/numbering")
    await box("Invoice prefix")
    expect(screen.queryByRole("textbox", { name: "Quote prefix" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Purchase order prefix" })).toBeNull()
    await retype(user, "Invoice prefix", "ACME-")
    await retype(user, "Invoice next number", "42")
    await retype(user, "Invoice minimum digits", "5")
    expect(screen.getByText("ACME-00042")).toBeTruthy()
    await save(user)
    await screen.findAllByText("Numbering saved")
    expect((await read(store, listSequences))[0]).toMatchObject({
      prefix: "ACME-",
      next_value: 42,
      min_digits: 5,
    })
  })

  test("shows a refused number beside its field and saves nothing", async () => {
    const { user, store, client } = await open("settings/numbering")
    await act(() =>
      store.write((db) => {
        const id = saveDraft(db, {
          type: "invoice",
          party_id: client,
          issue_date: "2026-01-05",
          lines: [{ id: "l1", name: "Work", quantity: "1", unit_price: "10" }],
        })
        issueDocument(db, id)
      }),
    )
    await retype(user, "Credit note prefix", "C-")
    await retype(user, "Invoice next number", "1")
    await save(user)
    expect(
      await screen.findByRole("link", { name: "Invoice next number INV-0001 is already used" }),
    ).toBeTruthy()
    expect((await box("Invoice next number")).getAttribute("aria-invalid")).toBe("true")
    expect((await read(store, listSequences)).map(({ prefix }) => prefix)).toContain("CN-")
    expect(await value("Credit note prefix")).toBe("C-")
  })
})

describe("taxes", () => {
  test.each([
    [["6.25", "1.5", "1.125"], "8.875"],
    [["0.1", "0.2"], "0.3"],
    [["5", "3"], "8"],
    [[".5", "9.50"], "10"],
    [[], "0"],
  ])("%j adds up to %s", (rates, sum) => expect(combinedRate(rates)).toBe(sum))

  test("lists a group with its combined rate", async () => {
    await open("settings/taxes")
    expect(await screen.findByText(/^8\.875%: State 6\.25% \+ County/)).toBeTruthy()
  })

  test("adds a rate that can be charged at once", async () => {
    const { user, store } = await open("settings/taxes")
    await user.click(await screen.findByRole("button", { name: "Add rate" }))
    const dialog = await screen.findByRole("dialog", { name: "New rate" })
    await user.type(within(dialog).getByRole("textbox", { name: "Rate name" }), "Oregon")
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(await within(dialog).findByText("Rate is required")).toBeTruthy()
    await user.type(within(dialog).getByRole("textbox", { name: "Percent" }), "2.5%")
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const rates = await read(store, (db) => listTaxRates(db))
    expect(rates.find(({ name }) => name === "Oregon")?.rate).toBe("2.5")
    const groups = await read(store, (db) => listTaxGroups(db))
    expect(groups.find(({ name }) => name === "Oregon")?.rates).toHaveLength(1)
  })

  test("makes a group from rates, showing the total as they are picked", async () => {
    const { user, store } = await open("settings/taxes")
    await user.click(await screen.findByRole("button", { name: "Add tax" }))
    const dialog = await screen.findByRole("dialog", { name: "New tax" })
    await user.type(within(dialog).getByRole("textbox", { name: "Tax name" }), "Unincorporated")
    await user.click(within(dialog).getByRole("checkbox", { name: "State (6.25%)" }))
    await user.click(within(dialog).getByRole("checkbox", { name: "City (1.125%)" }))
    expect(within(dialog).getByText("7.375%")).toBeTruthy()
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const groups = await read(store, (db) => listTaxGroups(db))
    expect(groups.find(({ name }) => name === "Unincorporated")?.rates.map((r) => r.name)).toEqual([
      "State",
      "City",
    ])
  })

  test("an edited rate reaches drafts, not issued invoices", async () => {
    const { user, store, client, tax } = await open("settings/taxes")
    const ids = await act(() =>
      store.write((db) => {
        const make = () =>
          saveDraft(db, {
            type: "invoice",
            party_id: client,
            issue_date: "2026-01-05",
            lines: [
              { id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100", tax_group_id: tax },
            ],
          })
        const issued = make()
        issueDocument(db, issued)
        return { issued, draft: make() }
      }),
    )
    const total = (id: string) => read(store, (db) => getDocument(db, id)!.tax_total)
    const before = await total(ids.issued)
    await user.click(await screen.findByRole("button", { name: "Edit rate State" }))
    const percent = screen.getByRole("textbox", { name: "Percent" })
    await user.clear(percent)
    await user.type(percent, "10")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findAllByText("Saved State")
    expect(await total(ids.issued)).toBe(before)
    expect(await total(ids.draft)).toBeGreaterThan(before)
    expect(draftOf((await read(store, (db) => getDocument(db, ids.draft)))!).lines).toHaveLength(1)
  })

  test("archives with an undo and shows archived ones on request", async () => {
    const { user, store } = await open("settings/taxes")
    const archive = await screen.findByRole("button", { name: "Archive tax Austin" })
    expect(archive.getAttribute("data-agent-confirm")).toContain("Austin")
    await user.click(archive)
    await screen.findByText("No taxes yet.")
    await user.click(await screen.findByRole("button", { name: "Undo" }))
    await screen.findByRole("button", { name: "Archive tax Austin" })

    await user.click(screen.getByRole("button", { name: "Archive tax Austin" }))
    await user.click(await screen.findByRole("switch", { name: "Show archived taxes" }))
    await user.click(await screen.findByRole("button", { name: "Restore tax Austin" }))
    await waitFor(async () =>
      expect((await read(store, (db) => listTaxGroups(db)))[0]?.name).toBe("Austin"),
    )
  })
})

test("the modules section saves a switch", async () => {
  const { user, store } = await open("settings/modules")
  await user.click(await screen.findByRole("switch", { name: "Quotes" }))
  await waitFor(async () =>
    expect(await read(store, (db) => getSetting(db, "modules"))).toEqual(["quotes"]),
  )
})
