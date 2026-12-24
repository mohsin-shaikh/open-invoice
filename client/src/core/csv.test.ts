import { expect, test } from "vitest"
import { CsvError, fromCsv, toCsv } from "./csv"

test("reads the quoting toCsv writes, including a leading byte-order mark", () => {
  const rows = [
    ["name", "notes"],
    ['Initech, "Inc"', "line\nbreak"],
    ["=HYPERLINK", "plain"],
    ["+1 555 0100", "-5"],
    ["'quoted'", "'90s"],
  ]
  expect(toCsv(rows)).toContain("'+1 555 0100")
  expect(fromCsv(toCsv(rows))).toEqual(rows)
})

test("refuses an unclosed quote", () => {
  expect(() => fromCsv('name\n"Globex')).toThrow(CsvError)
})
