const isFormula = (value: string) =>
  /^[=+\-@\t\r]/.test(value) && !/^[+-]?\d+(\.\d+)?$/.test(value)

/** A spreadsheet reads a cell starting like a formula as one, so such text gets an apostrophe. */
export function csvCell(value: string) {
  const text = isFormula(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

// The leading mark keeps Excel from mangling names that aren't plain ASCII.
export const toCsv = (rows: readonly (readonly string[])[]) =>
  "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n")

export class CsvError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CsvError"
  }
}

/** Reads what `toCsv` writes: its quoting, the byte-order mark, and the apostrophe before a formula. */
export function fromCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  let i = 0

  const endCell = () => {
    row.push(cell[0] === "'" && isFormula(cell.slice(1)) ? cell.slice(1) : cell)
    cell = ""
  }
  const endRow = () => {
    endCell()
    rows.push(row)
    row = []
  }

  while (i < source.length) {
    const char = source[i]
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      cell += char
      i++
      continue
    }
    if (char === '"' && cell === "") {
      quoted = true
      i++
      continue
    }
    if (char === ",") {
      endCell()
      i++
      continue
    }
    if (char === "\r" || char === "\n") {
      endRow()
      i += char === "\r" && source[i + 1] === "\n" ? 2 : 1
      continue
    }
    cell += char
    i++
  }
  if (quoted) throw new CsvError("The file has an unclosed quote.")
  if (cell !== "" || row.length) endRow()
  while (rows.length && rows[rows.length - 1].every((value) => value === "")) rows.pop()
  return rows
}

/** Text is a CSV; anything else comes as a Blob that says what it is. */
export function download(name: string, content: string | Blob) {
  const blob =
    typeof content === "string" ? new Blob([content], { type: "text/csv;charset=utf-8" }) : content
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
