import { act, screen, waitFor } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { ValidationError } from "../../db/repos/common"
import { archiveParty, listParties, saveParty } from "../../db/repos/parties"
import { listItems, saveItem } from "../../db/repos/items"
import { renderAt, renderWithStore } from "../test-utils"
import { emptyAddress, type AddressValue } from "./address"
import { AddressFields } from "./AddressFields"
import { decimalProblem, normalizeDecimal } from "./decimal"
import { DecimalInput } from "./DecimalInput"
import { ItemPicker } from "./ItemPicker"
import { PartyPicker } from "./PartyPicker"
import { problemAt, showProblems } from "./problems"

afterEach(() => {
  toast.dismiss()
})

test("decimal text is cleaned up without becoming a number", () => {
  expect(
    ["1.50", "1,234.5", "$12", " $1,000,000.000000000000000001 ", "1,5", "1a"].map(
      normalizeDecimal,
    ),
  ).toEqual(["1.50", "1234.5", "12", "1000000.000000000000000001", "1,5", "1a"])
  expect(["", "1.50", "$12"].map(decimalProblem)).toEqual([undefined, undefined, undefined])
  expect(decimalProblem("-1")).toBe("Can't be negative.")
  expect(decimalProblem("abc")).toContain("Enter a number")
  expect(decimalProblem("1,5")).toContain("Enter a number")
})

test("a decimal field keeps what was typed and says what's wrong on blur", async () => {
  const changed = vi.fn()
  function Example() {
    const [value, setValue] = useState("")
    return (
      <DecimalInput
        label="Price"
        value={value}
        onValueChange={(next) => {
          changed(next)
          setValue(next)
        }}
      />
    )
  }
  const { user } = renderAt(<Example />)
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price" })

  await user.type(input, "1.50")
  expect(input.value).toBe("1.50")
  expect(changed).toHaveBeenLastCalledWith("1.50")

  await user.clear(input)
  await user.type(input, "$1,234.5")
  await user.tab()
  expect(input.value).toBe("$1,234.5")
  expect(changed).toHaveBeenLastCalledWith("1234.5")
  expect(input.getAttribute("aria-invalid")).toBeNull()

  await user.clear(input)
  await user.type(input, "-3")
  expect(screen.queryByText("Can't be negative.")).toBeNull()
  await user.tab()
  expect(screen.getByText("Can't be negative.")).toBeTruthy()
  expect(input.getAttribute("aria-invalid")).toBe("true")
  expect(input.getAttribute("aria-describedby")).toContain(
    screen.getByText("Can't be negative.").id,
  )
})

test("problems are named, numbered and tied to their fields", () => {
  const error = new ValidationError([{ field: "contacts[1].name", message: "is required" }])
  const errors = showProblems(error, { "contacts[].name": "Contact {n} name" })
  expect(errors).toEqual([{ message: "Contact 2 name is required", fieldId: "f-contacts-1-name" }])
  expect(problemAt(errors, "contacts[1].name")).toBe("Contact 2 name is required")
})

test("US states are a list, and other countries take any text", async () => {
  function Example() {
    const [value, setValue] = useState<AddressValue>(emptyAddress)
    return <AddressFields value={value} onChange={setValue} prefix="Billing" />
  }
  const { user } = renderAt(<Example />)
  await user.click(screen.getByRole("combobox", { name: "Billing state" }))
  await user.click(await screen.findByRole("option", { name: "Texas" }))
  expect(screen.getByRole("combobox", { name: "Billing state" }).textContent).toContain("Texas")

  const country = screen.getByRole("combobox", { name: "Billing country" })
  await user.clear(country)
  await user.type(country, "Canada{Enter}")
  const province = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Billing state or province",
  })
  expect(province.value).toBe("")
  expect(screen.getByRole("textbox", { name: "Billing postal code" })).toBeTruthy()
})

function Party({ onPick }: { onPick: (id: string | null) => void }) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <PartyPicker
      value={value}
      onValueChange={(id) => {
        setValue(id)
        onPick(id)
      }}
    />
  )
}

test("the client picker works by keyboard, hides archived clients and adds a new one", async () => {
  const onPick = vi.fn()
  const { store, client, user } = await renderWithStore(<Party onPick={onPick} />)
  await act(() =>
    store.write((db) => {
      archiveParty(db, saveParty(db, { name: "Gone Ltd", is_client: true }))
    }),
  )
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Client" })

  await user.type(input, "glo{Enter}")
  expect(onPick).toHaveBeenLastCalledWith(client)
  expect(input.value).toBe("Globex")
  expect(document.activeElement).toBe(input)

  await user.clear(input)
  await user.type(input, "Gone")
  expect(screen.queryByRole("option", { name: "Gone Ltd" })).toBeNull()

  await user.clear(input)
  await user.type(input, "Initech{Enter}")
  await waitFor(() => expect(input.value).toBe("Initech"))
  const added = await store.write((db) => listParties(db, { role: "client" }))
  expect(added.map((party) => party.name)).toEqual(["Globex", "Initech"])
  expect(document.activeElement).toBe(input)
})

test("an archived item stays listed while it's the chosen one", async () => {
  function Example() {
    const [value, setValue] = useState<string | null>(null)
    return <ItemPicker value={value} onValueChange={setValue} />
  }
  const { store, user } = await renderWithStore(<Example />)
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Item" })
  await user.type(input, "Cons{Enter}")
  expect(input.value).toBe("Consulting")
  await act(() =>
    store.write((db) => db.run("UPDATE items SET archived_at = 'x', revision = revision + 1")),
  )
  expect(input.value).toBe("Consulting")
})

test("a picker finds one item among a thousand by typing", async () => {
  function Example() {
    const [value, setValue] = useState<string | null>(null)
    return <ItemPicker value={value} onValueChange={setValue} />
  }
  const { store, user } = await renderWithStore(<Example />)
  await act(() =>
    store.write((db) => {
      for (let i = 1; i <= 1000; i++) saveItem(db, { type: "service", name: `Part ${i}` })
    }),
  )
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Item" })
  await user.click(screen.getByRole("button", { name: "Show item choices" }))
  expect(screen.getAllByRole("option")).toHaveLength(50)
  await user.type(input, "Part 987{Enter}")
  expect(input.value).toBe("Part 987")
  expect((await store.write((db) => listItems(db))).length).toBe(1001)
})
