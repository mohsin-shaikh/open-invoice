// Business details and taxes: set_business_details, add_tax and archive_tax. Only the Business and
// Taxes pages: nothing here goes near numbering, modules, files, import or the assistant.

import { COUNTRY_PACKS } from "@open-invoice/shared"
import type { Live, PlanStep, Resolved } from "../plan.ts"
import { command, dialog, follow, has, later, press, set, textArg, type Handlers } from "./shared.ts"

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim()

// The business page's text fields, by their labels.
const FIELDS: [key: string, labels: string[]][] = [
  ["name", ["Business name"]],
  ["legal_name", ["Legal name"]],
  ["tax_id", COUNTRY_PACKS.map((pack) => pack.tax_id_label)],
  ["email", ["Email"]],
  ["phone", ["Phone"]],
  ["website", ["Website"]],
  ["address_line1", ["Address line 1"]],
  ["address_line2", ["Address line 2"]],
  ["city", ["City"]],
  ["postal_code", [...COUNTRY_PACKS.map((pack) => pack.postal_label), "Postal code"]],
]
const STATE_LABELS = [...COUNTRY_PACKS.map((pack) => pack.state_label), "State or province"]

/** Gets to the Business page or the Taxes page. */
function toSettings(taxes: boolean): PlanStep {
  return later(taxes ? "Taxes" : "Business", async (live): Promise<Resolved> => {
    const path = live.path()
    if (taxes ? path === "/settings/taxes" : path === "/settings" || path === "/settings/business") return []
    return [...command("Settings"), ...(taxes ? [follow("Taxes", "/settings/taxes")] : [])]
  })
}

const business = (args: Record<string, unknown>) => {
  const said = FIELDS.flatMap(([key, labels]) => {
    const value = textArg(args, key)
    return value === undefined ? [] : [{ value, labels }]
  })
  const state = textArg(args, "state")
  return later("Business details", async (live) => {
    if (!(await live.wait(() => has(live, "Business name")))) return { problem: "I couldn't open your business details." }
    const steps: PlanStep[] = []
    // The state is checked first, so a state that isn't one leaves the form alone.
    if (state !== undefined) {
      const label = STATE_LABELS.find((candidate) => has(live, candidate))
      if (!label) return { problem: "This address has no state." }
      // Where the country has states it's a list of them, and otherwise a text field.
      const listed = live.entries().find((entry) => entry.label === label)?.component === "select"
      const options = listed ? (COUNTRY_PACKS.find((pack) => pack.state_label === label)?.states ?? []) : []
      const found = options.find((item) => fold(item.label) === fold(state) || fold(item.value) === fold(state))
      if (listed && !found) return { problem: `I don't know the state “${state}”.`, said: true }
      steps.push(set(label, found?.value ?? state))
    }
    for (const { value, labels } of said) {
      const label = labels.find((candidate) => has(live, candidate))
      if (!label) return { problem: `The business page has no ${labels[0]}.` }
      steps.push(set(label, value))
    }
    return [
      ...steps,
      press("Save"),
      later("Saved", async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        const why = document.querySelector("main .nx-errors ul")?.textContent?.trim()
        return why ? { problem: `It couldn't be saved. ${why}` } : []
      }, { checks: true }),
    ]
  })
}

const list = (title: "Taxes" | "Rates") => document.querySelector(`main section[aria-label="${title}"]`)

/** The names on a list that aren't archived, as their Archive buttons have them. */
function names(kind: "tax" | "rate") {
  const prefix = `Archive ${kind} `
  const section = list(kind === "tax" ? "Taxes" : "Rates")
  return [...(section?.querySelectorAll(`button[aria-label^="${prefix}"]`) ?? [])].map((button) =>
    button.getAttribute("aria-label")!.slice(prefix.length),
  )
}

const taxesShown = (live: Live) => live.wait(() => Boolean(list("Taxes") && list("Rates")))

function addTax(name: string, rate: string, jurisdiction: string | undefined): PlanStep {
  return later(`Add tax ${name}`, async (live) => {
    if (!(await taxesShown(live))) return { problem: "I couldn't open the taxes." }
    if ([...names("tax"), ...names("rate")].some((found) => fold(found) === fold(name)))
      return { problem: `There's already a tax or rate called “${name}”.`, said: true }
    // "Add rate" also makes the tax that charges it.
    return [
      press("Add rate"),
      later("New rate", async (live) =>
        (await live.wait(() => has(live, "Percent")))
          ? [
              set("Rate name", name),
              set("Percent", rate),
              ...(jurisdiction ? [set("Jurisdiction", jurisdiction)] : []),
              press("Save"),
              later("Saved", async (live) => {
                const why = () =>
                  [...(dialog()?.querySelectorAll('[role="alert"], .nx-field-problem, .nx-problem, [data-slot="field-error"]') ?? [])]
                    .map((found) => found.textContent?.trim())
                    .filter(Boolean)
                await live.wait(() => !dialog() || why().length > 0)
                if (!dialog()) return []
                const problem = `It couldn't be saved. ${[...new Set(why())].join(" ")}`.trim()
                await live.act([press("Cancel")])
                // Gone, so the message doesn't call it a form left open.
                await live.wait(() => !dialog())
                return { problem }
              }, { checks: true }),
            ]
          : { problem: "I couldn't start a new tax." },
      ),
    ]
  })
}

function archiveTax(said: string, kind: "tax" | "rate"): PlanStep {
  return later(`Archive ${kind} ${said}`, async (live) => {
    if (!(await taxesShown(live))) return { problem: "I couldn't open the taxes." }
    const all = names(kind)
    let found = all.filter((name) => fold(name) === fold(said))
    if (!found.length) {
      const words = (text: string) => fold(text).split(" ")
      found = all.filter((name) => words(said).every((word) => words(name).includes(word)))
    }
    if (!found.length) return { problem: `There's no ${kind} in use called “${said}”.`, said: true }
    if (found.length > 1)
      return { problem: `More than one ${kind} matches “${said}”: ${found.join(", ")}. Say which one.`, said: true }
    return [press(`Archive ${kind} ${found[0]}`)]
  })
}

export const settingsHandlers: Handlers = {
  set_business_details(args, cursor) {
    if (![...FIELDS.map(([key]) => key), "state"].some((key) => textArg(args, key) !== undefined)) {
      cursor.notes.push("set_business_details: say what to change.")
      return []
    }
    cursor.path = ""
    cursor.labels = []
    return [toSettings(false), business(args)]
  },

  add_tax(args, cursor) {
    const name = textArg(args, "name")
    const rate = textArg(args, "rate")?.replace(/\s*%$/, "")
    const jurisdiction = textArg(args, "jurisdiction")
    if (!name || !rate) {
      cursor.notes.push("add_tax: say the tax's name and its percentage.")
      return []
    }
    cursor.path = ""
    cursor.labels = []
    return [toSettings(true), addTax(name, rate, jurisdiction)]
  },

  archive_tax(args, cursor) {
    const name = textArg(args, "name")
    if (!name) {
      cursor.notes.push("archive_tax: say which tax.")
      return []
    }
    cursor.path = ""
    cursor.labels = []
    return [toSettings(true), archiveTax(name, args.kind === "rate" ? "rate" : "tax")]
  },
}
