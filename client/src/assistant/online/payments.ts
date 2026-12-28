// Payments and credit: record_payment, refund_payment, reverse_payment and apply_credit. Each ends
// at the page's own button, which asks the person first. See docs/phase-10.md.

import { formatDay, toMinor } from "@open-invoice/shared"
import { amountProblem } from "../../core/payments/amountProblem.ts"
import { isDate } from "../../db/repos/common.ts"
import type { Live, PlanStep, Resolved } from "../plan.ts"
import { byName, findRows, isNumber, isProblem, LISTS, saidNumber, showList, theOne } from "./find.ts"
import { openFromList } from "./navigate.ts"
import { dialog, entry, heading, later, numberArg, pick, press, set, status, textArg, type Handlers, type OnlineCursor } from "./shared.ts"

type Problem = { problem: string }

const OWED = ["Issued", "Partly paid", "Overdue"]
const PAYMENTS = { title: "Payments", path: "/payments", filters: ["all"] }

const asking = (live: Live, button: string) =>
  live.entries().find((found) => found.buttons?.includes(button)) as { label: string; ref: string } | undefined
const on = (live: Live, path: RegExp) => path.test(live.path()) && heading() !== ""

const INVOICE_PAGE = /^\/invoices\/(?!new$)[^/]+$/
const CLIENT_PAGE = /^\/clients\/(?!new$)[^/]+$/
const PAYMENT_PAGE = /^\/payments\/(?!new$)[^/]+$/
const NOTE_PAGE = /^\/credit-notes\/(?!new$)[^/]+$/

type Said = {
  number?: string
  client?: string
  note?: string
  date?: string
  amount?: number
  reference?: string
  kind?: string
}

/** A value as the person said it, to go in a money field. */
const written = (amount: number) => String(amount)

/** What stops a method the page doesn't offer, or the option meant. */
function methodMeant(live: Live, said: string): { value: string } | Problem {
  const items = entry(live, "Method")?.items ?? []
  const found = items.find((item) => item.label.toLowerCase() === said.toLowerCase())
  if (found) return { value: found.value }
  const offered = items.map((item) => item.label).join(", ")
  return { problem: `There's no payment method “${said}”. The methods are ${offered}.` }
}

type Details = { date?: string; method?: string; reference?: string; notes?: string }

const detailsOf = (args: Record<string, unknown>): Details => ({
  date: textArg(args, "date"),
  method: textArg(args, "method"),
  reference: textArg(args, "reference"),
  notes: textArg(args, "notes"),
})

function detailSteps(live: Live, details: Details, date: string, notes: string): PlanStep[] | Problem {
  const steps: PlanStep[] = []
  if (details.date) steps.push(set(date, details.date))
  if (details.method) {
    const method = methodMeant(live, details.method)
    if (isProblem(method)) return method
    steps.push(set("Method", method.value))
  }
  if (details.reference) steps.push(set("Reference", details.reference))
  if (details.notes) steps.push(set(notes, details.notes))
  return steps
}

/** The invoice said, found in the list without guessing, and opened. */
function openInvoice(number: string, client: string | undefined, what: string): PlanStep {
  const said = saidNumber(number)
  return later(`Find invoice ${said}`, async (live) => {
    const search = /^\d+$/.test(said) ? String(Number(said)) : said
    const found = await findRows(live, LISTS.invoice, search, (row) => isNumber(row.first, said))
    if (isProblem(found)) return found
    const row = theOne(found, "invoice", said, { bare: /^\d+$/.test(said) })
    if (isProblem(row)) return row
    if (client && !byName([row], client, (other) => other.cells.Client).length)
      return { problem: `${row.first} is for ${row.cells.Client}, not ${client}.` }
    const state = row.cells.Status ?? ""
    if (!OWED.includes(state) && what !== "reverse")
      return { problem: `${row.first} has nothing owed on it: it's ${state.toLowerCase()}.` }
    return [{ ...press(`Actions for ${row.label}`, ["Open"]), of: "record" }]
  })
}

/** A step that waits for the page, then says what's next on it. */
const onPage = (label: string, path: RegExp, next: (live: Live) => Promise<Resolved>) =>
  later(label, async (live) => {
    if (!(await live.wait(() => on(live, path), 5_000))) return { problem: "I couldn't open that page." }
    return next(live)
  })

/** After a dialog's button: it closes when the money has moved, or says why it hasn't. */
const closed = (label: string) =>
  later(label, async (live) => {
    if (await live.wait(() => !dialog())) return []
    const why = dialog()?.querySelector(".nx-dialog-problem")?.textContent?.trim()
    await leaveDialog(live)
    return { problem: why || "It wasn't done." }
  }, { checks: true })

/** Closes the dialog without doing anything. A button that changes nothing is clicked. */
async function leaveDialog(live: Live) {
  const button = [...(dialog()?.querySelectorAll("button") ?? [])].find((found) =>
    /^(Cancel|Keep it|Close)$/.test(found.textContent!.trim()),
  )
  button?.click()
  await live.wait(() => !dialog())
}

async function stop(live: Live, problem: string): Promise<Problem> {
  await leaveDialog(live)
  return { problem }
}

/** Presses the dialog's own button, which asks the person before it does anything. */
const confirm = (button: string) =>
  later(button, async (live) => {
    const question = asking(live, button)
    return question ? [press(question.label, [button]), closed(button)] : { problem: "I couldn't finish." }
  })

// Recording a payment.

function onInvoiceForm(said: { amount?: number; currency?: string; keep?: boolean }, details: Details) {
  return onPage("Payment", INVOICE_PAGE, async (live) => {
    const form = () => document.querySelector("form.nx-payment-form")
    if (!(await live.wait(() => Boolean(form() && entry(live, "Date paid")), 2_000)))
      return { problem: `${heading()} has nothing owed on it: it's ${status()?.toLowerCase()}.` }
    const button = () => form()!.querySelector("[data-agent-confirm]")?.getAttribute("data-agent-confirm") ?? ""
    const [, owed, currency] = /of (\S+) ([A-Z]{3}) on/.exec(button()) ?? []
    if (!currency) return { problem: "I couldn't read the payment form." }
    if (said.currency && said.currency !== currency)
      return { problem: `${heading()} is in ${currency}, not ${said.currency}.` }
    const steps: PlanStep[] = []
    if (said.amount !== undefined) {
      const amount = written(said.amount)
      const wrong = amountProblem(amount, currency)
      if (wrong) return { problem: `${amount} ${currency} can't be recorded. ${wrong}` }
      steps.push(set("Amount", amount))
      // The form starts with what's owed.
      if (toMinor(amount, currency) > toMinor(owed, currency)) {
        if (!said.keep)
          return {
            problem: `${amount} ${currency} is more than the ${owed} owed on ${heading()}. Say to keep the extra as credit.`,
          }
        steps.push(
          later("Keep the extra", async (live) =>
            (await live.wait(() => Boolean(entry(live, "Keep the extra as credit"))))
              ? [{ ref: "Keep the extra as credit", action: "setChecked", args: [true] }]
              : { problem: "I couldn't keep the extra as credit." },
          ),
        )
      }
    }
    const rest = detailSteps(live, details, "Date paid", "Payment notes")
    if (isProblem(rest)) return rest
    const count = () => document.querySelectorAll("section.nx-payments > ul > li").length
    const before = count()
    return [
      ...steps,
      ...rest,
      { ref: "Payments > Record payment", action: "press" },
      later(
        "Recorded",
        async (live) =>
          (await live.wait(() => count() > before)) ? [] : { problem: "The payment wasn't recorded." },
        { checks: true },
      ),
    ]
  })
}

const NEW_PAYMENT = /^\/payments\/new$/

/** The page that spreads a client's money over their invoices itself. */
function onNewPayment(said: { amount?: number; currency?: string }, details: Details) {
  return onPage("Payment", NEW_PAYMENT, async (live) => {
    const button = () =>
      document.querySelector("main form [type=submit]")?.getAttribute("data-agent-confirm") ?? ""
    const loaded = () =>
      !button().endsWith("from the client") &&
      Boolean(document.querySelector("main .nx-allocations") || document.querySelector("main form")?.textContent?.includes("No open invoices"))
    if (!(await live.wait(loaded, 5_000))) return { problem: "Say which client the payment is from." }
    if (said.amount === undefined) return { problem: "Say how much was paid." }
    let currency = /of \S+ ([A-Z]{3}) from/.exec(button())?.[1] ?? ""
    const steps: PlanStep[] = []
    if (said.currency && said.currency !== currency) {
      currency = said.currency
      steps.push(...pick("Currency", currency))
    }
    const amount = written(said.amount)
    const wrong = amountProblem(amount, currency)
    if (wrong) return { problem: `${amount} ${currency} can't be recorded. ${wrong}` }
    steps.push(
      later("Amount", async (live) =>
        (await live.wait(() => Boolean(entry(live, `Amount (${currency})`))))
          ? [set(`Amount (${currency})`, amount)]
          : { problem: `I couldn't choose ${currency}.` },
      ),
    )
    const rest = detailSteps(live, details, "Date paid", "Payment notes")
    if (isProblem(rest)) return rest
    return [
      ...steps,
      ...rest,
      press("Record payment"),
      later(
        "Recorded",
        async (live) =>
          (await live.wait(() => PAYMENT_PAGE.test(live.path()))) ? [] : { problem: "The payment wasn't recorded." },
        { checks: true },
      ),
    ]
  })
}

const fromClientPage = (said: Parameters<typeof onNewPayment>[0], details: Details) =>
  onPage("Record payment", CLIENT_PAGE, async () => [press("Record payment"), onNewPayment(said, details)])

// Credit: what's left of a payment or a credit note.

/** Whether "from" (as the page names a source) is the one said. */
function isSource(from: string, said: Said) {
  if (said.note) {
    const number = /^credit note (.+)$/.exec(from)?.[1]
    return Boolean(number && isNumber(number, said.note))
  }
  if (said.date) return from === `the payment of ${formatDay(said.date)}`
  return true
}

/** The one of these sources that was meant, or which to choose from. */
function oneSource<T extends { from: string; left: string }>(sources: T[], said: Said): T | Problem {
  const found = sources.filter((source) => isSource(source.from, said))
  if (found.length === 1) return found[0]
  if (!found.length) return { problem: "There's no unused credit like that." }
  const names = found.map((source) => `${source.left} from ${source.from}`).join(", ")
  return { problem: `There's more than one: ${names}. Say the credit note's number or the payment's date.` }
}

type Act = "Apply" | "Refund"

/** Presses the button on the client's page for the source meant. */
const fromClientCredit = (act: Act, said: Said, next: PlanStep) =>
  onPage(`${act} credit`, CLIENT_PAGE, async (live) => {
    const buttons = () =>
      [...document.querySelectorAll(`section[aria-labelledby="client-credit"] button[aria-label^="${act} "]`)].map(
        (button) => {
          const label = button.getAttribute("aria-label")!
          const [, left, from] = /^\S+ (.+?) from (.+)$/.exec(label)!
          return { label, left, from }
        },
      )
    await live.wait(() => buttons().length > 0, 2_000)
    if (!buttons().length) return { problem: `${heading()} has no unused credit.` }
    const source = oneSource(buttons(), said)
    if (isProblem(source)) return source
    await live.wait(() => Boolean(entry(live, source.label)))
    return [press(source.label), next]
  })

/** The credit note said, checked to be the client's, and opened. */
function openNote(note: string, client: string | undefined): PlanStep {
  const said = saidNumber(note)
  return later(`Find credit note ${said}`, async (live) => {
    const search = /^\d+$/.test(said) ? String(Number(said)) : said
    const found = await findRows(live, LISTS.credit_note, search, (row) => isNumber(row.first, said))
    if (isProblem(found)) return found
    const row = theOne(found, "credit note", said, { bare: /^\d+$/.test(said) })
    if (isProblem(row)) return row
    if (client && !byName([row], client, (other) => other.cells.Client).length)
      return { problem: `${row.first} is for ${row.cells.Client}, not ${client}.` }
    return [{ ...press(`Actions for ${row.label}`, ["Open"]), of: "record" }]
  })
}

/** Presses a button the page has only while there's something left. */
const pageButton = (path: RegExp, label: string, next: PlanStep) =>
  onPage(label.replace("…", ""), path, async (live) => {
    if (!(await live.wait(() => Boolean(entry(live, label)), 2_000)))
      return { problem: `${heading()} has nothing left for that.` }
    return [press(label), next]
  })

// The payments list has no row menu, so a payment is opened by its date's link.

type PaymentRow = {
  link: HTMLAnchorElement
  date: string
  kind: string
  amount: string
  from: string
  method: string
  reversed: boolean
  left: boolean
}

function paymentRows(): PaymentRow[] {
  return [...document.querySelectorAll("table.nx-table tbody tr")].flatMap((row) => {
    const cells = [...row.querySelectorAll("td")]
    const link = row.querySelector<HTMLAnchorElement>("a[aria-label]")
    const [, date, kind, amount, from] =
      /^(.+?, \d{4}), (payment|refund|reversal) of (.+) from (.+)$/.exec(link?.getAttribute("aria-label") ?? "") ?? []
    if (!link || !date) return []
    return [
      {
        link,
        date,
        kind,
        amount,
        from,
        method: cells[2]?.textContent?.trim() ?? "",
        reversed: cells[3]?.textContent?.trim() === "Reversed",
        left: !cells[5]?.hasAttribute("data-empty"),
      },
    ]
  })
}

/** The digits of an amount as a list shows it. */
const shownAmount = (amount: string) => Number(amount.replace(/[^\d.]/g, ""))

function openPayment(said: Said, wanted: (row: PaymentRow) => boolean): PlanStep {
  return later("Find payment", async (live) => {
    if (live.path() !== PAYMENTS.path) {
      const opened = await live.act([
        { ref: "Commands", action: "setOpen", args: [true] },
        { ref: "Search commands", action: "run", args: [PAYMENTS.title] },
      ])
      if (!opened) return { problem: "I couldn't open Payments." }
    }
    const date = said.date && formatDay(said.date)
    const search = [said.client, date, said.reference].filter(Boolean).join(" ")
    if (!(await showList(live, PAYMENTS, "all", search))) return { problem: "I couldn't load Payments. Ask again." }
    let found = paymentRows().filter(
      (row) =>
        wanted(row) &&
        (!date || row.date === date) &&
        (said.amount === undefined || shownAmount(row.amount) === said.amount) &&
        (!said.reference || row.method.toLowerCase().includes(said.reference.toLowerCase())),
    )
    if (said.client) {
      const named = byName(
        found.map((row, index) => ({ label: String(index), first: row.from, cells: {} })),
        said.client,
        (row) => row.first,
      )
      found = named.map((row) => found[Number(row.label)])
    }
    const more = Boolean(document.querySelector('[aria-label="Payments pages"]'))
    if (more) return { problem: "There are too many to be sure which payment you mean. Say its client and date." }
    if (!found.length) return { problem: "I couldn't find a payment like that." }
    if (found.length > 1) {
      const names = found.slice(0, 5).map((row) => `${row.amount} from ${row.from} on ${row.date}`)
      return { problem: `More than one payment matches: ${names.join("; ")}. Say which one.` }
    }
    found[0].link.click()
    if (!(await live.wait(() => on(live, PAYMENT_PAGE)))) return { problem: "I couldn't open the payment." }
    return []
  })
}

// Refunding.

function refundDialog(said: { amount?: number }, details: Details) {
  return later("Refund", async (live) => {
    const ready = () => Boolean(asking(live, "Record refund") && entry(live, "Date refunded"))
    if (!(await live.wait(ready))) return { problem: "I couldn't start the refund." }
    const button = dialog()?.querySelector("button[type=submit]")?.getAttribute("data-agent-confirm") ?? ""
    const [, left, currency] = /refund of (\S+) ([A-Z]{3}) from/.exec(button) ?? []
    if (!currency) return stop(live, "I couldn't read the refund form.")
    const steps: PlanStep[] = []
    if (said.amount !== undefined) {
      const amount = written(said.amount)
      const wrong = amountProblem(amount, currency)
      if (wrong) return stop(live, `${amount} ${currency} can't be refunded. ${wrong}`)
      // The form starts with all that's left.
      if (toMinor(amount, currency) > toMinor(left, currency))
        return stop(live, `${amount} ${currency} is more than the ${left} left.`)
      steps.push(set("Amount", amount))
    }
    const rest = detailSteps(live, details, "Date refunded", "Refund notes")
    if (isProblem(rest)) return stop(live, rest.problem)
    return [...steps, ...rest, confirm("Record refund")]
  })
}

// Applying credit.

function applyDialog(number: string | undefined, amount: number | undefined) {
  return later("Apply credit", async (live) => {
    const lines = () =>
      [...(dialog()?.querySelectorAll(".nx-allocations li") ?? [])].map((line) => ({
        number: line.querySelector("strong")!.textContent!.trim(),
        input: line.querySelector("input")!,
      }))
    const none = () => dialog()?.textContent?.includes("no open invoices")
    if (!(await live.wait(() => Boolean(dialog() && (none() || (lines().length && asking(live, "Apply credit")))))))
      return stop(live, "I couldn't start applying the credit.")
    if (none()) return stop(live, "That client has no open invoices in the credit's currency.")
    const all = lines()
    let meant = number ? all.filter((line) => isNumber(line.number, number)) : []
    if (number && meant.length !== 1)
      return stop(live, `The credit can't go to ${number}: it isn't among the client's open invoices in its currency.`)
    if (!number && amount !== undefined) {
      if (all.length !== 1) return stop(live, "Say which invoice the amount is for.")
      meant = all
    }
    const steps: PlanStep[] = []
    // With an invoice named, nothing else gets any. Without, the page's own choice stands.
    if (meant.length) {
      const [line] = meant
      const value = amount === undefined ? line.input.value : written(amount)
      if (!value) return stop(live, `There's nothing to put on ${line.number}.`)
      steps.push(
        ...all.filter((other) => other !== line && other.input.value).map((other) => set(`Amount for ${other.number}`, "")),
        set(`Amount for ${line.number}`, value),
      )
    }
    steps.push(
      later("Check", async (live) => {
        const over = dialog()?.querySelector(".nx-summary[data-over]")?.textContent?.trim()
        const wrong = dialog()?.querySelector('[aria-invalid="true"]')
        if (over || wrong) return stop(live, over ? `${over}.` : "That amount is more than can be applied.")
        return [confirm("Apply credit")]
      }),
    )
    return steps
  })
}

/** The invoice page's own way to apply credit: one button, or a menu when there are several. */
const fromInvoice = (said: Said) =>
  onPage("Apply credit", INVOICE_PAGE, async (live) => {
    const found = () => entry(live, "Apply credit")
    const number = heading().replace(/^Invoice /, "")
    if (!(await live.wait(() => Boolean(found()), 2_000)))
      return { problem: `There's no credit to apply to ${number}.` }
    if (String((found() as { component?: unknown }).component) === "menu") {
      // A menu lists its choices only while it's open.
      const shown = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent!.trim())
      await live.act([{ ref: "Apply credit", action: "setOpen", args: [true] }])
      await live.wait(() => shown().length > 0, 2_000)
      const sources = shown().flatMap((label) => {
        const [, left, from] = /^(.+?) from (.+)$/.exec(label) ?? []
        return from ? [{ left, from, label }] : []
      })
      await live.act([{ ref: "Apply credit", action: "setOpen", args: [false] }])
      const source = oneSource(sources, said)
      if (isProblem(source)) return source
      return [press("Apply credit", [source.label]), applyDialog(number, said.amount)]
    }
    return [
      press("Apply credit"),
      later("Source", async (live) => {
        const words = () => dialog()?.textContent?.match(/(\S+) left from (.+?)\./)
        if (!(await live.wait(() => Boolean(words())))) return stop(live, "I couldn't start applying the credit.")
        const [, left, from] = words()!
        const source = oneSource([{ left, from }], said)
        return isProblem(source) ? stop(live, source.problem) : [applyDialog(number, said.amount)]
      }),
    ]
  })

// Reversing.

const reverseDialog = later("Reverse", async (live) => {
  const button = () => ["Reverse payment", "Reverse refund"].find((name) => asking(live, name))
  const blocked = () => dialog()?.textContent?.includes("Reverse the refund first")
  if (!(await live.wait(() => Boolean(button() || blocked())))) return stop(live, "I couldn't start reversing it.")
  if (blocked()) return stop(live, "Part of that payment was refunded. Reverse the refund, then the payment.")
  return [confirm(button()!)]
})

const reverseOnPage = onPage("Reverse", PAYMENT_PAGE, async (live) => {
  if (!(await live.wait(() => Boolean(entry(live, "Reverse…")), 2_000))) {
    return {
      problem: document.querySelector("main")?.textContent?.includes("belongs to its sales receipt")
        ? "That payment belongs to its sales receipt. To take it back, void the receipt."
        : "That has already been reversed.",
    }
  }
  return [press("Reverse…"), reverseDialog]
})

const reverseOnInvoice = (said: Said) =>
  onPage("Reverse", INVOICE_PAGE, async (live) => {
    const buttons = () =>
      [...document.querySelectorAll('section.nx-payments button[aria-label^="Reverse payment of "]')].map((button) => {
        const label = button.getAttribute("aria-label")!
        const [, amount, date] = /of (\S+) [A-Z]{3} on (.+)$/.exec(label)!
        return { label, amount: Number(amount), date }
      })
    await live.wait(() => buttons().length > 0, 2_000)
    const found = buttons().filter(
      (button) =>
        (said.amount === undefined || button.amount === said.amount) &&
        (!said.date || button.date === formatDay(said.date)),
    )
    if (!found.length) return { problem: `${heading()} has no payment like that to reverse.` }
    if (found.length > 1) {
      const names = found.map((button) => button.label.replace("Reverse payment of ", "")).join("; ")
      return { problem: `More than one payment matches: ${names}. Say which one.` }
    }
    await live.wait(() => Boolean(entry(live, found[0].label)))
    return [press(found[0].label), reverseDialog]
  })

// The handlers.

function saidBy(args: Record<string, unknown>): Said {
  return {
    number: textArg(args, "invoice"),
    client: textArg(args, "client"),
    note: textArg(args, "credit_note"),
    date: textArg(args, "payment_date"),
    amount: numberArg(args, "amount"),
  }
}

/** Why the dates or the amount can't be used, noted for the person. */
function unusable(name: string, args: Record<string, unknown>, cursor: OnlineCursor) {
  const date = ["date", "payment_date"].map((key) => textArg(args, key)).find((value) => value && !isDate(value))
  if (date) cursor.notes.push(`${name}: “${date}” isn't a date.`)
  const amount = textArg(args, "amount")
  const bad = amount !== undefined && !(Number(amount) > 0)
  if (bad) cursor.notes.push(`${name}: the amount has to be more than zero.`)
  return Boolean(date) || bad
}

function moved(cursor: OnlineCursor, path: string) {
  cursor.path = path
  cursor.labels = []
}

/** Where the plan is, for a call that names nothing: the open page. */
const here = (label: string, missing: string, pages: [RegExp, () => PlanStep][]) =>
  later(label, async (live) => {
    const found = pages.find(([path]) => on(live, path))
    return found ? [found[1]()] : { problem: missing }
  })

export const paymentsHandlers: Handlers = {
  record_payment(args, cursor) {
    if (unusable("record_payment", args, cursor)) return []
    const { number, client, amount } = saidBy(args)
    const money = { amount, currency: textArg(args, "currency")?.toUpperCase(), keep: args.keep_extra === true }
    if (money.currency && !Intl.supportedValuesOf("currency").includes(money.currency)) {
      cursor.notes.push(`record_payment: “${money.currency}” isn't a currency code.`)
      return []
    }
    const details = detailsOf(args)
    if (number) {
      moved(cursor, "/invoices/:id")
      return [openInvoice(number, client, "record"), onInvoiceForm(money, details)]
    }
    moved(cursor, "/payments/:id")
    if (client) return [openFromList("client", { name: client }), fromClientPage(money, details)]
    return [
      here("Record payment", "Say which invoice or client the payment is for.", [
        [INVOICE_PAGE, () => onInvoiceForm(money, details)],
        [CLIENT_PAGE, () => fromClientPage(money, details)],
        [NEW_PAYMENT, () => onNewPayment(money, details)],
      ]),
    ]
  },

  refund_payment(args, cursor) {
    if (unusable("refund_payment", args, cursor)) return []
    const said = { ...saidBy(args), amount: undefined }
    const refund = refundDialog({ amount: numberArg(args, "amount") }, detailsOf(args))
    const onPayment = () => pageButton(PAYMENT_PAGE, "Refund…", refund)
    const onNote = () => pageButton(NOTE_PAGE, "Refund", refund)
    moved(cursor, "")
    if (said.note) return [openNote(said.note, said.client), onNote()]
    if (said.client)
      return [openFromList("client", { name: said.client }), fromClientCredit("Refund", said, refund)]
    if (said.date) return [openPayment(said, (row) => row.kind === "payment" && row.left), onPayment()]
    return [
      here("Refund", "Say which client, credit note or payment to refund.", [
        [NOTE_PAGE, onNote],
        [PAYMENT_PAGE, onPayment],
        [CLIENT_PAGE, () => fromClientCredit("Refund", said, refund)],
      ]),
    ]
  },

  apply_credit(args, cursor) {
    if (unusable("apply_credit", args, cursor)) return []
    const said = saidBy(args)
    const { number, client, note, date, amount } = said
    const apply = applyDialog(number && saidNumber(number), amount)
    const onPayment = () => pageButton(PAYMENT_PAGE, "Apply credit", apply)
    const onNote = () => pageButton(NOTE_PAGE, "Apply", apply)
    moved(cursor, "")
    if (number) return [openInvoice(number, client, "apply"), fromInvoice(said)]
    if (note) return [openNote(note, client), onNote()]
    if (client) return [openFromList("client", { name: client }), fromClientCredit("Apply", said, apply)]
    if (date) return [openPayment({ date }, (row) => row.kind === "payment" && row.left), onPayment()]
    return [
      here("Apply credit", "Say which invoice, client or credit note.", [
        [INVOICE_PAGE, () => fromInvoice(said)],
        [NOTE_PAGE, onNote],
        [PAYMENT_PAGE, onPayment],
        [CLIENT_PAGE, () => fromClientCredit("Apply", said, apply)],
      ]),
    ]
  },

  reverse_payment(args, cursor) {
    if (unusable("reverse_payment", args, cursor)) return []
    const said = { ...saidBy(args), reference: textArg(args, "reference") }
    const kind = textArg(args, "kind") === "refund" ? "refund" : "payment"
    moved(cursor, "")
    // A refund isn't listed on an invoice's payments with its own way back.
    if (said.number && kind === "payment")
      return [openInvoice(said.number, said.client, "reverse"), reverseOnInvoice(said)]
    if (said.client || said.date || said.reference || said.amount !== undefined)
      return [openPayment(said, (row) => row.kind === kind && !row.reversed), reverseOnPage]
    return [here("Reverse", "Say which payment to reverse.", [[PAYMENT_PAGE, () => reverseOnPage]])]
  },
}
