// Clients and suppliers: add_contact, update_contact and archive_contact, on the pages' own form
// and row menus. See docs/phase-10.md.

import { findCountryPack } from "@open-invoice/shared"
import { lowerFirst } from "../../core/fields/address.ts"
import { COUNTRIES } from "../../core/fields/places.ts"
import { isDate } from "../../db/repos/common.ts"
import { findTax, type Live, type PlanStep, type Resolved, type StepArg } from "../plan.ts"
import { byName, findRows, isProblem, LISTS, theOne } from "./find.ts"
import { goToPage, openFromList } from "./navigate.ts"
import {
  command,
  entry,
  flag,
  heading,
  later,
  moduleOff,
  pick,
  press,
  set,
  textArg,
  type Handlers,
  type OnlineCursor,
} from "./shared.ts"

type Role = "client" | "supplier"
type Args = Record<string, unknown>
type Problem = { problem: string }

const TITLE = { client: "Client", supplier: "Supplier" }
const PATH = { client: "clients", supplier: "suppliers" }

const roleOf = (args: Args): Role => (textArg(args, "role") === "supplier" ? "supplier" : "client")

const stateIn = (states: readonly { value: string; label: string }[], said: string) => {
  const lower = said.toLowerCase()
  return states.find((found) => found.value.toLowerCase() === lower || found.label.toLowerCase() === lower)
}

/** A state of the countries whose states the app lists, for the exemptions' own list. */
const anyState = (said: string) =>
  ["US", "IN", "CA", "AU"].flatMap((code) => {
    const found = stateIn(findCountryPack(code)?.states ?? [], said)
    return found ? [found] : []
  })

const country = (said: string) => {
  const lower = said.toLowerCase()
  return COUNTRIES.find((found) => found.value.toLowerCase() === lower || found.label.toLowerCase() === lower)
}

const ADDRESS = ["line1", "line2", "city", "state", "postal_code", "country"]
const has = (args: Args, keys: string[]) => keys.some((key) => args[key] !== undefined)
const addressKeys = (kind: string) => ADDRESS.map((part) => `${kind}_${part}`)
const CONTACT = ["contact_name", "contact_role", "contact_email", "contact_phone", "contact_primary", "contact_new_name"]
const EXEMPTION = ["exemption_state", "exemption_certificate", "exemption_expires"]

/** What can't be used whatever the page holds, so nothing is opened for it. */
function unusable(args: Args, role: Role): string | undefined {
  if (has(args, addressKeys("shipping")) && role === "supplier") return "a supplier has no ship-to address."
  if (role === "supplier" && has(args, ["terms_days", "default_tax", ...EXEMPTION]))
    return "payment terms, default tax and exemptions are only for clients."
  if (role === "client" && args.contractor !== undefined) return "only a supplier can be a 1099 contractor."
  const currency = textArg(args, "currency")
  if (currency && !Intl.supportedValuesOf("currency").includes(currency.toUpperCase()))
    return `“${currency}” isn't a currency code.`
  for (const kind of ["billing", "shipping"]) {
    const said = textArg(args, `${kind}_country`)
    if (said && !country(said)) return `“${said}” isn't a country I know.`
  }
  const terms = textArg(args, "terms_days")
  if (terms && !/^\d{1,4}$/.test(terms)) return "payment terms have to be a whole number of days."
  const expires = textArg(args, "exemption_expires")
  if (expires && !isDate(expires)) return `“${expires}” isn't a date.`
  for (const key of ["email", "contact_email"]) {
    const email = textArg(args, key)
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) return `“${email}” isn't an email address.`
  }
  if (has(args, CONTACT) && !textArg(args, "contact_name")) return "say the contact person's name."
  if (has(args, EXEMPTION) && !textArg(args, "exemption_state")) return "say which state the exemption is for."
}

const check = (label: string, on: boolean): PlanStep => ({ ref: label, action: "setChecked", args: [on] })

function addressSteps(args: Args, kind: "billing" | "shipping"): PlanStep[] {
  if (!has(args, addressKeys(kind))) return []
  const prefix = kind === "billing" ? "Billing" : "Ship-to"
  const label = (text: string) => `${prefix} ${lowerFirst(text)}`
  const arg = (part: string) => textArg(args, `${kind}_${part}`)
  const steps: PlanStep[] = []
  if (kind === "shipping") steps.push(check("Ship to the billing address", false))
  const chosen = arg("country")
  // The country decides what the state and postal code are called.
  if (chosen) steps.push(...pick(label("Country"), country(chosen)!.label))
  steps.push(
    later("Address", async (live) => {
      const pack = findCountryPack(String(entry(live, label("Country"))?.value ?? ""))
      const fields: PlanStep[] = []
      if (arg("line1")) fields.push(set(label("Address line 1"), arg("line1")!))
      if (arg("line2")) fields.push(set(label("Address line 2"), arg("line2")!))
      if (arg("city")) fields.push(set(label("City"), arg("city")!))
      if (arg("postal_code")) fields.push(set(label(pack?.postal_label ?? "Postal code"), arg("postal_code")!))
      const state = arg("state")
      if (state) {
        const field = label(pack?.state_label ?? "State or province")
        if (!pack) fields.push(set(field, state))
        else {
          // A long list isn't all in the snapshot, so the state is looked up where the page gets it.
          const found = stateIn(pack.states, state)
          if (!found) return { problem: `There's no ${lowerFirst(pack.state_label)} “${state}”.` }
          fields.push(set(field, found.label))
        }
      }
      return fields
    }),
  )
  return steps
}

/** The number of the contact row named, among those on the form. */
function contactRows(live: Live) {
  return live.entries().flatMap((found) => {
    const n = /^Contact (\d+) name$/.exec(String(found.label))?.[1]
    return n ? [{ n: Number(n), name: String(found.value ?? "").trim() }] : []
  })
}

function contactSteps(args: Args, adding: boolean): PlanStep[] {
  const name = textArg(args, "contact_name")
  if (!name) return []
  const action = adding ? "add" : textArg(args, "contact_action")
  return [
    later(`Contact ${name}`, async (live) => {
      const rows = contactRows(live)
      const found = byName(
        rows.map((row) => ({ label: String(row.n), first: row.name, cells: {} })),
        name,
        (row) => row.first,
      )
      const steps: PlanStep[] = []
      let n: number
      if (action === "add") {
        n = rows.length + 1
        steps.push(press("Add contact"), set(`Contact ${n} name`, name))
      } else {
        if (found.length > 1) return { problem: `More than one contact is “${name}”. Change it on the page.` }
        if (!found.length)
          return { problem: `There's no contact called “${name}”. To add them, say to add a contact.` }
        n = Number(found[0].label)
        const renamed = textArg(args, "contact_new_name")
        if (renamed) steps.push(set(`Contact ${n} name`, renamed))
      }
      for (const [key, field] of [
        ["contact_role", "role"],
        ["contact_email", "email"],
        ["contact_phone", "phone"],
      ]) {
        const value = textArg(args, key)
        if (value) steps.push(set(`Contact ${n} ${field}`, value))
      }
      // With one contact, that one is the primary.
      if (flag(args.contact_primary) && (action === "add" ? rows.length : rows.length - 1)) {
        steps.push(
          later("Primary contact", async (live) => {
            const wanted = textArg(args, "contact_new_name") ?? (action === "add" ? name : found[0].first)
            const items = entry(live, "Primary contact")?.items?.filter((item) => item.label === wanted) ?? []
            return items.length === 1
              ? [set("Primary contact", items[0].value)]
              : { problem: `I couldn't make ${wanted} the primary contact.` }
          }),
        )
      }
      return steps
    }),
  ]
}

function exemptionSteps(args: Args): PlanStep[] {
  const state = textArg(args, "exemption_state")
  if (!state) return []
  return [
    later(`Exemption ${state}`, async (live) => {
      const rows = () =>
        live.entries().filter((found) => /^Exemption \d+ state$/.test(String(found.label)))
      const known = anyState(state)
      const codes = [state.toUpperCase(), ...known.map((found) => found.value)]
      const existing = rows().filter((row) => codes.includes(String(row.value)))
      if (existing.length > 1) return { problem: `There's more than one exemption for ${state}.` }
      const steps: PlanStep[] = []
      let label = existing[0] && String(existing[0].label)
      if (!label) {
        label = `Exemption ${rows().length + 1} state`
        steps.push(press("Add exemption"), set(label, known[0]?.label ?? state))
      }
      const n = /\d+/.exec(label)![0]
      const certificate = textArg(args, "exemption_certificate")
      const expires = textArg(args, "exemption_expires")
      if (certificate) steps.push(set(`Exemption ${n} certificate number`, certificate))
      if (expires) steps.push(set(`Exemption ${n} expiry date`, expires))
      return steps
    }),
  ]
}

/** Every field said, on the client or supplier form that's open. */
function fill(args: Args, role: Role, adding: boolean): PlanStep[] {
  const title = TITLE[role]
  const steps: PlanStep[] = []
  const field = (label: string, value: StepArg | undefined) => {
    if (value !== undefined) steps.push(set(label, value))
  }
  field(`${title} name`, textArg(args, adding ? "name" : "new_name"))
  field(`${title} email`, textArg(args, "email"))
  field(`${title} phone`, textArg(args, "phone"))
  field("Tax ID", textArg(args, "tax_id"))
  const also = flag(args.also_other)
  if (also !== undefined) steps.push(check(`Also a ${role === "client" ? "supplier" : "client"}`, also))
  const currency = textArg(args, "currency")?.toUpperCase()
  if (currency) steps.push(...pick("Currency", currency))
  field("Payment terms (days)", textArg(args, "terms_days"))
  const tax = textArg(args, "default_tax")
  if (tax) {
    steps.push(
      later("Default tax", async (live) => {
        if (/^(none|no default)$/i.test(tax)) return [set("Default tax", "-")]
        const found = findTax(tax, (entry(live, "Default tax")?.items ?? []).filter((item) => item.value !== "-"))
        return "problem" in found ? found : [set("Default tax", found.value)]
      }),
    )
  }
  field("Notes", textArg(args, "notes"))
  const contractor = flag(args.contractor)
  if (contractor !== undefined) steps.push(check("1099 contractor", contractor))
  return [...steps, ...addressSteps(args, "billing"), ...addressSteps(args, "shipping"), ...contactSteps(args, adding), ...exemptionSteps(args)]
}

/** Saves, and says what the form wouldn't take. */
function save(role: Role): PlanStep[] {
  const saved = new RegExp(`^/${PATH[role]}/(?!new$)[^/]+$`)
  return [
    press("Save"),
    later("Saved", async (live) => {
      if (await live.wait(() => saved.test(live.path()))) return []
      const wrong = [...document.querySelectorAll('main form a[href^="#"], main form [data-invalid] [role="alert"]')]
        .map((found) => found.textContent?.trim())
        .filter(Boolean)
      return { problem: `It wasn't saved. ${wrong.join(" ")}`.trim() }
    }, { checks: true }),
  ]
}

const form = (label: string, path: RegExp, role: Role, steps: () => PlanStep[]) =>
  later(label, async (live): Promise<Resolved> => {
    const ready = () => path.test(live.path()) && Boolean(entry(live, `${TITLE[role]} name`))
    return (await live.wait(ready, 5_000)) ? steps() : { problem: `I couldn't open the ${role}'s form.` }
  })

/** The suppliers are only there while Stock is on. */
const needsStock = (role: Role, steps: PlanStep[]): PlanStep[] =>
  role === "client"
    ? steps
    : [later("Suppliers", async (live) => (await moduleOff(live, "stock")) ?? steps)]

/** The open client or supplier, when no name was said. */
const openOne = (role: Role, next: (path: string) => PlanStep[]) =>
  later(`This ${role}`, async (live) => {
    const match = new RegExp(`^/${PATH[role]}/(?!new$)[^/]+(/edit)?$`).exec(live.path())
    return match && heading() ? next(live.path()) : { problem: `Say which ${role}, or open them first.` }
  })

function moved(cursor: OnlineCursor, role: Role) {
  cursor.path = `/${PATH[role]}/:id`
  cursor.labels = []
  if (role === "client") cursor.changedClient = true
}

/** Archives or restores the one named, looking only among those it can be done to. */
function fromList(role: Role, name: string, archive: boolean): PlanStep {
  const what = archive ? "Archive" : "Restore"
  return later(`${what} ${name}`, async (live) => {
    if (role === "supplier") {
      const off = await moduleOff(live, "stock")
      if (off) return off
    }
    const list = LISTS[role]
    if (role === "supplier" && live.path() !== list.path) {
      const go = goToPage("suppliers", { path: live.path(), labels: [] } as unknown as OnlineCursor)
      return [...go, fromList(role, name, archive)]
    }
    const search = async (filter: string): Promise<ReturnType<typeof theOne> | Problem> => {
      const found = await findRows(live, { ...list, filters: [filter] }, name, () => true)
      if (isProblem(found)) return found
      const rows = byName(found.rows, name, (row) => row.label)
      return rows.length || found.more ? theOne({ rows, more: found.more }, role, name) : { problem: "" }
    }
    const row = await search(archive ? "active" : "archived")
    if (!isProblem(row)) return [{ ...press(`Actions for ${row.label}`, [what]), of: role === "client" ? undefined : "record" }]
    if (row.problem) return row
    const other = await search(archive ? "archived" : "active")
    if (isProblem(other)) return { problem: other.problem || `I couldn't find a ${role} for “${name}”.` }
    return { problem: `${other.label} is ${archive ? "already archived" : "not archived"}.` }
  })
}

export const contactsHandlers: Handlers = {
  add_contact(args, cursor) {
    const role = roleOf(args)
    const wrong = textArg(args, "name") ? unusable(args, role) : "say their name."
    if (wrong) {
      cursor.notes.push(`add_contact: ${wrong}`)
      return []
    }
    const open =
      role === "client"
        ? [...goToPage("clients", cursor), press("New client")]
        : command("Add supplier")
    moved(cursor, role)
    return needsStock(role, [
      ...open,
      form(`New ${role}`, new RegExp(`^/${PATH[role]}/new$`), role, () => [...fill(args, role, true), ...save(role)]),
    ])
  },

  update_contact(args, cursor) {
    const role = roleOf(args)
    const name = textArg(args, "name")
    const nothing = Object.keys(args).every((key) => ["role", "name", "contact_action"].includes(key))
    const wrong = nothing ? "say what to change." : unusable(args, role)
    if (wrong) {
      cursor.notes.push(`update_contact: ${wrong}`)
      return []
    }
    moved(cursor, role)
    const edit = form(`Edit ${role}`, new RegExp(`^/${PATH[role]}/[^/]+/edit$`), role, () => [
      ...fill(args, role, false),
      ...save(role),
    ])
    if (name) return [openFromList(role, { name }, { action: "Edit" }), edit]
    return [openOne(role, (path) => (path.endsWith("/edit") ? [edit] : [press("Edit"), edit]))]
  },

  archive_contact(args, cursor) {
    const role = roleOf(args)
    const name = textArg(args, "name")
    const archive = textArg(args, "action") !== "restore"
    moved(cursor, role)
    cursor.path = `/${PATH[role]}`
    if (name) return [fromList(role, name, archive)]
    const what = archive ? "Archive" : "Restore"
    return [
      openOne(role, () => [
        later(what, async (live) =>
          (await live.wait(() => Boolean(entry(live, what)), 1_000))
            ? [press(what)]
            : { problem: `${heading()} is ${archive ? "already archived" : "not archived"}.` },
        ),
      ]),
    ]
  },
}
