import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { showProblems, useLeaveGuard } from "../fields"
import type { FormError } from "../FormPage"

type Options<T> = {
  /** Named in the question asked before leaving with unsaved changes. */
  what: string
  saved: string
  labels?: Record<string, string>
  /** Resolves to the values as they were stored. */
  save: (values: T) => Promise<T>
}

/** A form that stays on its page after saving. */
export function useSettingsForm<T>(initial: () => T, { what, saved, labels, save }: Options<T>) {
  const [baseline, setBaseline] = useState(initial)
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<FormError[]>([])
  const [saving, setSaving] = useState(false)
  const guard = useLeaveGuard(JSON.stringify(values) !== JSON.stringify(baseline), what)

  return {
    values,
    errors,
    saving,
    guard: guard.dialog,
    set<K extends keyof T>(key: K, value: T[K]) {
      setValues((current) => ({ ...current, [key]: value }))
    },
    reset() {
      setValues(baseline)
      setErrors([])
    },
    async submit() {
      setSaving(true)
      try {
        const stored = await save(values)
        setBaseline(stored)
        setValues(stored)
        setErrors([])
        toast(saved)
      } catch (error) {
        setErrors(showProblems(error, labels))
      } finally {
        setSaving(false)
      }
    },
  }
}
