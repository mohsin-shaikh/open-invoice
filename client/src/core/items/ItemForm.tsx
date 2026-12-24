import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Link, useNavigate, useParams } from "react-router"
import { useStore } from "../../db/hooks"
import { ValidationError, type ProblemInput } from "../../db/repos/common"
import { itemQuery, saveItem, type ItemInput, type ItemWithPrices } from "../../db/repos/items"
import { modulesQuery, organizationQuery } from "../../db/repos/settings"
import { countStock, quantityUnits, stockItemQuery } from "../../db/repos/stock"
import {
  CurrencySelect,
  decimalProblem,
  DecimalInput,
  fieldId,
  problemAt,
  showProblems,
  TextAreaField,
  TextField,
  useLeaveGuard,
} from "../fields"
import { FieldRow, FormPage, FormSection, type FormError } from "../FormPage"
import { href } from "../modules"
import { useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"

type PriceRow = { key: string; currency: string; unit_price: string }

const LABELS = {
  name: "Item name",
  cost: "Cost",
  "prices[].unit_price": "Price {n}",
  "prices[].currency": "Price {n} currency",
  reorder_level: "Reorder level",
  "counts[].counted": "On hand now",
}

/** The first row is the default currency's, and is there even when the item has no price in it. */
function itemValues(item: ItemWithPrices | undefined, currency: string) {
  const main = item?.prices.find((price) => price.currency === currency)
  return {
    type: item?.type ?? ("service" as const),
    name: item?.name ?? "",
    description: item?.description ?? "",
    unit: item?.unit_label ?? "",
    taxable: item?.is_taxable ?? true,
    prices: [
      { key: currency, currency, unit_price: main?.unit_price ?? "" },
      ...(item?.prices ?? [])
        .filter((price) => price.currency !== currency)
        .map((price) => ({ key: price.currency, ...price })),
    ] as PriceRow[],
    sku: item?.sku ?? "",
    barcode: item?.barcode ?? "",
    cost: item?.cost ?? "",
    tracks: item?.tracks_stock ?? false,
    reorder: item?.reorder_level ?? "",
    onHand: "",
  }
}

type Values = ReturnType<typeof itemValues>

/** `tracking` is whether the form shows stock: Stock is on and it's a product. */
function itemProblems(values: Values, tracking: boolean, starting: boolean) {
  const problems: ProblemInput[] = []
  const number = (field: string, value: string) => {
    if (decimalProblem(value)) {
      problems.push({ field, message: "must be a number such as 12.50, and not negative" })
    }
  }
  if (!values.name.trim()) problems.push({ field: "name", message: "is required" })
  values.prices.forEach((price, i) => {
    number(`prices[${i}].unit_price`, price.unit_price)
    if (values.prices.findIndex((other) => other.currency === price.currency) !== i) {
      problems.push({ field: `prices[${i}].currency`, message: "has a price already" })
    }
  })
  if (values.type === "product") number("cost", values.cost)
  if (tracking && values.tracks) number("reorder_level", values.reorder)
  if (tracking && starting && values.onHand.trim()) {
    const units = quantityUnits(values.onHand)
    if (units === null || units < 0n) {
      problems.push({
        field: "counts[0].counted",
        message: "must be a number, 0 or more, with at most 6 decimals",
      })
    }
  }
  return problems
}

function itemInput(values: Values, stockOn: boolean, id?: string): ItemInput {
  const text = (value: string) => value.trim() || null
  return {
    id,
    type: values.type,
    name: values.name.trim(),
    description: text(values.description),
    unit_label: text(values.unit),
    is_taxable: values.taxable,
    prices: values.prices
      .filter((price) => price.unit_price.trim())
      .map(({ currency, unit_price }) => ({ currency, unit_price: unit_price.trim() })),
    // A service hides these, and keeps whatever was stored.
    ...(values.type === "product" && {
      sku: text(values.sku),
      barcode: text(values.barcode),
      cost: text(values.cost),
    }),
    // With Stock off, what was stored stays.
    ...(stockOn &&
      values.type === "product" && {
        tracks_stock: values.tracks,
        ...(values.tracks && { reorder_level: text(values.reorder) }),
      }),
  }
}

const focus = (id: string) => document.getElementById(id)?.focus()

type ItemFormProps = { item?: ItemWithPrices; currency: string; stockOn: boolean }

function ItemForm({ item, currency, stockOn }: ItemFormProps) {
  const store = useStore()
  const navigate = useNavigate()
  const [initial] = useState(() => itemValues(item, currency))
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const busy = useRef(false)
  const tracking = stockOn && values.type === "product"
  const wasTracked = item?.type === "product" && item.tracks_stock
  const starting = tracking && values.tracks && !wasTracked
  const stopping = stockOn && wasTracked && !(values.type === "product" && values.tracks)
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const guard = useLeaveGuard(dirty && !saved, values.name.trim() || "this item")

  useEffect(() => {
    if (saved) void navigate(href("items"))
  }, [saved, navigate])

  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((current) => ({ ...current, [key]: value }))

  const setPrice = (index: number, changes: Partial<PriceRow>) =>
    setValues((current) => ({
      ...current,
      prices: current.prices.map((row, i) => (i === index ? { ...row, ...changes } : row)),
    }))

  const addPrice = () => {
    const index = values.prices.length
    const used = values.prices.map((price) => price.currency)
    const next = ["EUR", "GBP", "CAD", "AUD", "USD"].find((code) => !used.includes(code)) ?? "JPY"
    flushSync(() =>
      set("prices", [
        ...values.prices,
        { key: crypto.randomUUID(), currency: next, unit_price: "" },
      ]),
    )
    focus(fieldId(`prices[${index}].unit_price`))
  }

  const removePrice = (index: number) => {
    flushSync(() =>
      set(
        "prices",
        values.prices.filter((_, i) => i !== index),
      ),
    )
    setErrors([])
    const left = values.prices.length - 1
    focus(left > 1 ? `remove-price-${Math.min(index, left - 1)}` : "add-price")
  }

  const save = async () => {
    if (busy.current) return
    const problems = itemProblems(values, tracking, starting)
    if (problems.length) {
      setErrors(showProblems(new ValidationError(problems), LABELS))
      return
    }
    busy.current = true
    setSaving(true)
    try {
      await store.write((db, actor) => {
        const id = saveItem(db, itemInput(values, stockOn, item?.id), actor)
        const counted = values.onHand.trim()
        if (!starting || !counted) return
        // Tracked before, it may have movements already.
        const expected = stockItemQuery(id).read(db)!.on_hand
        const unit_cost = values.cost.trim() || null
        countStock(db, [{ item_id: id, counted, expected, unit_cost }], actor)
      })
      toast(item ? `Saved ${values.name.trim()}` : `Added ${values.name.trim()}`)
      setSaved(true)
    } catch (error) {
      setErrors(showProblems(error, LABELS))
      setSaving(false)
      busy.current = false
    }
  }

  const error = (path: string) => problemAt(errors, path)

  return (
    <>
      <FormPage
        title={item ? `Edit ${item.name}` : "New item"}
        saving={saving}
        saveConfirm={
          // A starting count, or giving up the count, changes stock.
          starting && values.tracks && values.onHand.trim()
            ? `Sets the stock of ${values.name.trim()} to ${values.onHand.trim()}`
            : stopping
              ? `Stops keeping track of the stock of ${values.name.trim()}`
              : undefined
        }
        errors={errors}
        onSubmit={() => void save()}
        onCancel={() => void navigate(href("items"))}
      >
        <FormSection title="Item">
          <Field className="nx-choices">
            <FieldLabel>Kind of item</FieldLabel>
            <RadioGroup
              value={values.type}
              onValueChange={(type) => {
                if (type === "service" || type === "product") set("type", type)
              }}
            >
              {(["service", "product"] as const).map((type) => (
                <label className="nx-choice" key={type}>
                  <Radio value={type}>
                    <RadioIndicator />
                  </Radio>
                  {type === "service" ? "Service" : "Product"}
                </label>
              ))}
            </RadioGroup>
          </Field>
          <TextField
            label="Item name"
            id={fieldId("name")}
            error={error("name")}
            autoComplete="off"
            value={values.name}
            onValueChange={(value) => set("name", value)}
          />
          <TextAreaField
            label="Description"
            value={values.description}
            onValueChange={(value) => set("description", value)}
          />
          <TextField
            label="Unit"
            description="What one of it is, such as hour, box or each."
            autoComplete="off"
            value={values.unit}
            onValueChange={(value) => set("unit", value)}
          />
          <Field className="nx-check">
            <Checkbox
              checked={values.taxable}
              onCheckedChange={(checked) => set("taxable", checked === true)}
            >
              <CheckboxIndicator />
            </Checkbox>
            <FieldLabel>Taxable</FieldLabel>
          </Field>
        </FormSection>

        <FormSection title="Price">
          {values.prices.map((price, i) =>
            i === 0 ? (
              <DecimalInput
                key={price.key}
                label={`Price (${price.currency})`}
                id={fieldId("prices[0].unit_price")}
                error={error("prices[0].unit_price")}
                value={price.unit_price}
                onValueChange={(unit_price) => setPrice(0, { unit_price })}
              />
            ) : (
              <div className="nx-row-group" key={price.key}>
                <FieldRow>
                  <CurrencySelect
                    label={`Price ${i + 1} currency`}
                    id={fieldId(`prices[${i}].currency`)}
                    error={error(`prices[${i}].currency`)}
                    value={price.currency}
                    onValueChange={(next) => setPrice(i, { currency: next })}
                  />
                  <DecimalInput
                    label={`Price ${i + 1} amount`}
                    id={fieldId(`prices[${i}].unit_price`)}
                    error={error(`prices[${i}].unit_price`)}
                    value={price.unit_price}
                    onValueChange={(unit_price) => setPrice(i, { unit_price })}
                  />
                </FieldRow>
                <Button id={`remove-price-${i}`} onClick={() => removePrice(i)}>
                  Remove price {i + 1}
                </Button>
              </div>
            ),
          )}
          <Button id="add-price" className="nx-add" onClick={addPrice}>
            Add a price in another currency
          </Button>
        </FormSection>

        {stockOn && wasTracked && (
          <p aria-live="polite">
            {stopping &&
              "Saving stops tracking its stock: sales no longer take from it, and it leaves the stock list. Its past movements are kept."}
          </p>
        )}

        {values.type === "product" && (
          <FormSection title="Product">
            <FieldRow>
              <TextField
                label="SKU"
                autoComplete="off"
                value={values.sku}
                onValueChange={(value) => set("sku", value)}
              />
              <TextField
                label="Barcode"
                autoComplete="off"
                value={values.barcode}
                onValueChange={(value) => set("barcode", value)}
              />
              <DecimalInput
                label="Cost"
                description="What you pay for one."
                id={fieldId("cost")}
                error={error("cost")}
                value={values.cost}
                onValueChange={(value) => set("cost", value)}
              />
            </FieldRow>
            {tracking && (
              <>
                <Field className="nx-check">
                  <Checkbox
                    checked={values.tracks}
                    onCheckedChange={(checked) => set("tracks", checked === true)}
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  <FieldLabel>Keep track of stock</FieldLabel>
                </Field>
                {values.tracks && (
                  <FieldRow>
                    <DecimalInput
                      label="Reorder level"
                      description="At or below this, it's time to reorder."
                      id={fieldId("reorder_level")}
                      error={error("reorder_level")}
                      value={values.reorder}
                      onValueChange={(value) => set("reorder", value)}
                    />
                    {starting && (
                      <DecimalInput
                        label="On hand now"
                        description="Saved as a count, at the cost above."
                        id={fieldId("counts[0].counted")}
                        error={error("counts[0].counted")}
                        value={values.onHand}
                        onValueChange={(value) => set("onHand", value)}
                      />
                    )}
                  </FieldRow>
                )}
                {item && wasTracked && (
                  <p>
                    <Link to={href(`stock/${item.id}`)}>See stock and movements</Link>
                  </p>
                )}
              </>
            )}
          </FormSection>
        )}
      </FormPage>
      {guard.dialog}
    </>
  )
}

export function NewItemPage() {
  const organization = useRead(organizationQuery)
  const modules = useRead(modulesQuery)
  if (!organization || !modules) return null
  return <ItemForm currency={organization.default_currency} stockOn={modules.includes("stock")} />
}

export function EditItemPage() {
  const { id = "" } = useParams()
  const item = useRead(itemQuery(id))
  const organization = useRead(organizationQuery)
  const modules = useRead(modulesQuery)
  if (item === undefined || !organization || !modules) return null
  if (!item) return <RecordNotFound title="Item not found" list="Items" path="items" />
  return (
    <ItemForm
      key={item.id}
      item={item}
      currency={organization.default_currency}
      stockOn={modules.includes("stock")}
    />
  )
}
