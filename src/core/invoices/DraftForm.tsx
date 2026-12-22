import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import type { Database } from "sql.js"
import type { DocumentDraft, DraftLine } from "../../db/repos/documents"
import { findByCode, itemsQuery, type ItemWithPrices } from "../../db/repos/items"
import { modulesQuery } from "../../db/repos/settings"
import { taxGroupsQuery } from "../../db/repos/taxes"
import { CurrencySelect, PartyPicker, TextAreaField, undoToast } from "../fields"
import { FieldRow, FormSection } from "../FormPage"
import { PaperSheet } from "../paper"
import { today, useRead } from "../read"
import {
  clientDefaults,
  priceOf,
  repriced,
  withDefaults,
  withItem,
  type Touched,
} from "./defaults"
import { DiscountFields } from "./DiscountFields"
import { DOCUMENT_FIELDS, lineField, lineName, type DraftProblem } from "./draft"
import { findField } from "./findField"
import { LineFields } from "./LineFields"
import { usePaper, usePreview } from "./paperHooks"
import { addScanned } from "./scan"
import { ScanField } from "./ScanField"
import { isShipping, ordered, type DraftController } from "./useDraft"

const allTaxes = taxGroupsQuery({ includeArchived: true })
const allItems = itemsQuery({ includeArchived: true })

function Preview({ draft }: { draft: DocumentDraft }) {
  const preview = usePreview(draft)
  return (
    <section className="nx-preview" aria-label="Preview">
      {preview && <PreviewPaper document={preview} />}
    </section>
  )
}

function PreviewPaper({ document }: { document: Parameters<typeof usePaper>[0] }) {
  const { ready: _, ...paper } = usePaper(document)
  return <PaperSheet {...paper} />
}

/** What else changes in a draft when its client does, such as a date that follows their terms. */
export type FollowClient = (
  db: Database,
  draft: DocumentDraft,
  client: { from: string | null; to: string | null },
  touched: Touched,
) => Partial<DocumentDraft>

export type DraftFormProps = {
  form: DraftController
  /** Names the form for assistive technology. */
  label: string
  /** What to show by the fields, when it isn't only what was mistyped. */
  problems?: readonly DraftProblem[]
  followClient?: FollowClient
  /** Takes the place of the client and currency choices, for a document that can't change them. */
  fixed?: ReactNode
  /** The document's own fields, after the client. */
  dates?: ReactNode
  /** Goes beside the currency, or after `fixed`. */
  reference?: ReactNode
  /** After the last section. */
  children?: ReactNode
  onSubmit?: () => void
}

/** The client, lines, totals and notes of a draft, beside its preview. */
export function DraftForm({
  form,
  label,
  problems = form.typing,
  followClient,
  fixed,
  dates,
  reference,
  children,
  onSubmit,
}: DraftFormProps) {
  const { draft, latest, edit, set, touched, ask } = form
  const taxes = useRead(allTaxes)
  const items = useRead(allItems)
  const modules = useRead(modulesQuery)
  const { type } = draft
  const isOrder = type === "purchase_order"
  const [announcement, setAnnouncement] = useState("")

  const setLine = (id: string, change: (line: DraftLine) => DraftLine) =>
    edit((draft) => ({
      ...draft,
      lines: draft.lines.map((line) => (line.id === id ? change(line) : line)),
    }))

  const problem = (id: string) => problems.find((found) => found.fieldId === id)?.message

  const chooseClient = async (party_id: string | null) => {
    const from = latest().party_id ?? null
    edit((draft) => ({ ...draft, party_id }))
    const next = await ask((db) => {
      const followed = withDefaults(
        db,
        latest(),
        clientDefaults(db, type, from, today()),
        clientDefaults(db, type, party_id, today()),
        touched,
      )
      return { ...followed, ...followClient?.(db, followed, { from, to: party_id }, touched) }
    })
    edit(() => next)
  }

  const chooseCurrency = async (currency: string) => {
    touched.add("currency")
    const next = await ask((db) => repriced(db, latest(), currency, touched))
    edit(() => next)
  }

  /** The tax a new line starts with, and what an item costs on this document. */
  const itemDefaults = (db: Database) => ({
    suggested: clientDefaults(db, type, latest().party_id ?? null, today()).tax,
    price: priceOf(db, type),
  })

  const chooseItem = async (id: string, item: ItemWithPrices | null) => {
    const { suggested, price } = await ask(itemDefaults)
    const { currency } = latest()
    setLine(id, (line) =>
      withItem(
        line,
        item,
        items?.find((other) => other.id === line.item_id),
        (of) => price(of, currency!),
        suggested,
        touched,
      ),
    )
  }

  const scan = async (code: string) => {
    const { item, suggested, price } = await ask((db) => ({
      item: findByCode(db, code),
      ...itemDefaults(db),
    }))
    if (!item) return null
    const { lines, currency } = latest()
    const added = addScanned(lines, item, (of) => price(of, currency!), suggested, touched)
    edit((draft) => ({ ...draft, lines: added.lines }))
    return `${item.name}, ${added.quantity}`
  }

  const lines = draft.lines
  const itemLines = lines.filter((line) => !isShipping(line))

  const addLine = async (kind: "item" | "shipping") => {
    const party = latest().party_id ?? null
    const suggested = await ask((db) => clientDefaults(db, type, party, today()).tax)
    const previous = latest().lines.filter((line) => !isShipping(line)).at(-1)
    const line: DraftLine = {
      id: crypto.randomUUID(),
      kind,
      name: kind === "shipping" ? "Shipping" : "",
      quantity: "1",
      unit_price: null,
      tax_group_id: previous ? (previous.tax_group_id ?? null) : suggested,
    }
    flushSync(() => edit((draft) => ({ ...draft, lines: ordered([...draft.lines, line]) })))
    findField(lineField(line.id, kind === "shipping" ? "price" : "item"))?.focus()
  }

  const removeLine = (line: DraftLine) => {
    const name = lineName(lines, line)
    const index = lines.indexOf(line)
    flushSync(() =>
      edit((draft) => ({ ...draft, lines: draft.lines.filter((other) => other.id !== line.id) })),
    )
    setAnnouncement(
      line.billed ? `${name} removed. Its work is unbilled again` : `${name} removed`,
    )
    const next = latest().lines[Math.min(index, latest().lines.length - 1)]
    findField(next ? lineField(next.id, "remove") : "f-add-line")?.focus()
    const removed = `Removed ${name.toLowerCase()}`
    undoToast(line.billed ? `${removed}. Its work is unbilled again` : removed, () => {
      flushSync(() =>
        edit((draft) => {
          const restored = [...draft.lines]
          restored.splice(index, 0, line)
          return { ...draft, lines: ordered(restored) }
        }),
      )
      setAnnouncement(
        line.billed ? `${name} restored, billing its work again` : `${name} restored`,
      )
      findField(lineField(line.id, "remove"))?.focus()
    })
  }

  const moveLine = (line: DraftLine, by: -1 | 1) => {
    const from = latest().lines.indexOf(line)
    const to = from + by
    if (to < 0 || to >= itemLines.length) return
    flushSync(() =>
      edit((draft) => {
        const moved = [...draft.lines]
        moved.splice(to, 0, ...moved.splice(from, 1))
        return { ...draft, lines: moved }
      }),
    )
    setAnnouncement(`Line moved to position ${to + 1} of ${itemLines.length}`)
    // The same button, unless the line can't go further that way.
    const stuck = to === 0 || to === itemLines.length - 1
    const direction = (by === -1) !== stuck ? "up" : "down"
    findField(lineField(line.id, direction))?.focus()
  }

  const taxOptions = (chosen: string | null | undefined) => [
    { value: "", label: "No tax" },
    ...(taxes ?? [])
      .filter((tax) => !tax.archived_at || tax.id === chosen)
      .map((tax) => ({ value: tax.id, label: tax.name })),
  ]

  const line = (entry: DraftLine) => (
    <LineFields
      key={entry.id}
      lines={lines}
      line={entry}
      taxes={taxOptions(entry.tax_group_id)}
      problems={problems}
      onChange={(changes) => {
        if ("unit_price" in changes) touched.add(`price:${entry.id}`)
        setLine(entry.id, (line) => ({ ...line, ...changes }))
      }}
      onTax={(tax_group_id) => {
        touched.add(`tax:${entry.id}`)
        setLine(entry.id, (line) => ({ ...line, tax_group_id }))
      }}
      onItem={(item) => void chooseItem(entry.id, item)}
      onRemove={() => removeLine(entry)}
      onMove={isShipping(entry) ? undefined : (by) => moveLine(entry, by)}
    />
  )

  return (
    <div className="nx-editor">
      <form
        className="nx-editor-form"
        aria-label={label}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit?.()
        }}
      >
        <FormSection title="Details">
          {fixed ?? (
            <PartyPicker
              id={DOCUMENT_FIELDS.party_id.id}
              role={isOrder ? "supplier" : "client"}
              label={isOrder ? "Supplier" : type === "sales_receipt" ? "Customer" : "Client"}
              description={type === "sales_receipt" ? "Optional." : undefined}
              value={draft.party_id ?? null}
              onValueChange={(id) => void chooseClient(id)}
            />
          )}
          {dates}
          {fixed ? (
            reference
          ) : (
            <FieldRow>
              {reference}
              <CurrencySelect
                value={draft.currency!}
                onValueChange={(currency) => void chooseCurrency(currency)}
              />
            </FieldRow>
          )}
        </FormSection>

        <FormSection title="Lines">
          {type !== "credit_note" && modules?.includes("stock") && <ScanField onScan={scan} />}
          {itemLines.map(line)}
          {lines.filter(isShipping).map(line)}
          <div className="nx-line-add">
            <Button id="f-add-line" onClick={() => void addLine("item")}>
              Add line
            </Button>
            {!lines.some(isShipping) && (
              <Button onClick={() => void addLine("shipping")}>Add shipping</Button>
            )}
          </div>
          <span className="nx-sr" aria-live="polite">
            {announcement}
          </span>
        </FormSection>

        <FormSection title="Totals">
          <DiscountFields
            label="Discount"
            id="f-discount"
            error={problem("f-discount")}
            value={draft.discount ?? null}
            onChange={(discount) => set({ discount })}
          />
          {/* Exemptions are a client's; a supplier's tax is whatever they charge. */}
          {!isOrder && (
            <Field className="nx-check">
              <Checkbox
                id={DOCUMENT_FIELDS.is_exempt.id}
                checked={draft.is_exempt ?? false}
                onCheckedChange={(checked) => {
                  touched.add("is_exempt")
                  set({ is_exempt: checked === true })
                }}
              >
                <CheckboxIndicator />
              </Checkbox>
              <FieldLabel>Tax exempt</FieldLabel>
            </Field>
          )}
        </FormSection>

        <FormSection title="Notes and terms">
          <TextAreaField
            label="Notes"
            value={draft.notes ?? ""}
            onValueChange={(notes) => set({ notes })}
          />
          <TextAreaField
            label="Terms"
            value={draft.terms ?? ""}
            onValueChange={(terms) => set({ terms })}
          />
        </FormSection>
        {children}
      </form>
      <Preview draft={draft} />
    </div>
  )
}
