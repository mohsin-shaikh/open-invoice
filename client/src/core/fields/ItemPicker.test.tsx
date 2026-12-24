import { act, fireEvent, screen } from "@testing-library/react"
import { useState } from "react"
import { expect, test } from "vitest"
import { archiveItem, listItems, saveItem } from "../../db/repos/items"
import { renderWithStore } from "../test-utils"
import { ItemPicker } from "./ItemPicker"

const picked: (string | null)[] = []

function Example() {
  const [value, setValue] = useState<string | null>(null)
  return (
    <form
      onSubmit={() => {
        throw new Error("Submitted")
      }}
    >
      <ItemPicker
        value={value}
        onValueChange={(id, item) => {
          picked.push(item?.name ?? null)
          setValue(id)
        }}
      />
    </form>
  )
}

async function open() {
  picked.length = 0
  const view = await renderWithStore(<Example />)
  await act(() =>
    view.store.write((db) => {
      const product = (name: string, sku: string, barcode: string | null = null) =>
        saveItem(db, { type: "product", name, sku, barcode })
      // Each would be highlighted ahead of the item the code names.
      product("AB-1 spare", "ZZ-9")
      product("Widget long", "AB-10")
      product("Widget", "AB-1", "0012345678905")
      product("0012345678905 sticker", "ST-1")
      archiveItem(db, product("Old", "OLD-1", "999"), "local")
    }),
  )
  return { ...view, input: screen.getByRole<HTMLInputElement>("combobox", { name: "Item" }) }
}

test("a barcode or SKU and Enter picks that item, not a partial match", async () => {
  const { user, input, store } = await open()
  await user.type(input, "0012345678905{Enter}")
  expect(input.value).toBe("Widget")
  expect(document.activeElement).toBe(input)
  expect(input.getAttribute("aria-expanded")).toBe("false")
  await user.clear(input)
  await user.type(input, "ab-1{Enter}")
  expect(input.value).toBe("Widget")
  expect(picked.filter(Boolean)).toEqual(["Widget", "Widget"])
  expect(await store.write((db) => listItems(db))).toHaveLength(5)
})

test("a scan that ends before the list has settled still picks the right item", async () => {
  const { input } = await open()
  act(() => input.focus())
  // All at once, with nothing awaited between the text and Enter.
  fireEvent.input(input, { target: { value: "AB-10" } })
  fireEvent.keyDown(input, { key: "Enter" })
  expect(input.value).toBe("Widget long")
  expect(picked).toEqual(["Widget long"])
})

test("an archived item's code isn't picked, and new items are still created", async () => {
  const { user, input, store } = await open()
  await user.type(input, "999{Enter}")
  expect(picked).not.toContain("Old")
  await user.clear(input)
  await user.type(input, "Gadget{Enter}")
  expect(input.value).toBe("Gadget")
  expect((await store.write((db) => listItems(db))).map((item) => item.name)).toContain("Gadget")
})
