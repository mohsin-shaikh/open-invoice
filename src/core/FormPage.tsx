import { Button } from "@ui-sdk/react/button"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"

export type FormError = { message: string; fieldId?: string }

export type FormPageProps = {
  title: string
  onSubmit: () => void
  onCancel: () => void
  saveLabel?: string
  saving?: boolean
  errors?: readonly FormError[]
  children: ReactNode
}

export function FormPage({
  title,
  onSubmit,
  onCancel,
  saveLabel = "Save",
  saving = false,
  errors = [],
  children,
}: FormPageProps) {
  const summary = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  const [, setAttempts] = useState(0)
  const summaryTitle = useId()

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
        <h1>{title}</h1>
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
                      document.getElementById(error.fieldId!)?.focus()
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
        <Button type="submit" data-variant="solid" disabled={saving}>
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
