import { describe, expect, test } from "vitest"
import { addDays, extractJson, findTax, normalisePlan, readPlan, segments } from "./plan"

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

  test("counts voiding as a delete, but not opening its question", () => {
    const voiding = (number: string) => [
      { ref: `Actions for ${number}`, action: "press", args: ["Void…"] },
      { ref: `Void ${number}?`, action: "press", args: ["Void invoice"] },
    ]
    expect(readPlan(JSON.stringify({ steps: voiding("INV-0001") })).ok).toBe(true)
    expect(readPlan(JSON.stringify({ steps: [...voiding("INV-0001"), ...voiding("INV-0002")] })).ok).toBe(false)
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

  test("drops currency signs and grouped digits from amounts", () => {
    expect(set("Line 1 > Unit price", "₹5,000")).toMatchObject({ steps: [{ args: [5000] }] })
    expect(set("Discount", "$1,499.50")).toMatchObject({ steps: [{ args: [1499.5] }] })
    expect(set("Line 1 > Unit price", "1,00,000")).toMatchObject({ steps: [{ args: [100000] }] })
  })

  test("reads currency words as codes", () => {
    expect(set("Currency", "rupees")).toMatchObject({ steps: [{ args: ["INR"] }] })
    expect(set("Currency", "Euro")).toMatchObject({ steps: [{ args: ["EUR"] }] })
    expect(set("Currency", "USD")).toMatchObject({ steps: [{ args: ["USD"] }] })
  })
})

test("segments split around each press", () => {
  const steps = [
    { ref: "New invoice", action: "press" },
    { ref: "Client name", action: "setValue", args: ["Acme"] },
    { ref: "Create invoice", action: "press" },
  ]
  expect(segments(steps)).toEqual([[steps[0]], [steps[1]], [steps[2]]])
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

describe("findTax", () => {
  const options = [
    { value: "-", label: "No tax" },
    { value: "a", label: "GST 18%" },
    { value: "b", label: "GST 5%" },
    { value: "c", label: "Austin (8.25%)" },
  ]
  test.each([
    ["18%", "a"],
    ["8.25%", "c"],
    ["austin", "c"],
    ["GST 5%", "b"],
    ["0%", "-"],
  ])("%s", (wanted, value) => expect(findTax(wanted, options)).toEqual({ value }))

  test("says so when there's no such tax, or more than one", () => {
    expect(findTax("8%", options)).toEqual({ problem: expect.stringContaining("no 8% tax") })
    expect(findTax("GST", options)).toEqual({ problem: expect.stringContaining("GST 18%, GST 5%") })
  })
})
