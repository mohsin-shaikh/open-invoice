import { DateInput } from "@ui-sdk/react/date-input"
import { useEffect, useRef, useState } from "react"
import { Labelled, type LabelledProps } from "./Labelled"
import { LOCALE } from "@open-invoice/shared"

export type DateFieldProps = LabelledProps & {
  /** An ISO date, or "" for none. */
  value: string
  onValueChange: (value: string) => void
  /** True while a date is only partly typed, when `value` is "" but the field isn't empty. */
  onIncompleteChange?: (incomplete: boolean) => void
  id?: string
  disabled?: boolean
}

function partlyTyped(input: Element) {
  const parts = [...input.querySelectorAll<HTMLInputElement>('input[role="spinbutton"]')]
  if (parts.every((part) => !part.value)) return false
  const year = parts.find((part) => part.dataset.type === "year")?.value
  return parts.some((part) => !part.value) || Number(year) < 1000
}

export function DateField({
  value,
  onValueChange,
  onIncompleteChange,
  id,
  disabled,
  error,
  ...field
}: DateFieldProps) {
  const input = useRef<HTMLDivElement>(null)
  const [incomplete, setIncomplete] = useState(false)
  const [focused, setFocused] = useState(false)
  const report = useRef(onIncompleteChange)
  useEffect(() => {
    report.current = onIncompleteChange
  })

  useEffect(() => {
    const element = input.current!
    let last = false
    const check = () => {
      const next = partlyTyped(element)
      if (next === last) return
      last = next
      setIncomplete(next)
      report.current?.(next)
    }
    // The parts change by typing, stepping and pasting, and each rewrites its spoken value.
    const observer = new MutationObserver(check)
    observer.observe(element, { subtree: true, attributeFilter: ["aria-valuetext"] })
    return () => {
      observer.disconnect()
      if (last) report.current?.(false)
    }
  }, [])

  const problem = incomplete && !focused ? "Finish the date, or clear it." : undefined

  return (
    <Labelled {...field} error={error ?? problem}>
      <DateInput
        ref={input}
        id={id}
        locale={LOCALE}
        disabled={disabled}
        value={value || null}
        onValueChange={(next) => onValueChange(next ?? "")}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
        }}
      />
    </Labelled>
  )
}
