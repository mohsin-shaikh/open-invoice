import { ValidationError } from "../../db/repos/common"
import type { FormError } from "../FormPage"

/** The id to give the field a ValidationError path names, such as `contacts[1].name`. */
export const fieldId = (path: string) =>
  `f-${path.replace(/[^a-z0-9_]+/gi, "-").replace(/-+$/, "")}`

// `labels` names each path, with `[]` for any row and `{n}` for its number:
// { "contacts[].name": "Contact {n} name" }
export function showProblems(error: unknown, labels: Record<string, string> = {}): FormError[] {
  if (!(error instanceof ValidationError)) {
    console.error(error)
    return [{ message: "Couldn't save. Try again." }]
  }
  return error.problems.map(({ field, message }) => {
    const row = /\[(\d+)\]/.exec(field)
    const label =
      labels[field.replace(/\[\d+\]/g, "[]")]?.replace("{n}", String(Number(row?.[1]) + 1)) ?? field
    return { message: `${label} ${message}`, fieldId: fieldId(field) }
  })
}

/** The message to show beside the field at `path`. */
export const problemAt = (errors: readonly FormError[], path: string) =>
  errors.find((error) => error.fieldId === fieldId(path))?.message
