import { describe, expect, test } from "vitest"
import { allocate, MoneyError } from "./index.ts"

describe("largest remainder allocation", () => {
  test("gives leftovers to the largest remainders, ties to the earlier", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(allocate(1000, [5397, 6000])).toEqual([474, 526])
    expect(allocate(2, [10, 10, 10])).toEqual([1, 1, 0])
    expect(allocate(1, [1, 2])).toEqual([0, 1])
  })

  test("zero weights get nothing", () => {
    expect(allocate(5, [0, 3, 0])).toEqual([0, 5, 0])
    expect(allocate(0, [0, 0])).toEqual([0, 0])
    expect(allocate(0, [])).toEqual([])
    expect(() => allocate(1, [0, 0])).toThrow(MoneyError)
    expect(() => allocate(1, [])).toThrow(MoneyError)
  })

  test("refuses negative and unsafe input", () => {
    expect(() => allocate(-1, [1])).toThrow(MoneyError)
    expect(() => allocate(1, [-1, 2])).toThrow(MoneyError)
    expect(() => allocate(1, [0.5])).toThrow(MoneyError)
    expect(() => allocate(1.5, [1])).toThrow(MoneyError)
  })
})
