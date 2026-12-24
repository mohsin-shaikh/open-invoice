// What the message says when an online plan stops: filling a form isn't a change, saving is.

import { screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { saveItem } from "../../db/repos/items"
import { listParties } from "../../db/repos/parties"
import { setModule } from "../../db/repos/settings"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, bridge, call, leave, online } from "../../test/online"
import { runCommand } from "../runner"

afterEach(leave)

async function stocked() {
  await seedBooks()
  await changeBooks((db) => {
    setModule(db, "stock", true)
    saveItem(db, { name: "Widget", type: "product", tracks_stock: true })
  })
}

const clients = () => readBooks((db) => listParties(db, { role: "client" }))

describe("a plan that stops", () => {
  test("says a filled form couldn't be saved, not that part of it was done", async () => {
    await seedBooks()
    await changeBooks((db) => setModule(db, "expenses", true))
    await renderBooks("/invoices")
    // The expense form refuses a third decimal.
    const result = await ask("lunch", call("add_expense", { amount: 1.005, category: "Meals" }))
    expect(result.status, result.message).toBe("failed")
    expect(result.message).toMatch(/^I filled in the form but couldn't save it: /)
    expect(result.message).not.toContain("part of it")
  })

  test("after a save, says part of it was done", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const result = await ask(
      "add Hooli, then open Nobody",
      call("add_contact", { role: "client", name: "Hooli" }),
      call("open_record", { kind: "client", name: "Nobody" }),
    )
    expect(result.message).toMatch(/^I did part of it, then stopped\. I couldn't find a client/)
    expect((await clients()).map(({ name }) => name)).toContain("Hooli")
  })

  test("a plan that only looked says just what's wrong", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const result = await ask("open Nobody", call("open_record", { kind: "client", name: "Nobody" }))
    expect(result.message).toBe("I couldn't find a client for “Nobody”.")
  })

  test("a refused question leaves the filled form, and says it isn't saved", async () => {
    await seedBooks()
    await changeBooks((db) => setModule(db, "stock", true))
    await renderBooks("/invoices")
    const pending = ask("add screws", call("add_item", { name: "Screw", on_hand: 2 }))
    await answer("Don't allow")
    expect((await pending).message).toBe("You didn't allow it, so nothing was changed. The filled form is still open.")
  })

  test("a refused dialog is closed, and no form is said to be waiting", async () => {
    await stocked()
    await renderBooks("/invoices")
    const pending = ask("add 3", call("adjust_stock", { item: "Widget", action: "add", quantity: 3, note: "found" }))
    await answer("Don't allow")
    expect((await pending).message).toBe("You didn't allow it, so nothing was changed.")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  test("a refused void from the list says nothing was changed", async () => {
    await seedBooks({ clients: [{ name: "Initech" }], issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const pending = ask("void INV-0001", call("delete_invoice", { number: "INV-0001" }))
    await answer("Don't allow")
    expect((await pending).message).toBe("You didn't allow it, so nothing was changed.")
  })

  test("a refusal after something was saved says what wasn't allowed", async () => {
    await seedBooks()
    await changeBooks((db) => setModule(db, "stock", true))
    await renderBooks("/invoices")
    const pending = ask(
      "add Hooli and Screw",
      call("add_contact", { role: "client", name: "Hooli" }),
      call("add_item", { name: "Screw", on_hand: 2 }),
    )
    await answer("Don't allow")
    expect((await pending).message).toBe("I did part of it. You didn't allow the last step: Sets the stock of Screw to 2.")
  })

  test("Stop closes the dialog the plan opened", async () => {
    await stocked()
    await renderBooks("/invoices")
    const stop = new AbortController()
    const pending = runCommand("count", {
      bridge: await bridge(),
      planner: online([call("adjust_stock", { item: "Widget", action: "count", quantity: 3 })]),
      signal: stop.signal,
    }).catch((error: Error) => error)
    await screen.findByRole("alertdialog", undefined, { timeout: 5000 })
    stop.abort()
    await pending
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  test("a dialog that was open before the plan stays open", async () => {
    await seedBooks({ clients: [{ name: "Initech" }] })
    const { user } = await renderBooks("/invoices/new")
    await user.click(await screen.findByRole("button", { name: "Issue…" }))
    await screen.findByRole("alertdialog")
    const result = await ask("set tax to 7%", call("set_tax", { percent: 7 }))
    expect(result.status, result.message).toBe("failed")
    expect(screen.queryByRole("alertdialog")).not.toBeNull()
  })
})
