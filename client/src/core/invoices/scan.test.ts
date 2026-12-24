import { expect, test } from "vitest"
import type { ItemWithPrices } from "../../db/repos/items"
import { addScanned } from "./scan"

const item = { id: "mug", name: "Mug", is_taxable: true } as ItemWithPrices
const scan = (lines: Parameters<typeof addScanned>[0]) =>
  addScanned(lines, item, () => "10", "tax", new Set())

test("a line that bills work isn't added to", () => {
  const billed = { time: ["t"], expenses: [] }
  const added = scan([{ id: "a", item_id: "mug", name: "Mug", quantity: "1", billed }])
  expect(added.lines.map((line) => line.quantity)).toEqual(["1", "1"])
})

test("a line with no quantity yet starts at one, and decimals stay exact", () => {
  expect(scan([{ id: "a", item_id: "mug", quantity: "" }]).quantity).toBe("1")
  expect(scan([{ id: "a", item_id: "mug", quantity: "0.000001" }]).quantity).toBe("1.000001")
})

test("a new line goes before shipping, with the tax of the line above", () => {
  const { lines } = scan([
    { id: "a", name: "Design", quantity: "1", tax_group_id: "other" },
    { id: "s", kind: "shipping", name: "Shipping" },
  ])
  expect(lines.map((line) => line.name)).toEqual(["Design", "Mug", "Shipping"])
  expect(lines[1]).toMatchObject({ quantity: "1", unit_price: "10", tax_group_id: "other" })
})
