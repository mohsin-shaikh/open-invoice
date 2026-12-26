# Cloud A: send and get paid

**Status: A1 started on 2026-12-26**, on the recommended answers below. What it builds: [phase-12.md](phase-12.md).

A person presses Send. Their client gets an email with the PDF and a link, and pays by card or bank transfer. The
payment shows up in the books. With the cloud off or unreachable, the app works as it does today.

Prices and provider rules below were read on 2026-12-25. Check them again before signing up.

## What goes up, and what doesn't

- One invoice at a time, when the person presses Send: what the paper shows, the logo, and the client's email.
  The server refuses fields it doesn't know. Notes on the client, tax certificates the paper doesn't print and everything else stay home.
- After that, one number when it changes: how much of that invoice was settled outside the cloud.
- Never the books file, and never card or bank details. Those go to the payment provider's own page.

## Steps

Each one can be released alone.

| Step | Adds | Done when |
| --- | --- | --- |
| A1. Send | Accounts, storage, the invoice page, email with a PDF, viewed and bounced in history, and a Pay button for a payment link the business already has | A client opens the invoice from the email, and the app still works with the server stopped |
| A2. Get paid | Square: card and ACH, payments and fees recorded in the books | A payment event delivered twice is recorded once, and a returned ACH payment opens the invoice again |
| A3. Remind | Reminders sent on schedule | A paid, void or partly processed invoice never gets one |

## Choices

| Area | Choice | Why |
| --- | --- | --- |
| Payments | [Square](https://developer.squareup.com/docs/checkout-api), connected by the business with OAuth, behind one adapter | It works from India with no US company. The money goes straight to the business's own Square account |
| Email | [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) behind one adapter | 3,000 emails a month in the $5 plan, then $0.35 for 1,000. It's in beta, and a new account starts with a low daily limit |
| Hosting | [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [D1](https://developers.cloudflare.com/d1/), with a deploy button | Free to try, $5 a month to email clients. D1 is SQLite, like the books, with [30 days of point-in-time restore](https://developers.cloudflare.com/d1/reference/time-travel/) (7 on the free plan) |
| Sign-in | [Better Auth](https://better-auth.com/docs/integrations/hono): a code by email, then a passkey | MIT, and works with Hono. Connecting payments needs a passkey |
| PDF | [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/) printing the invoice page | One paper to maintain. `@react-pdf/renderer` needs a second copy of both layouts |

The business pays [Square's fees](https://squareup.com/help/us/en/article/5068-what-are-square-s-fees), not its client:
2.9% + 30¢ by card through the API, and 1% by ACH, from $1 to $5. There is no surcharge option: card networks and
some states limit them.

### Why not Stripe Connect
It needs a platform account of ours. Stripe India is invite-only and turns down companies this early, and a US
account needs a US company. Square staff [confirmed](https://developer.squareup.com/forums/t/28940) that a developer
in India can run a production app for US sellers, as long as it takes no payments and no application fees itself.

| Later | When |
| --- | --- |
| The business's own Stripe [restricted key](https://docs.stripe.com/keys/restricted-api-keys) | People ask for Stripe, and Stripe has agreed in writing. We would hold keys to their accounts |
| Stripe Connect through a US company | Income covers the company's yearly cost and US filings |

## How it works

### The invoice page
- One click gives a self-hoster one address, `*.workers.dev`, so step 5 of A1 must also be safe there: `sw.js` leaves
  the invoice's path alone, and a strict content policy keeps the page from running anything but its own script.
- **On its own hostname**, such as `pay.example.com`, served by the same server. `sw.js` saves every page it
  loads as the offline app, so an invoice page on the app's address would replace the app. A separate address also
  keeps a public page away from the books in browser storage.
- Its own small build around the same `Paper` component. It doesn't load the database or the app.
- The link has at least 128 random bits, isn't indexed, and can be switched off or replaced.
- "Viewed" is recorded once the page is visible in a browser, since mail scanners open links too. It's still a
  hint, not proof.

### Sending
- The server works out the totals again with `packages/shared` and refuses an invoice that doesn't match.
- Invoices are keyed by their UUID. A second invoice with the same number in the same books is refused: it means
  an older copy of the books gave the number out again.
- From is `"Business via Open Invoice"` on our domain, with Reply-To set to the business. No advertising in it.
- Send is confirmed by the person when an agent or the assistant presses it, as issuing is (`data-agent-confirm`).

### How much is still due
An issued invoice never changes, but what is due on it does: a check arrives, a credit note is issued. So the page
can't rely on the invoice alone, or a client could pay twice.

    due = total − settled outside the cloud (told by the app) − paid online (known by the server)

- The app compares what it last told the server with the books, on opening and after each save. There is no queue to lose.
- An ACH payment on its way counts as paid online, so the page doesn't offer to pay again.
- If a payment still crosses with a check, the extra becomes client credit, as `recordPayment` does with
  `keep_extra`. A payment on an invoice voided meanwhile becomes client credit too, and the app says so.

### Payment link (A1)
The business pastes a link from Stripe, Square, PayPal or Venmo in Settings or on one invoice. The page shows it as a
Pay button, with the amount and invoice number to enter. Nothing tells us it was paid, so the person records the
payment by hand. Only `https` links to those providers are accepted.

### Square (A2)
- Connecting opens Square's own page. We keep an access token, encrypted, asking only for what a payment needs.
- Pay opens a checkout page at Square for what is due now. One unpaid page at a time for each invoice; it's
  withdrawn when what is due changes.
- We can't take a cut of payments, so the cloud has to earn from a subscription.

### Events back to the app
- The server keeps an ordered list of events for each business and never drops them while the account exists.
- The app asks for what follows its last one. That position is saved **in the books**, so a restored backup asks
  for everything it's missing.
- Each event goes into `inbox` and is applied in the same write. Its ID is the key, inserted with `OR IGNORE`,
  so twice is once.
- An event for an invoice these books don't have stays in `inbox` unapplied, and the app shows it.

| Event | In the books |
| --- | --- |
| Viewed, bounced, reminded | A line in history |
| ACH started | A line in history and "processing" on the invoice. Not a payment yet |
| Paid | A payment with its method, reference and fee |
| ACH failed before it was paid | A line in history |
| ACH returned, or a dispute took the money | A reversal, dated the day it happened |
| Refunded at Square | A refund |

- Payments in the books can't be edited, and Square [adds the fee later](https://developer.squareup.com/docs/payments-api/webhooks).
  So the server sends Paid only once it knows the fee.
- ACH takes [two or three business days](https://developer.squareup.com/docs/payments-api/take-payments/ach-payments), and
  a consumer can dispute it for 60 days.
- Square's messages can arrive [twice and out of order](https://developer.squareup.com/docs/webhooks/overview). The
  server checks the signature, saves the ID, and reads the payment's current state from Square instead of trusting
  the order.

### Reminders
- Off by default, chosen at Send. They use the wording already in Settings.
- The server checks what is due just before sending.
- If the app hasn't connected for 7 days, the server may not know about a check. It asks the business by email
  instead of reminding the client.

### Changes to the books
Version 8, the first real migration:
- `payments` gets `external_id`, unique when set. It also tells online payments from the others when working out
  what was settled outside the cloud.
- A `cloud_documents` table: what was sent, when, its link, and what the server was last told.
- `recordPayment` takes a fee, and `reversePayment` a date. The Payments and Profit reports show fees.

### Turning it off
Off by default, in Settings, with the same "what is sent" list as the assistant. The sign-in stays in the browser,
not in the books. Turning it off closes the links and deletes our copy of the invoices. The books stay whole.

## Risks

| Risk | What we do |
| --- | --- |
| Scammers send false invoices from our domain | Invites at first, a low daily limit for new accounts, a "report this invoice" link, and one switch to stop an account |
| Square changes its mind: the confirmation is a forum answer, not a contract | Read the developer terms and register the account, set to India, before building A2. The adapter and the payment link stay useful either way |
| Square tokens leak | Encrypted with a key kept outside the database, the fewest permissions, and revoked on disconnect |
| Email Service is in beta, with low limits at first | Ask for a higher limit early. Resend or Amazon SES fits the same adapter |
| Everything depends on Cloudflare | The books don't: they're a file, and the app works with no server |
| Invoices leak | Only the fields the paper shows, tests that one business can't read another's, daily backups, and no invoice contents in logs |
| The same books are open on two computers | Each copy applies each event once. Two copies still don't merge: that's Cloud B |

## Not in Cloud A

Syncing, teams, custom sender domains, saved cards, automatic charges, surcharges, quotes accepted online, and
currencies other than US dollars.

## To check while building

- Which Square sellers can take ACH, and how a checkout page carries our invoice ID.
- That Square's developer terms allow a paid, hosted service like this.
- Whether sign-in and a large invoice fit in the free plan's 10 ms of processor time.
- A lawyer's view of the terms, the privacy policy and state privacy laws, before opening to everyone.

## Decide first

1. **Who runs it?** Recommended: you host it, and the deploy button lets others host their own with their own
   Cloudflare account, domain and Square app.
2. **Is Square enough to start with?** A business with no Square account opens one, or uses its own payment link.
   Recommended: yes.
3. **What does it cost people?** Recommended: free and by invite during A1, then a flat monthly price. Sell it
   through a merchant of record such as [Paddle](https://www.paddle.com/pricing) or
   [Dodo Payments](https://dodopayments.com/pricing), and confirm first that they accept a seller in India.
4. **Which domain** sends the email and holds the invoice pages?
