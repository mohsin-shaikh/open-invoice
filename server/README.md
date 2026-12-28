# Open Invoice server

The server runs the online assistant and, when you turn them on, [accounts](#accounts). It's a Cloudflare Worker, deployed with the built app's files, so the app and
the assistant share one address. `wrangler.jsonc` at the root of the repo describes both.

The assistant takes one command and returns the tool calls a small hosted model picked. It doesn't receive or keep the books.
Each request carries the command as typed, the page's address (such as `/invoices/:id`), today's date and the
tool list's version. It keeps no commands, arguments or replies, and it logs none of them. Each log line has the time,
status, model, token counts, duration, the provider's HTTP status when a call fails, and the first 8 characters of a
hash of the access code. Its database keeps each code's counts under a hash of the code, and the day's token total.
Nothing in the books is checked or run here; that happens in the browser.

## Settings

To run it on your computer, copy `.dev.vars.example` to `.dev.vars`, both at the root of the repo. Git ignores
`.dev.vars`. On Cloudflare, add each setting to the Worker as a secret, in the dashboard or with
`npx wrangler secret put NAME`. If you have a `server/.env` from an earlier version, move it to `.dev.vars`.

| Setting | Default | What it does |
| --- | --- | --- |
| `ASSISTANT_PROVIDER` | empty (off) | `openai`, `anthropic` or `google` |
| `ASSISTANT_MODEL` | the provider's default: `gpt-6-luna`, `claude-haiku-5-5` or `gemini-3.5-flash-lite` | The model's name |
| `OPENAI_API_KEY` | none | Needed when the provider is `openai` |
| `ANTHROPIC_API_KEY` | none | Needed when the provider is `anthropic` |
| `GEMINI_API_KEY` | none | Needed when the provider is `google` |
| `ACCESS_CODES` | empty | Access codes for testers, comma separated, 20 characters or more each |
| `CODE_PER_MINUTE` | `20` | Commands each access code may send in one clock minute |
| `CODE_PER_DAY` | `300` | Commands each access code may send in one UTC day |
| `DAILY_TOKENS` | `2000000` | Tokens the whole server may use in one UTC day |
| `AUTH_SECRET` | none | For accounts: 32 characters or more. `openssl rand -hex 32` makes one |
| `INVITED_EMAILS` | none | For accounts: the addresses that may sign in, comma separated |
| `EMAIL_FROM` | none | For accounts: the address the codes and the invoices come from, alone, such as `billing@example.com` |
| `REPORT_EMAIL` | none | For accounts, optional: where a client [reports an invoice](#reports-and-stopping-a-business) |
| `INVOICE_ORIGIN` | none | For accounts, optional: an [address of its own](#an-address-of-its-own) for the invoice page |

The assistant is on only when a provider is named and its key is set. With no access codes, the server refuses every
command. If an assistant setting can't be read, every `/api` request answers 500, the log says which setting, and the app's
pages still load.

## Accounts

A person signs in with an eight-digit code sent to their email. There are no passwords. Accounts are off unless
`AUTH_SECRET`, `INVITED_EMAILS` and `EMAIL_FROM` are all set. The app signs in under Settings → Cloud. With some set
but not all, or a bad one, the routes below answer 500 and the log names the setting; the rest works.

| Route | Body | Answers |
| --- | --- | --- |
| `GET /api/v1/cloud/status` | | `{ "on": true, "email": null, "business_id": null }`, with both when signed in |
| `POST /api/v1/cloud/code` | `{ "email" }` | `{ "ok": true, "request", "label" }`, invited or not |
| `POST /api/v1/cloud/sign-in` | `{ "email", "code", "request" }` | `{ "email" }`, the session cookie and the browser's |
| `POST /api/v1/cloud/sign-out` | | `{ "ok": true }` |
| `DELETE /api/v1/cloud/account` | | `{ "ok": true }`, after deleting the account and all it sent |

- A code lasts 10 minutes and allows 3 tries. Each request for one has its own: only that `request` can try it, so
  nobody else who asks can replace it or use up its tries. The email and the screen show the same `label`.
- In one clock hour, a network address can be sent 20 codes and can try 50 times. An email address can be sent 3
  from one network address and 10 in all. A code has no other limit on tries.
- A browser that signed in to an address before can be sent 5 for it an hour, and skips the 3 and the 10. It's known
  by an `HttpOnly` cookie that lasts a year, holds no address and signs nobody in. It stays after signing out and is
  dropped when the account is deleted. A browser remembers 4 addresses.
- A session lasts 30 days. Taking an address out of `INVITED_EMAILS` ends its access at its next request.
- A request that changes something must have an `Origin` header equal to the address it's sent to.
- The database keeps each signed-in person's address. Requests, codes, and the addresses in them and in counts, are hashed.
- Changing `AUTH_SECRET` signs everyone out.

### Email

Codes and invoices are sent with [Cloudflare Email Service](https://developers.cloudflare.com/email-service/), through the
`EMAIL` binding in `wrangler.jsonc`. The domain of `EMAIL_FROM` has to be set up in Email Service in your
Cloudflare account. On the free plan, email only goes to addresses verified in that account.

On your computer nothing is sent. Add the three settings to `.dev.vars`, ask for a code, and `npm run dev` prints
the path of a text file holding the email, with the code in it:

```sh
curl -H 'Origin: http://localhost:8787' -d '{"email":"you@example.com"}' http://localhost:8787/api/v1/cloud/code
```

To sign in, send that answer's `request` with the code from the email:

```sh
curl -i -H 'Origin: http://localhost:8787' -d '{"email":"you@example.com","code":"12345678","request":"REQUEST"}' \
  http://localhost:8787/api/v1/cloud/sign-in
```

## Sent invoices

What the app calls once someone is signed in, from Settings → Cloud and from an invoice. Send puts an invoice online at
a link and, unless the person turns it off, emails that link to the client with a PDF.
All are under `/api/v1/cloud`, need the session cookie, and, to change something, the `Origin` header.

| Route | Body | Answers |
| --- | --- | --- |
| `PUT /invoices/:id` | `{ "invoice", "client_email", "payment_link" }` | `{ "url", "due" }`; 201 when new, 200 when sent again |
| `PUT /invoices/:id/settled` | `{ "amount" }`, in cents | `{ "due" }` |
| `POST /invoices/:id/email` | `{ "email_id" }`, a UUID the app makes | `{ "status", "pdf", "error" }` |
| `POST /invoices/:id/void` | | `{ "ok": true }` |
| `POST /invoices/:id/link` | | `{ "url" }` of a new link; the old one stops working |
| `DELETE /invoices/:id/link` | | `{ "ok": true }` |
| `DELETE /invoices` | | `{ "ok": true }`, after deleting every invoice and link |
| `GET /events?after=0` | | `{ "events", "more" }`, oldest first, at most 100 |

- `url` is the client's link, `/i/<token>` on `INVOICE_ORIGIN` or else on the address that was asked.
- `:id` is the invoice's `document_id`, and `invoice` is a `SentInvoice` from `packages/shared`.
- A business can send 100 times in a UTC day.
- A void invoice can't be sent again or get a new link. A stopped business can't send or get a link.
- The answers and error codes are typed in `packages/shared/src/cloud/api.ts`.
- Cloudflare's invocation logs are off in `wrangler.jsonc`, since they'd hold each request's URL.

### An invoice's email

- It goes to the `client_email` sent with the invoice, never to an address in the request.
- It comes from `<Business> via Open Invoice` at `EMAIL_FROM`. Replies go to the business's address on the invoice,
  or else to the account's. It holds no tracking and no remote pictures.
- One `email_id` is sent at most once. Asking again answers `sending`, `sent` or `failed`, and `unknown` when a send
  has been going for over 2 minutes.
- A void invoice, a closed link and a stopped business are refused.
- In a UTC day, a business can send 50 and one invoice 5. A send that fails counts too.
- The database keeps the ID, the message ID, the status and the times, not the address. Logs hold error codes only.

### The PDF

The PDF is the invoice page, printed with [Browser Run](https://developers.cloudflare.com/browser-run/) through the
`BROWSER` binding in `wrangler.jsonc`, without counting as a view. If it can't be made, or the binding is missing, the
email goes with the link alone and the app says so. The free plan allows 10 minutes of browser time a day and one new
PDF every 10 seconds ([limits](https://developers.cloudflare.com/browser-run/limits/)).

On your computer, `wrangler dev` downloads a Chrome the first time it makes a PDF, and prints with that.

## The invoice page

What a client opens: `/i/<token>`. It's a second page of the same build (`client/invoice.html`, code in
`client/src/invoicePage`) that never loads the app or the books. The server answers every token with that one file,
so nothing about an invoice is in it, and the page then asks:

| Route under `/api/v1/public` | Answers |
| --- | --- |
| `GET /invoices/:token` | `{ "invoice", "status", "settled_outside", "due", "payment_link", "report_to" }`; the invoice has no `books_id` |
| `POST /invoices/:token/viewed` | `{ "ok": true }`; needs the `Origin` header and takes no body |

- A link that's closed, replaced, unknown or badly formed, a stopped business, and a cloud that's off or set up
  wrong all answer the same 404.
- The page sends `viewed` after it has been on screen for two seconds. It adds one `viewed` event for each link, and
  none for a void invoice. Add `#preview` to the link to look without it counting.
- The page and its file are sent with a content policy that allows only their own scripts, styles and requests, and
  with `no-store`, `no-referrer` and `noindex`. The headers are in `server/src/static.ts` and, for the file asked for
  by name, `client/public/_headers`.

### An address of its own

With `INVOICE_ORIGIN` set, such as `https://pay.example.com`, add that domain to the Worker too. It must not be the
address the app is used at, or the app stops loading there. It's `https` and nothing after the host; `http` only
for `localhost`. A wrong value turns off only the cloud.

- On that address the Worker answers `/i/...` and `/api/v1/public/...`, and 404s everything else.
- On the app's address, `/i/...` redirects there and the public routes answer 404.
- Files that exist are answered before the Worker runs, so on both addresses anyone can still get what's in
  `client/dist`: `/assets/*`, `/index.html` (which opens the app, with empty storage of that address's own),
  `/sw.js`, `/manifest.webmanifest`, `/favicon.svg` and `/invoice.html`. None of them holds anyone's data.

## Set up invoice email

You need a domain on Cloudflare. A `workers.dev` address can't send email.

1. In the Cloudflare dashboard, open Email Service and onboard your domain for sending. Cloudflare adds its DNS records.
2. Set the Worker secret `EMAIL_FROM` to an address on that domain, such as `billing@example.com`. `AUTH_SECRET` and
   `INVITED_EMAILS` must be set too.
3. Optional: set `REPORT_EMAIL` to an address that you read.
4. Deploy with `npm run deploy`.
5. Send an invoice to yourself, and check the email and the PDF.

### Bounces and spam reports

This step is optional. Without it, a bounce does not show in History. A queue isn't in `wrangler.jsonc`, so that a
deploy never needs one.

1. In the dashboard, go to **Queues** and create a queue, such as `open-invoice-email`.
2. Open the queue's **Subscriptions** tab and select **Subscribe to events**.
3. Choose Email Sending as the source and your sending domain. Choose the events `message.bounced` and
   `message.complained`, then select **Subscribe**.
4. In the queue's settings, add the `open-invoice` Worker as its consumer.
5. After your next deploy, check that the consumer is still there.

History then shows a bounce or a spam report the next time the app syncs.

### Limits of your Cloudflare plan

- Free plan: email goes only to addresses that you
  [verified](https://developers.cloudflare.com/email-service/platform/limits/) in your account. Clients get nothing.
- Workers Paid: any address, up to the daily quota of your account. A new account starts with a low quota.

## Reports and stopping a business

With `REPORT_EMAIL` set, the email and the invoice page have a "Report this invoice" link. It opens the reader's own
email app, with the invoice's link in the message.

To stop a business, which closes all its links and refuses new sends:

1. In the dashboard, open the `open-invoice` D1 database and its **Console**.
2. Find the business, by the address of the account that sent the invoice:

   ```sql
   SELECT b.business_id, u.email FROM businesses b JOIN "user" u ON u.id = b.user_id WHERE u.email = 'name@example.com';
   ```

   Or find it by the token in the reported link:

   ```sql
   SELECT business_id FROM invoice_links WHERE token = 'TOKEN';
   ```

3. Stop it:

   ```sql
   UPDATE businesses SET stopped_at = coalesce(stopped_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
   WHERE business_id = 'BUSINESS_ID';
   ```

Also take the address out of `INVITED_EMAILS` to end the account's access.

## The database

The counts and accounts are kept in the D1 database bound as `DB`. Its tables come from the SQL files in `server/migrations`,
which `npm run dev` applies on your computer and `npm run deploy` applies on Cloudflare. A migration that has been
released never changes: add the next one. The tests run them against the same database engine, on your computer.

## Make an access code

```sh
openssl rand -hex 16
```

That gives 32 characters. Put one or more in `ACCESS_CODES`, and give each tester one. The server reads the code
from the `Authorization: Bearer <code>` header.

## Run it for development

```sh
npm run dev
```

That starts the app (Vite, port 5173) and the Worker (`wrangler dev`, port 8787) together, and Ctrl+C stops both.
Open http://localhost:5173: Vite sends `/api` to the Worker, which restarts when its files change. To run just one,
use `npm run dev:client` or `npm run dev:server`. Port 8787 alone serves what `npm run build` last wrote. No
Cloudflare account is needed.

## Deploy

The [README](../README.md#put-it-online) has the deploy button and the commands. `npm run deploy` applies the
database's migrations, then deploys what `npm run build` wrote to `client/dist`.

## Before it's public

- **Spending limit.** Set a monthly spending limit at the provider. The server's daily budget is checked before a
  command and added to after it, so commands already on their way can go a little over.
- **Google keys.** Use a key from a paid project. Google's free tier may use what's sent to improve its products.

The code is AGPL-3.0, so someone who runs a changed version for others must offer them its source.
