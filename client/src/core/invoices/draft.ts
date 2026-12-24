import type { DocumentType } from "@open-invoice/shared"
import type { DocumentDraft, DraftLine } from "../../db/repos/documents"
import { decimalProblem } from "../fields"
import { kindOf } from "./kinds"

export type DraftProblem = { path: string; fieldId: string; message: string }

export type DateKey = "issue_date" | "due_date" | "expires_on"

export const lineField = (lineId: string, name: string) => `f-line-${lineId}-${name}`

export const DOCUMENT_FIELDS: Record<string, { id: string; label: string }> = {
  party_id: { id: "f-party_id", label: "Client" },
  issue_date: { id: "f-issue_date", label: "Issue date" },
  due_date: { id: "f-due_date", label: "Due date" },
  expires_on: { id: "f-expires_on", label: "Valid until" },
  is_exempt: { id: "f-is_exempt", label: "Tax exempt" },
  lines: { id: "f-add-line", label: "Invoice" },
  discount: { id: "f-discount", label: "Discount" },
  "discount.value": { id: "f-discount", label: "Discount" },
  "organization.name": { id: "", label: "Business name" },
  number: { id: "", label: "Invoice number" },
  currency: { id: "", label: "Currency" },
  source_document_id: { id: "", label: "The invoice" },
}

/** Fields named after the document itself. */
function documentLabel(type: DocumentType, field: string, message: string) {
  const { name } = kindOf(type)
  if (field === "number") return `${name} number`
  if (field === "party_id" && type === "purchase_order") return "Supplier"
  if (field === "party_id" && type === "sales_receipt") return "Customer"
  if (field === "due_date" && type === "purchase_order") return "Deliver by"
  // "Lines come to more than is left to credit", or than is left of a quote.
  if (field === "lines") return message.startsWith("come") ? "Lines" : name
  if (field === "source_document_id" && type === "invoice") return "The quote"
  return DOCUMENT_FIELDS[field]?.label
}

const LINE_FIELDS: Record<string, [id: string, label: string]> = {
  name: ["name", "name"],
  quantity: ["quantity", "quantity"],
  unit_price: ["price", "unit price"],
  "discount.value": ["discount", "discount"],
  discount: ["discount", "discount"],
  tax_group_id: ["tax", "tax"],
}

/** "Line 2", or "Shipping": shipping isn't counted among the lines. */
export function lineName(lines: readonly DraftLine[], line: DraftLine) {
  if (line.kind === "shipping") return "Shipping"
  const items = lines.filter((other) => other.kind !== "shipping")
  return `Line ${items.indexOf(line) + 1}`
}

/** A problem from the database, named and tied to its field. `lines` is in the order it counted. */
export function namedProblem(
  lines: readonly DraftLine[],
  { field, message }: { field: string; message: string },
  type: DocumentType = "invoice",
): DraftProblem {
  const found = /^lines\[(\d+)\]\.(.+)$/.exec(field)
  const line = found && lines[Number(found[1])]
  if (line && found[2] === "billed") {
    const name = lineName(lines, line)
    return {
      path: field,
      fieldId: lineField(line.id, "remove"),
      message: `${name}: ${message}. Remove ${name.toLowerCase()} to save`,
    }
  }
  if (line) {
    const [id, label] = LINE_FIELDS[found[2]] ?? [found[2], found[2]]
    const what = line.kind === "shipping" && id === "price" ? "amount" : label
    return {
      path: field,
      fieldId: lineField(line.id, id),
      message: `${lineName(lines, line)} ${what} ${message}`,
    }
  }
  return {
    path: field,
    fieldId: DOCUMENT_FIELDS[field]?.id ?? "",
    message: `${documentLabel(type, field, message) ?? field} ${message}`,
  }
}

const sentence = (problem: string) =>
  problem.charAt(0).toLowerCase() + problem.slice(1).replace(/\.$/, "")

/** What is typed but can't be saved as it is. */
export function typingProblems(draft: DocumentDraft, incomplete: ReadonlySet<DateKey>) {
  const problems: DraftProblem[] = []
  const check = (field: string, value: string | null | undefined) => {
    const problem = decimalProblem(value ?? "")
    if (!problem) return
    const message = problem.startsWith("Enter") ? "isn't a number" : sentence(problem)
    problems.push(namedProblem(draft.lines, { field, message }, draft.type))
  }
  for (const key of incomplete) {
    problems.push(namedProblem(draft.lines, { field: key, message: "is only partly typed" }, draft.type))
  }
  draft.lines.forEach((line, i) => {
    check(`lines[${i}].quantity`, line.quantity)
    check(`lines[${i}].unit_price`, line.unit_price)
    check(`lines[${i}].discount.value`, line.discount?.value)
  })
  check("discount.value", draft.discount?.value)
  return problems
}

/** The draft with what can't be read left out, so the preview can still be drawn. */
export function previewable(draft: DocumentDraft): DocumentDraft {
  const number = (value: string | null | undefined) =>
    decimalProblem(value ?? "") ? null : value
  const discount = (value: DocumentDraft["discount"]) =>
    value && !decimalProblem(value.value) ? value : null
  return {
    ...draft,
    id: undefined,
    discount: discount(draft.discount),
    lines: draft.lines.map((line) => ({
      ...line,
      quantity: number(line.quantity),
      unit_price: number(line.unit_price),
      discount: discount(line.discount),
    })),
  }
}
