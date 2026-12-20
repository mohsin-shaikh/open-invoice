import { describe, expect, test } from "vitest"
import { addDays, extractJson, normalisePlan, readPlan, segments } from "./plan"

const today = new Date(2026, 11, 20)

describe("readPlan", () => {
  test("finds the JSON inside fences and chatter", () => {
    expect(extractJson('Sure!\n```json\n{"say":"Hi {there}"}\n```')).toEqual({ say: "Hi {there}" })
    expect(readPlan('```json\n{"steps":[{"ref":"Clients","action":"press"}]}\n```')).toEqual({
      ok: true,
      plan: { steps: [{ ref: "Clients", action: "press" }] },
    })
  })

  test("refuses what can't run", () => {
    expect(readPlan("I'll make the invoice now.").ok).toBe(false)
    expect(readPlan('{"steps":[]}').ok).toBe(false)
    expect(readPlan('{"steps":[{"ref":"Save","action":"drag"}]}').ok).toBe(false)
    expect(readPlan('{"steps":[{"ref":"Name","action":"setValue","label":"Acme"}]}').ok).toBe(false)
    const many = JSON.stringify({ steps: Array.from({ length: 21 }, () => ({ ref: "Add line item", action: "press" })) })
    expect(readPlan(many).ok).toBe(false)
  })

  test("refuses a plan with more than one delete", () => {
    const plan = {
      steps: [
        { ref: "Delete INV-0001", action: "press", args: ["Delete"] },
        { ref: "Delete INV-0002", action: "press", args: ["Delete"] },
      ],
    }
    expect(readPlan(JSON.stringify(plan))).toEqual({ ok: false, reason: "A plan can delete one thing at most." })
  })
})

describe("normalisePlan", () => {
  const set = (ref: string, arg: unknown) =>
    normalisePlan({ steps: [{ ref, action: "setValue", args: [arg as never] }] }, today)

  test("does the date maths", () => {
    expect(set("Due date", { inDays: 14 })).toEqual({ steps: [{ ref: "Due date", action: "setValue", args: ["2027-01-03"] }] })
    expect(addDays(today, 0)).toBe("2026-12-20")
  })

  test("turns percentages into the fraction the tax field takes", () => {
    expect(set("Tax rate", "18%")).toMatchObject({ steps: [{ args: [0.18] }] })
    expect(set("Tax rate", 18)).toMatchObject({ steps: [{ args: [0.18] }] })
    expect(set("Tax rate", 0.18)).toMatchObject({ steps: [{ args: [0.18] }] })
  })

  test("drops currency signs and grouped digits from amounts", () => {
    expect(set("Item 1 rate", "₹5,000")).toMatchObject({ steps: [{ args: [5000] }] })
    expect(set("Discount", "$1,499.50")).toMatchObject({ steps: [{ args: [1499.5] }] })
    expect(set("Item 1 rate", "1,00,000")).toMatchObject({ steps: [{ args: [100000] }] })
  })

  test("reads currency words as codes", () => {
    expect(set("Currency", "rupees")).toMatchObject({ steps: [{ args: ["INR"] }] })
    expect(set("Currency", "Euro")).toMatchObject({ steps: [{ args: ["EUR"] }] })
    expect(set("Currency", "USD")).toMatchObject({ steps: [{ args: ["USD"] }] })
  })
})

test("segments split after each press", () => {
  const steps = [
    { ref: "New invoice", action: "press" },
    { ref: "Client name", action: "setValue", args: ["Acme"] },
    { ref: "Create invoice", action: "press" },
  ]
  expect(segments(steps)).toEqual([[steps[0]], [steps[1], steps[2]]])
})

test("forgives a small model's usual slips", () => {
  expect(readPlan('{"steps":[{"ref":"Tax rate","action":"type","value":0.18},]}')).toEqual({
    ok: true,
    plan: { steps: [{ ref: "Tax rate", action: "setValue", args: [0.18] }] },
  })
  expect(readPlan('Use {label} then {"steps":[{"ref":"Clients","action":"click"}]}')).toEqual({
    ok: true,
    plan: { steps: [{ ref: "Clients", action: "press" }] },
  })
})
