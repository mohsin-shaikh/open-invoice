import { minorToDecimal } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { useStore } from "../../db/hooks"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import { partyQuery } from "../../db/repos/parties"
import { openInvoicesQuery, receivePayment, type OpenInvoice } from "../../db/repos/payments"
import { organizationQuery, settingQuery } from "../../db/repos/settings"
import {
  CurrencySelect,
  DateField,
  DecimalInput,
  fieldId,
  PartyPicker,
  problemAt,
  SelectField,
  showProblems,
  TextAreaField,
  TextField,
  useLeaveGuard,
} from "../fields"
import { FieldRow, FormPage, FormSection, type FormError } from "../FormPage"
import { href } from "../modules"
import { today, useRead } from "../read"
import { AllocationFields } from "./AllocationFields"
import {
  allocationId,
  amountProblem,
  filled,
  money,
  readAllocations,
  readAmount,
  type Amounts,
} from "./amounts"

const methodsQuery = settingQuery("payment_methods")

const LABELS = { party_id: "The client", amount: "The amount", paid_on: "The date" }

function PaymentForm({ clientId, invoice }: { clientId: string; invoice: DocumentDetails | null }) {
  const store = useStore()
  const navigate = useNavigate()
  const methods = useRead(methodsQuery)
  const organization = useRead(organizationQuery)
  const [initial] = useState(() => ({
    party: invoice?.party_id ?? clientId,
    // Until it's typed in, an invoice's payment is what it still owes.
    amount:
      invoice?.status === "issued" && invoice.balance > 0
        ? minorToDecimal(invoice.balance, invoice.currency)
        : "",
    paidOn: today(),
  }))
  const [partyId, setPartyId] = useState(initial.party)
  const [picked, setPicked] = useState<string | undefined>(invoice?.currency)
  const [amount, setAmount] = useState(initial.amount)
  const [paidOn, setPaidOn] = useState(initial.paidOn)
  const [partly, setPartly] = useState(false)
  const [method, setMethod] = useState<string>()
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [edited, setEdited] = useState<Amounts | null>(null)
  const [first, setFirst] = useState(invoice?.id)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<FormError[]>([])
  const [saving, setSaving] = useState(false)
  const party = useRead(partyQuery(partyId))
  const open = useRead(openInvoicesQuery(partyId))

  const dirty =
    partyId !== initial.party ||
    amount !== initial.amount ||
    paidOn !== initial.paidOn ||
    partly ||
    method !== undefined ||
    Boolean(reference || notes || edited)
  const guard = useLeaveGuard(dirty, "this payment")

  const currencies = [...new Set(open?.map((other) => other.currency))]
  const preferred = party?.currency || organization?.default_currency || "USD"
  const currency =
    picked ??
    (currencies.includes(preferred) || !currencies.length ? preferred : currencies[0])
  const invoices: OpenInvoice[] = (open ?? [])
    .filter((other) => other.currency === currency)
    .sort((a, b) => Number(b.id === first) - Number(a.id === first))

  const received = readAmount(amount, currency)
  const amounts = edited ?? filled(invoices, received, currency, first)
  const { allocations, errors: wrong, total } = readAllocations(invoices, amounts, currency)
  const over = total - received

  const problems: FormError[] = []
  const add = (path: string, message: string) =>
    problems.push({ message, fieldId: fieldId(path) })
  if (!partyId) add("party_id", "Choose a client.")
  const badAmount = amountProblem(amount, currency)
  if (badAmount) add("amount", badAmount)
  if (partly || !paidOn) add("paid_on", "Enter the date it was paid.")
  for (const { id, number } of invoices) {
    if (wrong[id]) problems.push({ message: `${number}: ${wrong[id]}`, fieldId: allocationId(id) })
  }
  if (!badAmount && over > 0) {
    problems.push({
      message: `You've applied ${money(over, currency)} more than was paid.`,
      fieldId: allocationId(allocations[0].document_id),
    })
  }
  const errors = tried ? [...problems, ...refused] : []

  const save = async () => {
    setTried(true)
    setRefused([])
    if (problems.length) return
    setSaving(true)
    try {
      const id = await store.write((db, actor) =>
        receivePayment(
          db,
          {
            party_id: partyId,
            currency,
            amount: received,
            paid_on: paidOn,
            method: (method ?? methods?.[0]) || null,
            reference,
            notes: notes.trim(),
            allocations,
          },
          actor,
        ),
      )
      guard.allow()
      toast("Payment recorded")
      void navigate(href(`payments/${id}`))
    } catch (error) {
      setRefused(showProblems(error, LABELS))
      setSaving(false)
    }
  }

  const back = invoice
    ? `invoices/${invoice.id}`
    : clientId
      ? `clients/${clientId}`
      : "payments"

  let summary = "Enter the amount to see what it covers."
  if (over > 0) summary = `Over by ${money(over, currency)}`
  else if (received) {
    summary = `Applied ${money(total, currency)} · ${money(-over, currency)} kept as credit`
  }

  return (
    <>
      <FormPage
        title="Record payment"
        saveLabel="Record payment"
        saveConfirm={`Records a payment of ${minorToDecimal(received, currency)} ${currency} from ${
          party?.name ?? "the client"
        }`}
        saving={saving}
        errors={errors}
        onSubmit={() => void save()}
        onCancel={() => void navigate(href(back))}
      >
        <FormSection title="Payment">
          <PartyPicker
            id={fieldId("party_id")}
            error={problemAt(errors, "party_id")}
            value={partyId || null}
            onValueChange={(id) => {
              setPartyId(id ?? "")
              setPicked(undefined)
              setEdited(null)
              setFirst(undefined)
            }}
          />
          <FieldRow>
            <CurrencySelect
              value={currency}
              onValueChange={(code) => {
                setPicked(code)
                setEdited(null)
              }}
            />
            <DecimalInput
              label={`Amount (${currency})`}
              id={fieldId("amount")}
              error={problemAt(errors, "amount")}
              value={amount}
              onValueChange={setAmount}
            />
            <DateField
              label="Date paid"
              id={fieldId("paid_on")}
              error={problemAt(errors, "paid_on")}
              value={paidOn}
              onValueChange={setPaidOn}
              onIncompleteChange={setPartly}
            />
          </FieldRow>
          <FieldRow>
            <SelectField
              label="Method"
              value={method ?? methods?.[0] ?? ""}
              onValueChange={setMethod}
              options={[
                ...(methods ?? []).map((name) => ({ value: name, label: name })),
                { value: "", label: "Not given" },
              ]}
            />
            <TextField
              label="Reference"
              autoComplete="off"
              value={reference}
              onValueChange={setReference}
            />
          </FieldRow>
          <TextAreaField label="Payment notes" rows={1} value={notes} onValueChange={setNotes} />
        </FormSection>

        <FormSection title="What it pays">
          {!partyId ? (
            <p className="nx-muted">Choose a client to see their open invoices.</p>
          ) : !invoices.length ? (
            open && (
              <p className="nx-muted">
                No open invoices in {currency}. All of it is kept as the client's credit.
              </p>
            )
          ) : (
            <AllocationFields
              invoices={invoices}
              amounts={amounts}
              errors={wrong}
              onChange={(id, text) => setEdited({ ...amounts, [id]: text })}
            />
          )}
          <p className="nx-summary" data-over={over > 0 || undefined} aria-live="polite">
            {summary}
          </p>
          {edited && invoices.length > 0 && (
            <Button
              className="nx-add"
              onClick={(event) => {
                // This button goes away, so the focus moves to the first amount first.
                const form = event.currentTarget.closest("form")
                form?.querySelector<HTMLElement>(".nx-allocations input")?.focus()
                setEdited(null)
                setFirst(undefined)
              }}
            >
              Fill oldest first
            </Button>
          )}
        </FormSection>
      </FormPage>
      {guard.dialog}
    </>
  )
}

export function NewPaymentPage() {
  const [params] = useSearchParams()
  const invoiceId = params.get("invoice") ?? ""
  const invoice = useRead(documentQuery(invoiceId))
  if (invoice === undefined) return null
  const clientId = params.get("client") ?? ""
  return (
    <PaymentForm
      key={`${clientId} ${invoiceId}`}
      clientId={clientId}
      invoice={invoice?.type === "invoice" ? invoice : null}
    />
  )
}
