// Follows what the invoice page's entry really imports: a client must not be sent the app, its database or
// ui-sdk. A type-only import is erased from the build, so it isn't followed.

import { expect, test } from "vitest"

const sources = import.meta.glob(["../**/*.{ts,tsx}", "../../../packages/shared/src/**/*.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

// By their paths from the root of the repo.
const pathOf = (from: string, to: string) => new URL(to, `file:///${from}`).pathname.slice(1)
const files = new Map(
  Object.entries(sources).map(([key, text]) => [pathOf("client/src/invoicePage/x", key), text]),
)

const IMPORT =
  /^[ \t]*(?:import|export)(?![\w$])(?!\s+type\s)(?:[^"'`;=()]*?\bfrom)?\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm

function reached(entry: string) {
  const seen = new Set<string>()
  const outside = new Set<string>()
  const visit = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    for (const [, fixed, asked] of (files.get(path) ?? "").matchAll(IMPORT)) {
      const name = fixed ?? asked
      if (name === "@open-invoice/shared") visit("packages/shared/src/index.ts")
      else if (!name.startsWith(".")) outside.add(name)
      else if (name.endsWith(".css")) seen.add(pathOf(path, name))
      else {
        const base = pathOf(path, name)
        const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((one) => files.has(one))
        if (!found) throw new Error(`${path} imports ${name}, which this test can't find.`)
        visit(found)
      }
    }
  }
  visit(entry)
  return { seen: [...seen], outside: [...outside].sort() }
}

test("the invoice page reaches the paper, and nothing of the app", () => {
  const { seen, outside } = reached("client/src/invoicePage/main.tsx")
  expect(seen).toEqual(
    expect.arrayContaining(["client/src/core/paper/Paper.tsx", "packages/shared/src/cloud/sentInvoice.ts"]),
  )
  expect(seen.filter((path) => /^client\/src\/(db|agent|assistant|app|modules|offline)\//.test(path))).toEqual([])
  expect(outside).toEqual(["react", "react-dom/client"])
})

test("would see the database, sql.js or ui-sdk if something imported them", () => {
  const { seen, outside } = reached("client/src/main.tsx")
  expect(seen.some((path) => path.startsWith("client/src/db/"))).toBe(true)
  expect(outside).toEqual(expect.arrayContaining(["@ui-sdk/core/web.css", "sql.js"]))
})
