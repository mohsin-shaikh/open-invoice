/** The field with this id, or the first control inside it. */
export function findField(id: string) {
  const found = document.getElementById(id)
  const focusable = "input, textarea, button, [tabindex]"
  return found?.matches(focusable) ? found : (found?.querySelector<HTMLElement>(focusable) ?? null)
}
