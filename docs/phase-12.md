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

## 3. Accounts

Sign-in with [Better Auth](https://better-auth.com/docs/guides/cloudflare) on D1: a code by email, no passwords. A
passkey comes with A2, where connecting payments needs one. The screens come in step 7; this step has only routes.

- **Off by default.** The cloud is on when all three settings are there: `AUTH_SECRET` (32 characters or more),
  `INVITED_EMAILS` and `EMAIL_FROM`. With none, everything works as today and the routes say `cloud_off`. With some
  but not all, or a bad one, only the cloud's routes fail, and the log names the setting, never its value.
- **By invite.** Only an address in `INVITED_EMAILS` gets a code. Everyone gets the same answer in the same time, so
  nobody can find out who's invited. Taking an address off the list ends its access at its next request.
- **The code** has 8 digits, works once, lasts 10 minutes and allows 3 tries. It's stored hashed.
- **Each request has its own code.** Asking for one answers with a random `request`, and only that request can try it.
  So a stranger who asks for someone's address can't replace the owner's code or use up its tries. The email and the
  screen show the same short `label`, since the owner may also get a code that a stranger asked for.
- **Limits**, in D1 and atomic, for one clock hour. An uninvited address counts the same as an invited one, and
  addresses are stored hashed. A network address is `CF-Connecting-IP` only.

  | Counted | Codes sent | Codes tried |
  | --- | --- | --- |
  | A network address | 20 | 50 |
  | An address from one network address | 3 | |
  | An address, from browsers that never signed in to it | 10 | |
  | An address, from one browser that did | 5 | |

- **A browser that signed in before** has its own count for that address, and skips the two above it. It's known by an
  `HttpOnly` cookie, signed with `AUTH_SECRET`, that lasts a year, names no address and stays after signing out. It
  only counts: it never signs anyone in. So strangers can't lock an owner out of a browser they've used.
- Tries have no limit for an address, since that is what locked its owner out. Guessing is held down by the codes sent:
  at most 10 codes of 3 tries in an hour, from strangers, against 100,000,000 numbers.
- **The session** is an `HttpOnly`, `Secure`, `SameSite=Lax` cookie for 30 days. Nothing about it goes in the books.
- **Only the routes in the table exist.** Better Auth has many more; each of those answers 404.
- A request that changes something must come from the app's own origin.
- **One business for each account**, made at the first sign-in, even when two arrive together. A stopped business can
  still sign in, read its events and leave.
- **Leaving** deletes the account, its sessions, its business, invoices, logos, links and events, in one batch.
- **Email** goes through `Mailer` in `server/src/email`, with one adapter for Cloudflare's `EMAIL` binding. Step 6 uses
  the same one. A failed send is logged as a code, with no address in it.

| Route | Does |
| --- | --- |
| `GET /api/v1/cloud/status` | Whether the cloud is on, and who's signed in |
| `POST /api/v1/cloud/code` | Sends a code to an address |
| `POST /api/v1/cloud/sign-in` | Address and code in, session out |
| `POST /api/v1/cloud/sign-out` | Ends this session |
| `DELETE /api/v1/cloud/account` | Leaves |

`requireBusiness` is the middleware step 4's routes use: it gives the signed-in business's ID, or 401.

Known limits, to settle before anyone outside is invited:

- Someone with four or more network addresses can still use up an address's 10 codes for the hour, which keeps its owner
  from signing in on a browser they never used. Without that limit they could fill the owner's inbox instead.
- An address taken off `INVITED_EMAILS` can't sign in to leave, so its data stays until the server's owner deletes it.
- Measured locally, the first code or sign-in after a cold start takes about 27 to 44 ms of CPU, and later ones 4 to
  9 ms. Cloudflare's free plan allows 10 ms for a request, so accounts may need the paid plan. A real deploy will tell.

## 4. Cloud API

What the app calls once someone is signed in. Every route uses `requireBusiness`, and the business comes from the
session, never from the request. This step sends no email: that's step 6.

| Route under `/api/v1/cloud` | Takes | Answers |
| --- | --- | --- |
| `PUT /invoices/:id` | `invoice`, `client_email`, `payment_link` or null | `token`, `due`; 201 when new, 200 when sent again |
| `PUT /invoices/:id/settled` | `amount` | `due` |
| `POST /invoices/:id/void` | | `ok` |
| `POST /invoices/:id/link` | | `token` of a new link; the old one stops working |
| `DELETE /invoices/:id/link` | | `ok`; the link stops working |
| `DELETE /invoices` | | `ok`; deletes our copy of every invoice, and its links. Events and the account stay |
| `GET /events?after=0` | | `events`, oldest first, at most 100, and `more` |

- Every change can be sent twice with the same result, since a reply can get lost. A new link is the exception: each
  call replaces the last.
- The invoice is read with `readSentInvoice` and stored as it returns it. `:id` must be its `document_id`.
  `client_email` follows the same rules as a sign-in address, and `payment_link` is what `readPaymentLink` returns.
- Sending again opens a link if there's none. A void invoice can't be sent again or get a new link; its open link
  stays, so the client sees that it's void.
- A business can send 100 times in a UTC day, new or again, counted in D1 before the invoice is stored. That keeps a
  stolen or dishonest account small.
- A stopped business can't send or get a link. It can still say what's settled, void, close links, read events and
  delete.
- Who's signed in is checked before the body is read, and the body has a limit that fits the largest invoice allowed.
- Another business's invoice answers exactly as one that doesn't exist.
- The answers' types are in `packages/shared`, for the app to use in step 7.

| Error | Status |
| --- | --- |
| `invalid_request`, with `problem` naming the field and never its value | 400 |
| `unsupported_version`: the app is newer or older than the server | 400 |
| `not_signed_in` | 401 |
| `foreign_origin`, `business_stopped` | 403 |
| `not_found` | 404 |
| `invoice_changed`, `number_taken`, `invoice_void` | 409 |
| `too_large` | 413 |
| `rate_limited`, with `Retry-After` | 429 |

## 5. Invoice page

What the client opens: `/i/<token>`. It draws the paper from the `SentInvoice` and knows nothing about the books.

- **Its own entry** in the same Vite build, `client/invoice.html`, with its code in `client/src/invoicePage`. It never
  loads the database, sql.js, the app or ui-sdk, and doesn't register the service worker. A test follows its imports.
- The Worker answers `/i/<token>` with that file and never puts anything about the invoice in it, so a link preview
  shows none. The page then asks `GET /api/v1/public/invoices/<token>`.
- **The answer** has the invoice without `books_id`, `status`, `settled_outside`, `due` and `payment_link`. Never the
  client's email or anything about the account.
- A link that's closed, replaced, unknown or badly formed, a stopped business, and a cloud that's off all look the
  same: "This invoice isn't available. Ask the business that sent it for a new link." A server that can't be reached
  says that instead, with Try again.
- **What's due** stands above the paper, and the paper agrees with it: what was settled is one row, "Paid or credited".
  When nothing is due it says so. A void invoice says so and shows no Pay button.
- **Pay** opens the payment link in a new tab, with no referrer. It names the provider, and says the amount and invoice
  number to enter if the provider asks. The link is checked again with `readPaymentLink` before it's
  used. Without one, there's no button.
- **Print** prints the paper alone.
- **Viewed**: after the page has been visible for two seconds in all, it sends `POST .../viewed` once. The server adds
  a `viewed` event once for each link, in one batch, and none for a void invoice. `#preview` at the end of the address
  sends nothing, for the business's own look. It's a hint, not proof.
- **Safe on the app's own address**, which is all a one-click deploy has. `sw.js` leaves `/i/` alone. The page has a
  content policy that allows its own scripts, styles and requests, and images from data URLs, and nothing else; it
  can't be framed, isn't indexed, isn't stored, and sends no referrer.
- **Better on its own**: `INVOICE_ORIGIN`, such as `https://pay.example.com`, is optional. When it's set, that address
  serves only the invoice page and what it needs, and `/i/` on the app's address redirects there.
- Sending and replacing a link now answer `url`, in place of `token`, so the app never builds one itself.
- The token is never logged.

A link to report a false invoice comes with the email, in step 6.

Known limits:

- Cloudflare answers built files before the Worker runs, so `/index.html` and the app's scripts can still be opened on
  the `INVOICE_ORIGIN` address. They'd have none of anyone's books there.
- `INVOICE_ORIGIN` must not be the app's own address: the app would stop loading there.

## 7. In the app

Built before step 6, so nothing is emailed yet: Send uploads the invoice and gives a link, and the person sends that
themselves. The app never says an email went out.

### The books, version 8

The first real migration.

| Table | Holds |
| --- | --- |
| `cloud_documents` | An invoice sent from these books: the cloud business it's with, the client's email, the payment link, its link or null once closed, when it was sent, and what the server was last told: settled, and void |
| `inbox` | Every event the server gave, by business and number, and when it was applied. Null when these books don't have the invoice |

- The position to ask from is the highest number in `inbox` for that business, so a restored backup asks for what it's
  missing. An event is saved and applied in one write, and twice is once.
- The setting `cloud` holds the business these books are with and the usual payment link. The session stays in the
  browser's cookie and never goes in the books.
- `payments.external_id` waits for A2, which is what needs it.

### Settings → Cloud

- Says first what is sent, to whom and when, as the assistant's page does. When the server has no cloud it says so.
- Sign in with an address and a code. Signing in puts these books with that account. If they were with another one,
  the app asks before it changes, and what was sent there counts as not sent.
- The usual payment link, checked with `readPaymentLink`.
- Sign out; turn off, which deletes the server's copies and closes the links; and delete the account. The last two ask
  first. The books keep their history.
- Events for invoices these books don't have are counted here.

### On an invoice

- **Send…** is there on an issued invoice in US dollars once the books are with an account. It asks for the client's
  email, filled in from the client, and the payment link, filled in from Settings. An agent's press needs the
  person's approval, as issuing does.
- Then the link, with Copy, Write email (opens the person's own email app, as a reminder does), and See what they see
  (`#preview`). Later also New link and Close link, which ask first.
- History shows sent, viewed, new link and link closed.
- Each error says what to do. `number_taken` says these books may be an older copy.

### Keeping the server right

- The app compares what it last told the server with the books: when they open, after a change to invoices or payments,
  when the browser comes back online or to the page, and every five minutes. It sends what differs, then asks for events.
- Settled is what's paid plus what's credited. A void invoice is told as void.
- A failure is never in the way: it tries again at the next occasion. Settings says when it last worked and what's
  wrong. A 401 means signed out, and the app stops asking until the person signs in.
- **Books that aren't with an account make no request**, except on the Settings page. The app works the same offline.

`GET /status` also answers `business_id`, so the app knows which account it's talking to.

After a restore, or after opening a copy in place of the books in the browser, the app forgets what it told the server
and tells it all again: the backup agrees with its own old values, so comparing alone would find nothing to say.

Known limits:

- An older books file opened by hand isn't noticed, so the server keeps what it was told last until something changes.
- A backup from before an invoice was sent has no row for it. Sending it again puts that right.
- The status "Sent" on an unpaid invoice means issued, and was there before Send. The two are easy to mix up.

## 6. PDF and email

Built last, and without a domain: locally Wrangler saves each email to a file. Only a real domain can prove delivery.

- `POST /api/v1/cloud/invoices/:id/email` takes `email_id`, a UUID the app makes, and emails the client the link and the
  PDF. It's its own route because the server must know what's settled first, or the PDF shows the wrong amount.
- **At most once.** The ID is saved before anything is sent, so asking again with it sends nothing and answers how the
  first went: `sending`, `sent` or `failed`. One still `sending` after two minutes answers `unknown`, and so does a send
  that broke with no code from Cloudflare. The app then says it may have gone out, and lets the person decide.
- **The PDF** is the invoice page printed by [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/),
  so it's the same paper, at its own size. It opens the page with `#preview`, so it isn't a view. If there's no PDF, the
  email still goes with the link, and the app says it went without one.
- **The email** is from `"<Business> via Open Invoice"` at `EMAIL_FROM`, with Reply-To set to the business's address on
  the invoice, or the account's if it has none. It has the number, what's due and when, and the link. No advertising, no
  tracking, no remote pictures. Everything from the invoice is escaped, and nothing from it can add a header.
- Refused for a void invoice, a closed link and a stopped business. Void and stopped are checked in the SQL that saves
  the ID.
- **Limits**: 50 emails for a business and 5 for an invoice in a UTC day. Sign-in codes share the account's sending
  limit, so one business mustn't be able to use it up.
- **Bounces**: the Worker takes Email Service's `bounced` and `complained` messages from a queue, finds the email by its
  message ID, and adds one event for each. The queue is set up by hand and isn't in `wrangler.jsonc`: naming one that
  doesn't exist could stop a deploy. Without it everything else works.
- **Reporting**: with the optional `REPORT_EMAIL`, the invoice page and the email have "Report this invoice", which
  opens the reader's own email app.
- Logs have Cloudflare's error code and nothing about the invoice or the client.

In the app, Send gets "Email it to the client", on to begin with. It uploads, tells what's settled, notes it in the
books, then asks for the email. If telling what's settled fails, nothing is emailed. History shows emailed, bounced and
marked as spam. Copy link and Write email stay.

Known limits, until there's a domain to try it with:

- Cloudflare's page on events says they're published for email "to verified destination addresses". If that means only
  those, a client's bounce never arrives, and History can't show it.
- Its docs don't say whether a queue's consumer added in the dashboard survives a deploy.
- Closing the Send dialog forgets the email's ID, so opening it and sending again is a new email.
