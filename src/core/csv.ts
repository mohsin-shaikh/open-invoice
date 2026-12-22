/** A spreadsheet reads a cell starting like a formula as one, so such text gets an apostrophe. */
export function csvCell(value: string) {
  const formula = /^[=+\-@\t\r]/.test(value) && !/^[+-]?\d+(\.\d+)?$/.test(value)
  const text = formula ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

// The leading mark keeps Excel from mangling names that aren't plain ASCII.
export const toCsv = (rows: readonly (readonly string[])[]) =>
  "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n")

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
