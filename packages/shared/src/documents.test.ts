import { describe, expect, test } from "vitest"
import { canTransition, DOCUMENT_STATUSES, DOCUMENT_TYPES, statusesFor } from "./index.ts"

describe("lifecycles", () => {
  test("every allowed transition, as in the plan", () => {
    const allowed = DOCUMENT_TYPES.flatMap((type) =>
      DOCUMENT_STATUSES.flatMap((from) =>
        DOCUMENT_STATUSES.filter((to) => canTransition(type, from, to)).map(
          (to) => `${type}: ${from} > ${to}`
        )
      )
    )
    expect(allowed).toEqual([
      "invoice: draft > issued",
      "invoice: issued > void",
      "quote: draft > issued",
      "quote: issued > accepted",
      "quote: issued > declined",
      "quote: issued > void",
      "quote: accepted > void",
      "credit_note: draft > issued",
      "credit_note: issued > void",
      "sales_receipt: draft > issued",
      "sales_receipt: issued > void",
      "purchase_order: draft > issued",
      "purchase_order: issued > closed",
      "purchase_order: issued > void",
    ])
  })

  test("stored statuses by type", () => {
    expect(statusesFor("invoice")).toEqual(["draft", "issued", "void"])
    expect(statusesFor("quote")).toEqual(["draft", "issued", "accepted", "declined", "void"])
    expect(statusesFor("purchase_order")).toEqual(["draft", "issued", "closed", "void"])
  })
})
