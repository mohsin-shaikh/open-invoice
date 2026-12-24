// A document a plan makes is what's open afterwards, so "it" can be acted on.

import { waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { getDocument, listDocuments } from "../../db/repos/documents"
import { setModule } from "../../db/repos/settings"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, call, leave } from "../../test/online"

afterEach(leave)

const documents = (type: "invoice" | "quote" | "credit_note") =>
  readBooks((db) => listDocuments(db, { type }).map(({ id }) => getDocument(db, id)!))
const at = (path: RegExp) => waitFor(() => expect(window.location.pathname).toMatch(path))
const line = { description: "Logo", quantity: 1, rate: 500 }
const initech = { clients: [{ name: "Initech" }] }

async function allowed(command: string, ...calls: ReturnType<typeof call>[]) {
  const pending = ask(command, ...calls)
  await answer("Allow")
  const result = await pending
  expect(result.status, result.message).toBe("done")
}

async function done(command: string, ...calls: ReturnType<typeof call>[]) {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
}

describe("afterwards, the document is open", () => {
  test("a quote is created and issued in one command", async () => {
    await seedBooks(initech)
    await changeBooks((db) => setModule(db, "quotes", true))
    await renderBooks("/invoices")
    await allowed(
      "quote Initech and issue it",
      call("create_document", { kind: "quote", client: "Initech", ...line }),
      call("document_action", { kind: "quote", action: "issue" }),
    )
    await waitFor(async () => expect((await documents("quote")).map(({ status }) => status)).toEqual(["issued"]))
    await at(/^\/quotes\/(?!new)[^/]+$/)
  })

  test("an invoice is created, then issued by a second command", async () => {
    await seedBooks(initech)
    await renderBooks("/clients")
    await done("invoice Initech", call("create_invoice", { client: "Initech", ...line }))
    await at(/^\/invoices\/(?!new)[^/]+$/)
    await allowed("issue it", call("document_action", { kind: "invoice", action: "issue" }))
    await waitFor(async () => expect((await documents("invoice")).map(({ status }) => status)).toEqual(["issued"]))
  })

  test("two invoices in one command", async () => {
    await seedBooks({ clients: [{ name: "Initech" }, { name: "Globex" }] })
    await renderBooks("/clients")
    await done(
      "invoice both",
      call("create_invoice", { client: "Initech", ...line }),
      call("create_invoice", { client: "Globex", ...line }),
    )
    await at(/^\/invoices\/(?!new)[^/]+$/)
    const made = await documents("invoice")
    expect(made.map(({ party_name, lines }) => [party_name, lines.length]).sort()).toEqual([["Globex", 1], ["Initech", 1]])
  })

  test.each([
    ["copy", "invoice", /^\/invoices\/(?!new)[^/]+$/],
    ["credit", "credit_note", /^\/credit-notes\/(?!new)[^/]+$/],
  ] as const)("%s ends on the new document", async (action, type, path) => {
    await seedBooks({ ...initech, issued: [{ client: "Initech" }] })
    await renderBooks("/invoices")
    const original = (await documents("invoice"))[0].id
    await done(action, call("document_action", { kind: "invoice", action, number: "INV-0001" }))
    await at(path)
    expect(window.location.pathname).not.toContain(original)
    expect((await documents(type)).filter(({ status }) => status === "draft")).toHaveLength(1)
  })
})
