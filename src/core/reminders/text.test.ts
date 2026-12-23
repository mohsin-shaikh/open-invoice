import { expect, test } from "vitest"
import { fillReminder, mailtoHref, reminderValues } from "./text"

const facts = {
  client: "Hank",
  number: "INV-0001",
  balance: 123456,
  currency: "USD",
  due_date: "2026-01-31",
  business: "Acme {number} $&",
  today: "2026-02-02",
}

test("placeholders are filled once, and unknown ones stay as typed", () => {
  expect(
    fillReminder(
      "{client} {number} {balance} {due_date} {days_late} {business} {nope} {toString}",
      reminderValues(facts),
    ),
  ).toBe("Hank INV-0001 $1,234.56 Jan 31, 2026 2 Acme {number} $& {nope} {toString}")
})

test("days late is 0 up to the due date, and an undated invoice is due on receipt", () => {
  expect(reminderValues({ ...facts, today: "2026-01-31" }).days_late).toBe("0")
  expect(reminderValues({ ...facts, today: "2026-01-01" }).days_late).toBe("0")
  expect(reminderValues({ ...facts, today: "2026-02-01" }).days_late).toBe("1")
  expect(reminderValues({ ...facts, due_date: null })).toMatchObject({
    due_date: "on receipt",
    days_late: "0",
  })
})

test("a mailto link encodes everything and breaks lines with CRLF", () => {
  expect(mailtoHref("a@x.test", "Pay & go?", "one\ntwo\r\nthree\rfour #5 100%")).toBe(
    "mailto:a@x.test?subject=Pay%20%26%20go%3F&body=one%0D%0Atwo%0D%0Athree%0D%0Afour%20%235%20100%25",
  )
  expect(mailtoHref("a@x.test, b+c@y.test;", "s", "")).toContain("mailto:a@x.test,b%2Bc@y.test?")
  expect(() => mailtoHref("", "\ud800", "\udc00")).not.toThrow()
})

test("nothing typed in To or Subject can add a header", () => {
  const link = mailtoHref(
    "a@x.test?bcc=evil@x.test&cc=e@x.test\r\nBcc: z@x.test",
    "Hi\r\nBcc: evil@x.test&bcc=evil@x.test",
    "b",
  )
  const [address, query] = [link.slice(0, link.indexOf("?")), link.slice(link.indexOf("?") + 1)]
  expect(address).not.toMatch(/[&=#\s]|%0[AD]/i)
  expect(query.split("&").map((part) => part.split("=")[0])).toEqual(["subject", "body"])
  expect(query).not.toMatch(/%0[AD]/i)
})
