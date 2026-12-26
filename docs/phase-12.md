# Phase 12: Cloud A, step A1 (Send)

Status: started 2026-12-26. The why is in [cloud-a.md](cloud-a.md); this is what A1 builds, and in which order.

Done when: **a client opens the invoice from the email, and the app still works with the server stopped.**

Decided on 2026-12-26: everything runs on Cloudflare, deployable to anyone's account with one button. Docker and
PostgreSQL are gone. The owner of this repo hosts one, free and by invite; payments (A2) go through Square. The domain
is a setting, so nothing below waits for it. A real email does.

## Steps

| Step | Builds | Needs |
| --- | --- | --- |
| 0. Workers | The server and the app as one Worker, and the deploy button | Nothing |
| 1. Contract | `SentInvoice` in `packages/shared`, its checks, and the app's code that makes one from the books | Nothing |
| 2. Storage | D1: tables, migrations, and the functions that read and write them | Nothing |
| 3. Accounts | Better Auth: a code by email, sessions, invites | 2 |
| 4. Cloud API | Send, what's settled, void, close the link, events | 1, 2, 3 |
| 5. Invoice page | Its own build and hostname, the paper, the Pay button, "viewed" | 1, 4 |
| 6. PDF and email | The PDF with Browser Run, the email with Email Service behind one adapter, bounces | 4, 5 |
| 7. In the app | Books version 8, Settings → Cloud, Send, history | 4 |

Every step keeps the app working with the cloud off, which is the default.

## 0. Workers

One Worker serves the built app and `/api`, with D1 bound as `DB`. `wrangler.jsonc` and `.dev.vars.example` are at the
root of the repo, since the deploy button treats the repo's root as the project.

- Static files are answered before the Worker runs. The rules stay as they were: a page's address gets the app, a
  missing file gets a 404 and never the app, `assets/` is cached for good and the rest is checked each time. No file
  redirects, `/index.html` included: `sw.js` keeps that response and couldn't use a redirected one.
- Settings and keys come from the Worker's `env`. Locally they're in `.dev.vars`, which git ignores.
- The assistant's limits and daily budget move from memory to D1, because a Worker's memory is neither shared nor
  kept. Each count is one atomic statement. A minute is a clock minute, and old counts are deleted.
- `createApp` still runs in plain Node, for the tests and `eval`.
- `npm run dev` starts Vite and the Worker, with D1 on this computer. No Cloudflare account is needed.
- `npm run deploy` applies the migrations, then deploys.

## 1. The contract

`packages/shared/src/cloud/sentInvoice.ts`. No DOM, Node or React, so the app and the server share it.

- `SENT_INVOICE_VERSION = 1`, and `SentInvoice`: everything the paper shows and nothing else. The names follow
  `DocumentDetails`, so the paper can be drawn from it.
- `readSentInvoice(raw)` returns `{ ok: true, invoice }`, or `{ ok: false, reason: "version" }`, or
  `{ ok: false, reason: "invalid", problem }`. As in `assistant/calls.ts`, it refuses a field it doesn't know, at
  every depth. A problem names the field, never its value.
- It works the totals out again with `calculateTotals` and refuses an invoice when any amount differs: each line's,
  each tax's, or the document's.
- US dollars and type `invoice` only. Limits: 500 lines, 5,000 characters for a text, 1,000 for a name, and a logo of
  at most 1 MB that is a PNG, JPEG or WebP data URL. SVG is refused: it can hold a script.
- `readPaymentLink(text)` returns a safe URL or null: `https`, no user name, password or port, and exactly one
  of the hosts listed for Stripe, Square, PayPal and Venmo. Subdomains aren't taken: anyone can have a shop at
  `*.square.site`.

`client/src/db/repos/sentInvoice.ts` makes one from an issued invoice.

- It names every field it copies. It never spreads a record, so a new column can't leave the computer by accident.
- What the paper doesn't print stays home: the client's tax ID when the business's country doesn't print it, and
  exemption certificates other than the ones printed on this invoice. The paper does print those, so they go.
- The books' own tax and rate IDs are replaced by ones made for the invoice.
- The amounts paid and credited stay out. The server hears one number for that later: what was settled outside it.
- The paper drawn from a `SentInvoice` has the same words as the paper drawn from the books. A test proves it for
  each kind of invoice.

## 2. Storage

`server/src/db`, on D1, with hand-written SQL. Tests run against Miniflare's D1, the same engine, inside `npm test`.
Migrations are SQL files in `server/migrations`, applied by Wrangler. A released one never changes.

| Table | Holds |
| --- | --- |
| `businesses` | A name, when it was stopped, and its last event number |
| `sent_invoices` | The invoice as sent, without its logo, whose books it's from, its number, total, what was settled outside, the client's email, the payment link, and whether it's open or void |
| `sent_logos` | An invoice's logo. Apart, because D1 holds at most 2 MB in a row |
| `invoice_links` | A link's token, its invoice, and when it was closed. One open link for each invoice |
| `events` | Each business's events, numbered from 1 with no gaps |

- D1 has no transaction that code can hold open. What must happen together goes in one statement or one `batch`, and
  each condition is inside the SQL. Nothing reads first and then writes on what it read.
- Every table has `business_id`, and every function takes it as its first argument after the database. Only the
  public page looks up without one, by token. Foreign keys include `business_id`, so a row can't point into another
  business.
- One invoice for each `(business_id, document_id)`. Sending it again with the same content only takes the client's
  email and payment link given now; with other content it's refused, since an issued invoice never changes. The
  content is compared as text: `readSentInvoice` always gives the same order of keys. One number for each
  `(business_id, books_id)`: a second is refused.
- An invoice too large for a row is refused with its own error.
- A token is 256 random bits, as base64url.
- An event is added in one batch: `last_event` goes up by one, and the event takes that number. D1 runs one batch at a
  time, so an app that asks for what follows its last event misses none.
- Money is a whole number, refused beyond JavaScript's safe range.
- Errors and logs never hold an invoice's contents.
