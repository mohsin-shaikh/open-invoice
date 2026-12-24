import { Button } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { toast } from "@ui-sdk/react/toast"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Link, useNavigate } from "react-router"
import { EmptyState } from "../../core/EmptyState"
import { DecimalInput, useLeaveGuard } from "../../core/fields"
import { FormPage } from "../../core/FormPage"
import { formatQuantity } from "../../core/items/stockFormat"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { countStock, stockQuery, type StockItem } from "../../db/repos/stock"
import { Pager, PAGE_SIZE } from "./Pager"
import { BAD_QUANTITY, difference, typedUnits } from "./quantity"

const tracked = stockQuery()

/** What was typed for an item, and what was on hand then, which saving checks against. */
type Entry = { counted: string; expected: string }

type RowError = { id: string; name: string; message: string }

const inputId = (id: string) => `count-${id}`

/** The item a scanned code names, as `findByCode` would: its barcode, else its SKU ignoring case. */
function byCode(items: readonly StockItem[], code: string) {
  const wanted = code.toLowerCase()
  return (
    items.find((item) => item.barcode === code) ??
    items.find((item) => item.sku?.toLowerCase() === wanted)
  )
}

/** The item whose barcode was scanned right after a count, into the same field. */
function scannedAfter(items: readonly StockItem[], typed: string) {
  let found: StockItem | undefined
  for (const item of items) {
    const { barcode } = item
    // Shorter ones could be the end of a real count.
    if (!barcode || barcode.length < 8 || !typed.endsWith(barcode)) continue
    if (barcode.length > (found?.barcode?.length ?? 0)) found = item
  }
  return found
}

type RowProps = {
  item: StockItem
  entry: Entry | undefined
  error: string | undefined
  onCount: (id: string, counted: string, onHand: string) => void
  onDone: (item: StockItem, typed: string) => void
}

// Memoized, so typing redraws only the row typed in.
const Row = memo(function Row({ item, entry, error, onCount, onDone }: RowProps) {
  const expected = entry?.expected ?? item.on_hand
  const change = entry ? difference(entry.counted, expected) : ""
  return (
    <li className="nx-count-row">
      <span className="nx-count-name">
        {item.name}
        {item.sku && <span className="nx-muted"> {item.sku}</span>}
      </span>
      <span>
        Expected {formatQuantity(expected)} {item.unit_label}
      </span>
      <div
        onKeyDown={(event) => {
          if (event.key !== "Enter") return
          event.preventDefault()
          onDone(item, entry?.counted ?? "")
        }}
      >
        <DecimalInput
          label={`Counted, ${item.name}`}
          hideLabel
          id={inputId(item.id)}
          placeholder="Counted"
          error={error}
          value={entry?.counted ?? ""}
          onValueChange={(counted) => onCount(item.id, counted, item.on_hand)}
        />
      </div>
      <span className="nx-count-change" aria-live="polite">
        {change && `Difference: ${change}`}
      </span>
    </li>
  )
})

function CountForm({ items }: { items: StockItem[] }) {
  const store = useStore()
  const navigate = useNavigate()
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [errors, setErrors] = useState<RowError[]>([])
  const [problem, setProblem] = useState("")
  // Refused rows go first, so the summary's links find them.
  const [first, setFirst] = useState<readonly string[]>([])
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [code, setCode] = useState("")
  const [unknown, setUnknown] = useState("")
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const busy = useRef(false)
  const scan = useRef<HTMLInputElement>(null)
  const filled = Object.keys(entries).length
  const guard = useLeaveGuard(filled > 0 && !saved, "this count")

  useEffect(() => {
    if (saved) void navigate(href("stock"))
  }, [saved, navigate])

  const ordered = useMemo(() => {
    const top = new Set(first)
    return [...items.filter((item) => top.has(item.id)), ...items.filter((item) => !top.has(item.id))]
  }, [items, first])
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/)
    return ordered.filter((item) => {
      const text = `${item.name} ${item.sku ?? ""} ${item.barcode ?? ""}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [ordered, query])
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)))
  if (current !== page) setPage(current)

  const count = useCallback((id: string, counted: string, onHand: string) => {
    setEntries((all) => {
      if (counted) return { ...all, [id]: { counted, expected: all[id]?.expected ?? onHand } }
      const { [id]: _cleared, ...rest } = all
      return rest
    })
    setErrors((all) => (all.some((error) => error.id === id) ? all.filter((e) => e.id !== id) : all))
    setProblem("")
  }, [])

  const goTo = useCallback(
    (item: StockItem) => {
      // A search could be hiding it.
      flushSync(() => {
        setUnknown("")
        setCode("")
        setQuery("")
        setPage(Math.floor(ordered.indexOf(item) / PAGE_SIZE) + 1)
      })
      const input = document.getElementById(inputId(item.id)) as HTMLInputElement | null
      input?.focus()
      input?.select()
    },
    [ordered],
  )

  const done = useCallback(
    (item: StockItem, typed: string) => {
      const next = scannedAfter(items, typed)
      if (!next) return scan.current?.focus()
      count(item.id, typed.slice(0, -next.barcode!.length), item.on_hand)
      goTo(next)
    },
    [items, count, goTo],
  )

  const find = () => {
    const wanted = code.trim()
    if (!wanted) return
    const item = byCode(items, wanted)
    if (!item) {
      setUnknown(`No tracked item has the barcode or SKU “${wanted}”.`)
      scan.current?.select()
      return
    }
    goTo(item)
  }

  const refuse = (found: RowError[]) => {
    flushSync(() => {
      setErrors(found)
      setFirst(found.map((error) => error.id))
      setQuery("")
      setPage(1)
    })
  }

  const save = async () => {
    if (busy.current) return
    setProblem("")
    const counts = items.flatMap((item) => {
      const entry = entries[item.id]
      return entry ? [{ item_id: item.id, name: item.name, ...entry }] : []
    })
    if (!counts.length) {
      setProblem("Enter what's there for at least one item.")
      return
    }
    const bad = counts.filter((line) => typedUnits(line.counted) === null)
    if (bad.length) {
      refuse(bad.map(({ item_id, name }) => ({ id: item_id, name, message: BAD_QUANTITY })))
      return
    }
    busy.current = true
    setSaving(true)
    try {
      await store.write((db, actor) => countStock(db, counts, actor))
      toast(`Counted ${counts.length === 1 ? "1 item" : `${counts.length} items`}`)
      setSaved(true)
    } catch (error) {
      if (error instanceof ValidationError) {
        const now = new Map((await store.query(tracked)).map((item) => [item.id, item.on_hand]))
        const changed: Record<string, Entry> = {}
        const found = error.problems.flatMap((problem) => {
          const match = /^counts\[(\d+)\]\.(\w+)$/.exec(problem.field)
          const line = match && counts[Number(match[1])]
          if (!line) return []
          const { item_id: id, name, counted } = line
          if (match[2] !== "expected") return [{ id, name, message: `Count ${problem.message}.` }]
          const expected = now.get(id) ?? line.expected
          changed[id] = { counted, expected }
          const message = `On hand is now ${formatQuantity(expected)}. Check your count and save again.`
          return [{ id, name, message }]
        })
        setEntries((all) => ({ ...all, ...changed }))
        refuse(found)
        if (!found.length) setProblem("Couldn't save the count. Try again.")
      } else {
        console.error(error)
        setProblem("Couldn't save the count. Try again.")
      }
      busy.current = false
      setSaving(false)
    }
  }

  const summary = [
    ...errors.map((error) => ({
      message: `${error.name}: ${error.message}`,
      fieldId: inputId(error.id),
    })),
    ...(problem ? [{ message: problem }] : []),
  ]
  const messages = new Map(errors.map((error) => [error.id, error.message]))

  return (
    <div className="nx-stock-count">
      <FormPage
        title="Count stock"
        saveLabel="Save count"
        saveConfirm={`Sets the stock of ${items
          .flatMap((item) => {
            const counted = entries[item.id]?.counted.trim()
            return counted ? [`${item.name} to ${counted}`] : []
          })
          .join(", ") || "nothing"}`}
        saving={saving}
        errors={summary}
        onSubmit={() => void save()}
        onCancel={() => void navigate(href("stock"))}
      >
        <p className="nx-muted">Type what's there. An item left blank isn't counted.</p>
        <div className="nx-count-tools">
          <Field>
            <FieldLabel>Scan or type a code</FieldLabel>
            <Input
              ref={scan}
              autoComplete="off"
              value={code}
              onValueChange={(value) => {
                setCode(value)
                setUnknown("")
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                find()
              }}
            />
            <FieldDescription>A barcode or SKU, then Enter, goes to its count. After a count, scan the next item.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Search items</FieldLabel>
            <Input
              type="search"
              autoComplete="off"
              value={query}
              onValueChange={(value) => {
                setQuery(value)
                setPage(1)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault()
              }}
            />
          </Field>
        </div>
        <p className="nx-stock-problem" role="alert">
          {unknown}
        </p>
        {shown.length === 0 ? (
          <p>Nothing matches “{query.trim()}”.</p>
        ) : (
          <ul className="nx-count-list" aria-label="Items to count">
            {shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((item) => (
              <Row
                key={item.id}
                item={item}
                entry={entries[item.id]}
                error={messages.get(item.id)}
                onCount={count}
                onDone={done}
              />
            ))}
          </ul>
        )}
        <Pager label="Count pages" total={shown.length} page={current} onPageChange={setPage} />
        <p className="nx-muted" aria-live="polite">
          {filled > 0 && `${filled === 1 ? "1 item" : `${filled} items`} filled in.`}
        </p>
      </FormPage>
      {guard.dialog}
    </div>
  )
}

export function CountPage() {
  const items = useRead(tracked)
  if (!items) return null
  if (!items.length) {
    return (
      <div className="nx-page">
        <EmptyState
          heading="h1"
          title="Nothing to count"
          description="Tick “Keep track of stock” on a product to count it here."
          action={<Button render={<Link to={href("items/new")} />}>New item</Button>}
        />
      </div>
    )
  }
  return <CountForm items={items} />
}
