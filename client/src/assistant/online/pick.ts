// Helpers for the forms' own pickers and buttons, for items, stock, time and expenses. A picker is
// opened and its choices read off the page, so nothing is chosen that the person didn't name, and
// nothing new is made of a name that isn't there.

import type { Live, PlanStep, Resolved } from "../plan.ts"
import { byName, type Row } from "./find.ts"
import { later } from "./shared.ts"

type Entry = { ref?: unknown; label?: unknown; section?: unknown }

/** The control with this label on the page's form, not the sidebar timer's one of the same name. */
export function own(live: Live, label: string | RegExp): string | undefined {
  const found = (live.entries() as Entry[]).find(
    (entry) =>
      entry.section !== "Timer" &&
      typeof entry.label === "string" &&
      (typeof label === "string" ? entry.label === label : label.test(entry.label)),
  )
  return found && String(found.ref)
}

/** Waits for a control, and does one thing to it, or says what's missing. */
export function on(label: string | RegExp, action: string, args: (string | boolean)[] | undefined, missing?: string): PlanStep {
  return later(String(label), async (live) => {
    if (!(await live.wait(() => Boolean(own(live, label)), 2_000)))
      return { problem: missing ?? "I couldn't find that field on the page." }
    return [{ ref: own(live, label)!, action, ...(args ? { args } : {}) }]
  })
}

export const fill = (label: string | RegExp, value: string | undefined, missing?: string): PlanStep[] =>
  value === undefined ? [] : [on(label, "setValue", [value], missing)]

export const check = (label: string, value: boolean | undefined, missing?: string): PlanStep[] =>
  value === undefined ? [] : [on(label, "setChecked", [value], missing)]

export const tap = (label: string) => on(label, "press", undefined)

type Option = { value: string; label: string; detail: string }

function options(typed: string): Option[] {
  return [...document.querySelectorAll('[role="option"]')].flatMap((element) => {
    const value = element.id.split("-option-").slice(1).join("-option-")
    const shown = element.cloneNode(true) as HTMLElement
    const detail = shown.querySelector(".nx-muted")?.textContent?.trim() ?? ""
    shown.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
    const label = shown.textContent?.trim() ?? ""
    // What a picker offers to make out of the words typed, and a select's "nothing chosen".
    if (!value || value === "-" || (typed && value === typed && label === typed)) return []
    return [{ value, label, detail }]
  })
}

const asRow = (option: Option): Row => ({
  label: option.label,
  first: option.value,
  cells: { detail: option.detail },
})

const named = (rows: Row[], said: string) => byName(rows, said, (row) => row.label)

export type Choice = {
  /** What it is, for messages: "project". */
  what: string
  said?: string
  /** For a project, the client it was said to be for. */
  detail?: string
  /** Choose by the option's value, as with a currency's code. */
  byValue?: boolean
  /** Asked when nothing was said: the only choice is taken, or this is the question. */
  ask?: string
  /** Run before stopping, such as closing the dialog the picker is in. */
  cancel?: (live: Live) => Promise<unknown>
}

/** Opens the picker labelled `label` and chooses what was said, or stops the plan. */
export function choose(label: string, { what, said, detail, byValue, ask, cancel }: Choice): PlanStep {
  return later(`Choose ${what}`, async (live): Promise<Resolved> => {
    const stop = async (problem: string, ref?: string) => {
      if (ref) await live.act([{ ref, action: "setOpen", args: [false] }])
      await cancel?.(live)
      return { problem }
    }
    if (!(await live.wait(() => Boolean(own(live, label)), 2_000)))
      return stop(`I couldn't find where to choose the ${what}.`)
    const ref = own(live, label)!
    await live.act([{ ref, action: "setOpen", args: [true] }])
    await live.wait(() => options("").length > 0, 1_000)
    let all = options("")
    const match = (found: Option[]) => {
      let rows = found.map(asRow)
      if (byValue) return rows.filter((row) => row.first.toLowerCase() === said!.toLowerCase())
      if (said) rows = named(rows, said)
      if (detail) rows = byName(rows, detail, (row) => row.cells.detail)
      return rows
    }
    let rows = said || detail ? match(all) : all.map(asRow)
    // A long list shows only its first ones until it's searched.
    const word = said?.split(/\s+/).sort((a, b) => b.length - a.length)[0]
    if (!rows.length && word) {
      await live.act([{ ref, action: "setQuery", args: [word] }])
      await live.wait(() => options(word).some((option) => option.label.toLowerCase().includes(word.toLowerCase())), 500)
      all = options(word)
      rows = match(all)
    }
    const wanted = [said, detail].filter(Boolean).join(" for ")
    if (!rows.length) {
      if (!wanted) return stop(`There's no ${what} to choose yet. Add one first.`, ref)
      return stop(`I couldn't find a ${what} called “${wanted}”.`, ref)
    }
    if (rows.length > 1) {
      const names = rows.slice(0, 8).map((row) => (row.cells.detail && !byValue ? `${row.label} (${row.cells.detail})` : row.label))
      const list = `${names.join(", ")}${rows.length > 8 ? ", …" : ""}`
      return stop(wanted ? `More than one ${what} matches “${wanted}”: ${list}. Say which one.` : `${ask ?? `Say which ${what}`}: ${list}.`, ref)
    }
    return [
      { ref, action: "setValue", args: [rows[0].first] },
      { ref, action: "setOpen", args: [false] },
    ]
  })
}

const complaints = '.nx-errors li, [data-slot="field-error"], .nx-stock-problem, .nx-dialog-problem, .nx-problem-text p'

/** After a save: waits for `done`, or says what the form refused. */
export const saved = (label: string, done: (live: Live) => boolean): PlanStep =>
  later(label, async (live) => {
    if (await live.wait(() => done(live), 3_000)) return []
    const said = [...document.querySelectorAll(complaints)]
      .map((element) => element.textContent?.trim())
      .filter(Boolean)
    return { problem: said.length ? [...new Set(said)].join(" ") : "It couldn't be saved." }
  }, { checks: true })

export const noDialog = () => !document.querySelector('[role="dialog"], [role="alertdialog"]')

/** Zero or more, written as a plain number, "1,200" and "$5" included. */
export function amount(value: string | undefined): string | undefined | null {
  if (value === undefined) return undefined
  const cleaned = value.replace(/[\s,$€£¥₹]/g, "")
  return /^(\d+(\.\d*)?|\.\d+)$/.test(cleaned) ? cleaned : null
}
