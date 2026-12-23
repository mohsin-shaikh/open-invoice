import { COUNTRY_PACKS, countryPack, type CountryPack } from "@open-invoice/shared"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createAgent } from "@ui-sdk/react/agent"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { afterEach, expect, test, vi, onTestFinished } from "vitest"
import { ValidationError } from "../../db/repos/common"
import { archiveParty, listParties, saveParty } from "../../db/repos/parties"
import { listItems, saveItem } from "../../db/repos/items"
import { renderAt, renderWithStore } from "../test-utils"
import { blankAddress, type AddressValue } from "./address"
import { AddressFields } from "./AddressFields"
import { decimalProblem, normalizeDecimal } from "./decimal"
import { DecimalInput } from "./DecimalInput"
import { ItemPicker } from "./ItemPicker"
import { PartyPicker } from "./PartyPicker"
import { problemAt, showProblems } from "./problems"
import { SearchPicker, type PickerOption } from "./SearchPicker"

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
    const [value, setValue] = useState<AddressValue>(blankAddress("US"))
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

test("another country's pack gives its states and labels, and a change of pack clears the state", async () => {
  const packs = COUNTRY_PACKS as CountryPack[]
  packs.push({
    ...countryPack("US"),
    code: "CA",
    states: [{ value: "ON", label: "Ontario" }],
    state_label: "Province",
    postal_label: "Postcode",
  })
  onTestFinished(() => {
    packs.length = 1
  })
  function Example() {
    const [value, setValue] = useState<AddressValue>({ ...blankAddress("CA"), state: "Old" })
    return <AddressFields value={value} onChange={setValue} />
  }
  const { user } = renderAt(<Example />)
  const province = () => screen.getByRole("combobox", { name: "Province" })
  expect(province().textContent).toContain("Old")
  expect(screen.getByRole("textbox", { name: "Postcode" })).toBeTruthy()
  await user.click(province())
  expect(await screen.findByRole("option", { name: "No province" })).toBeTruthy()
  await user.click(screen.getByRole("option", { name: "Ontario" }))

  const country = screen.getByRole("combobox", { name: "Country" })
  await user.clear(country)
  await user.type(country, "United States{Enter}")
  expect(screen.getByRole("combobox", { name: "State" }).textContent).toContain("No state")
  expect(screen.getByRole("textbox", { name: "ZIP code" })).toBeTruthy()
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

test("a picker opened again after a choice offers every option", async () => {
  const user = userEvent.setup()
  const options = [
    { value: "1", label: "Website" },
    { value: "2", label: "App" },
  ]
  function Picker() {
    const [value, setValue] = useState<string | null>("1")
    return <SearchPicker label="Project" value={value} onValueChange={setValue} options={options} />
  }
  render(<Picker />)
  for (const name of ["App", "Website", "App"]) {
    await user.click(screen.getByRole("combobox", { name: "Project" }))
    await user.click(await screen.findByRole("option", { name }))
  }
})

test("a new name typed in a picker is offered as Create, not as a saved one", async () => {
  const onCreate = vi.fn(async () => {})
  const user = userEvent.setup()
  render(<SearchPicker label="Supplier" value={null} onValueChange={() => {}} options={[]} onCreate={onCreate} />)
  await user.type(screen.getByRole("combobox", { name: "Supplier" }), "Staples")
  await screen.findByRole("option", { name: /Create/ })
  expect(screen.queryByRole("option", { name: "Staples" })).toBeNull()
  expect(onCreate).not.toHaveBeenCalled()
})

test("an agent can create by searching for a name and choosing it", async () => {
  const onCreate = vi.fn()
  function Picker() {
    const [value, setValue] = useState<string | null>(null)
    const [options, setOptions] = useState<PickerOption[]>([])
    const create = async (name: string) => {
      onCreate(name)
      setOptions([{ value: "new", label: name }])
      setValue("new")
    }
    return <SearchPicker label="Supplier" value={value} onValueChange={setValue} options={options} onCreate={create} />
  }
  render(<Picker />)
  const result = await createAgent().act({
    steps: [
      { ref: "Supplier", action: "setOpen", args: [true] },
      { ref: "Supplier", action: "setQuery", args: ["Staples"] },
      { ref: "Supplier", action: "setValue", args: ["Staples"] },
    ],
  })
  expect(onCreate, JSON.stringify(result)).toHaveBeenCalledExactlyOnceWith("Staples")
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Supplier" }).value).toBe("Staples"),
  )
})

test("an agent can search for a saved name and choose it, without making another", async () => {
  const onCreate = vi.fn()
  const onValueChange = vi.fn()
  const options = [
    { value: "id-1", label: "Globex" },
    { value: "id-2", label: "Initech" },
  ]
  function Picker() {
    const [value, setValue] = useState<string | null>(null)
    const change = (next: string | null) => {
      onValueChange(next)
      setValue(next)
    }
    return <SearchPicker label="Client" value={value} onValueChange={change} options={options} onCreate={onCreate} />
  }
  render(<Picker />)
  await createAgent().act({
    steps: [
      { ref: "Client", action: "setOpen", args: [true] },
      { ref: "Client", action: "setQuery", args: ["Initech"] },
      { ref: "Client", action: "setValue", args: ["Initech"] },
    ],
  })
  expect(onValueChange).toHaveBeenCalledWith("id-2")
  expect(onCreate).not.toHaveBeenCalled()
})
