import { expect, test } from "vitest"
import { createViews } from "../db/views"
import { documentState, documentStates } from "./documentStates"

test("every state the view can give has a label", () => {
  let sql = ""
  createViews({ exec: (text: string) => void (sql = text) } as never)
  const view = sql.slice(sql.indexOf("CREATE VIEW document_states"), sql.indexOf("CREATE VIEW stock_on_hand"))
  const passedThrough = [...view.match(/d\.status IN \(([^)]*)\)/)![1].matchAll(/'(\w+)'/g)]
  const named = [...view.matchAll(/(?:THEN|ELSE) '(\w+)'/g)]
  const states = new Set([...passedThrough, ...named].map((match) => match[1]))
  expect([...states].sort()).toEqual(Object.keys(documentStates).sort())
})

test("an unknown state shows as itself", () => {
  expect(documentState("overdue")).toEqual({ label: "Overdue", tone: "bad" })
  expect(documentState("later")).toEqual({ label: "later", tone: "neutral" })
})
