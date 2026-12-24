import { Button } from "@ui-sdk/react/button"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { useHeadingFocus } from "./useHeadingFocus"

export type FormError = { message: string; fieldId?: string }

export type FormPageProps = {
  title: string
  onSubmit: () => void
  onCancel: () => void
  saveLabel?: string
  /** What an assistant's save asks the person, for one that moves money or stock. */
  saveConfirm?: string
  saving?: boolean
  errors?: readonly FormError[]
  children: ReactNode
}

const focusable = "input, textarea, select, button, [tabindex]"

/** A date input or a group of radios takes the id on its wrapper, so focus goes inside. */
function focusField(id: string) {
  const found = document.getElementById(id)
  const target = found?.matches(focusable) ? found : found?.querySelector<HTMLElement>(focusable)
  target?.focus()
}

export function FormPage({
  title,
  onSubmit,
  onCancel,
  saveLabel = "Save",
  saveConfirm,
  saving = false,
  errors = [],
  children,
}: FormPageProps) {
  const summary = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  const [, setAttempts] = useState(0)
  const summaryTitle = useId()
  const heading = useHeadingFocus()

  // Focus moves to the summary once per submit, not each time the errors change while typing.
  useEffect(() => {
    if (!submitted.current || !summary.current) return
    submitted.current = false
    summary.current.focus()
  })

  return (
    <form
      className="nx-page nx-form"
      aria-label={title}
      noValidate
      onInput={() => {
        submitted.current = false
      }}
      onSubmit={(event) => {
        event.preventDefault()
        submitted.current = true
        setAttempts((count) => count + 1)
        onSubmit()
      }}
    >
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
      </div>
      {errors.length > 0 && (
        <div className="nx-errors" ref={summary} tabIndex={-1} aria-labelledby={summaryTitle}>
          <h2 id={summaryTitle}>
            {errors.length === 1 ? "1 problem to fix" : `${errors.length} problems to fix`}
          </h2>
          <ul>
            {errors.map((error) => (
              <li key={`${error.fieldId} ${error.message}`}>
                {error.fieldId ? (
                  <a
                    href={`#${error.fieldId}`}
                    onClick={(event) => {
                      event.preventDefault()
                      focusField(error.fieldId!)
                    }}
                  >
                    {error.message}
                  </a>
                ) : (
                  error.message
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
      <div className="nx-savebar">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" data-variant="solid" disabled={saving} data-agent-confirm={saveConfirm}>
          {saveLabel}
        </Button>
      </div>
    </form>
  )
}

export function FormSection({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="nx-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {description && <p className="nx-muted">{description}</p>}
      {children}
    </section>
  )
}

export function FieldRow({ children }: { children: ReactNode }) {
  return <div className="nx-field-row">{children}</div>
}
