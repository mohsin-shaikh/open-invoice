import { formatMoney } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { addDays } from "../../db/repos/common"
import { DEFAULT_SETTINGS } from "../../db/repos/settings"
import { fieldId, problemAt, TextAreaField, TextField } from "../fields"
import { FormSection, type FormError } from "../FormPage"
import { today } from "../read"
import { fillReminder, PLACEHOLDERS, reminderValues } from "../reminders/text"

type Values = { reminder_subject: string; reminder_body: string }

type Props = {
  values: Values
  set: (key: keyof Values, value: string) => void
  errors: readonly FormError[]
  business: string
  currency: string
}

export function ReminderSettings({ values, set, errors, business, currency }: Props) {
  const date = today()
  const sample = {
    ...reminderValues({
      client: "Sam Sample",
      number: "INV-0042",
      balance: 0,
      currency,
      due_date: addDays(date, -14),
      business,
      today: date,
    }),
    balance: formatMoney(124000, currency),
  }
  return (
    <FormSection title="Reminders" description="What a payment reminder starts with.">
      <TextField
        label="Subject"
        id={fieldId("reminder_subject")}
        error={problemAt(errors, "reminder_subject")}
        value={values.reminder_subject}
        onValueChange={(value) => set("reminder_subject", value)}
      />
      <TextAreaField
        label="Message"
        id={fieldId("reminder_body")}
        error={problemAt(errors, "reminder_body")}
        rows={8}
        value={values.reminder_body}
        onValueChange={(value) => set("reminder_body", value)}
      />
      <Button
        className="nx-add"
        onClick={() => {
          set("reminder_subject", DEFAULT_SETTINGS.reminder_subject)
          set("reminder_body", DEFAULT_SETTINGS.reminder_body)
        }}
      >
        Reset to default
      </Button>
      <dl className="nx-placeholders" aria-label="Placeholders">
        {PLACEHOLDERS.map(([name, meaning]) => (
          <div key={name}>
            <dt>
              <code>{`{${name}}`}</code>
            </dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
      <figure className="nx-reminder-sample" aria-label="Sample reminder">
        <figcaption className="nx-muted">Sample reminder</figcaption>
        <strong>{fillReminder(values.reminder_subject, sample)}</strong>
        <p className="nx-wrap">{fillReminder(values.reminder_body, sample)}</p>
      </figure>
    </FormSection>
  )
}
