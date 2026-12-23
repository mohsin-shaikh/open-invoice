import { Button } from "@ui-sdk/react/button"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { setSetting, settingQuery } from "../../db/repos/settings"
import { fieldId, problemAt, TextAreaField, TextField } from "../../core/fields"
import { findField } from "../../core/invoices/findField"
import { useRead } from "../../core/read"
import { useSettingsForm } from "../../core/settings/useSettingsForm"

const queries = {
  days: settingQuery("quote_valid_days"),
  notes: settingQuery("quote_notes"),
  terms: settingQuery("quote_terms"),
}

type Values = { days: string; notes: string; terms: string }

const wholeDays = (text: string) => /^\d{1,4}$/.test(text.trim())

function Form({ stored }: { stored: Values }) {
  const store = useStore()
  const form = useSettingsForm<Values>(() => stored, {
    what: "your quote settings",
    saved: "Quote settings saved",
    labels: { quote_valid_days: "Days a quote is valid" },
    save: async (values) => {
      if (!wholeDays(values.days)) {
        throw new ValidationError([
          { field: "quote_valid_days", message: "must be a whole number of days" },
        ])
      }
      const days = Number(values.days.trim())
      await store.write((db, actor) => {
        setSetting(db, "quote_valid_days", days, actor)
        setSetting(db, "quote_notes", values.notes, actor)
        setSetting(db, "quote_terms", values.terms, actor)
      })
      return { ...values, days: String(days) }
    },
  })
  const { values, set } = form
  const id = fieldId("quote_valid_days")

  return (
    <form
      className="nx-quote-settings"
      aria-label="Quote settings"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!wholeDays(values.days)) findField(id)?.focus()
        void form.submit()
      }}
    >
      <TextField
        label="Days a quote is valid"
        id={id}
        error={problemAt(form.errors, "quote_valid_days")}
        inputMode="numeric"
        autoComplete="off"
        value={values.days}
        onValueChange={(value) => set("days", value)}
      />
      <TextAreaField
        label="Notes on new quotes"
        value={values.notes}
        onValueChange={(value) => set("notes", value)}
      />
      <TextAreaField
        label="Terms on new quotes"
        value={values.terms}
        onValueChange={(value) => set("terms", value)}
      />
      <Button type="submit" disabled={form.saving}>
        Save quote settings
      </Button>
      {form.guard}
    </form>
  )
}

export function QuoteSettings() {
  const days = useRead(queries.days)
  const notes = useRead(queries.notes)
  const terms = useRead(queries.terms)
  if (days === undefined || notes === undefined || terms === undefined) return null
  return <Form stored={{ days: String(days), notes, terms }} />
}
