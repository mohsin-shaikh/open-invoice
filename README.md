# Open Invoice

Invoicing that people and AI agents use through the same page. Your books stay in a SQLite file you own.

There is no account to create. You pick a file on your computer, and the app keeps your clients, invoices and payments in it. An assistant can do the same work from a typed command, using the same buttons and fields you would.

![The home page with sample books: money owed, overdue invoices, unbilled work and a chart of sales by month](docs/home.png)

## What it does

- **Billing:** invoices, sales receipts, credit notes, payments and client credit, in more than one currency. Print any invoice or save it as a PDF.
- **Reports:** aging, profit, tax, and sales by client or item.
- **Optional modules:** switch on only what your business needs.

| Module | What it's for |
| --- | --- |
| Quotes | Send a price before the work, then turn an accepted quote into an invoice. |
| Recurring | Make draft invoices on a schedule, for you to check and issue. |
| Expenses | Record what you spend and bill it back to clients. |
| Time | Track hours on projects and bill them. |
| Stock | Count what you have on hand and see when to reorder. |

![An issued invoice in the app](docs/invoice.png)

## Run it locally

You need Node 24 (24.15 or later).

```sh
git clone https://github.com/mohsin-shaikh/open-invoice.git
cd open-invoice
npm install
npm run dev
```

This starts the app and, on your computer, the Worker and its database. No Cloudflare account is needed.

Open http://localhost:5173. To look around with data already in it, choose **Open database…** and pick `sample/books.db`. The app saves changes to the file you open, so use a copy if you want to keep the sample as it is.

Everything except the assistant works without any setup.

## Where your books are kept

In browsers that let a page save to a file you pick, such as Chrome and Edge, your books are a normal `.db` file on your computer. In other browsers that support it, they're kept in the browser's own storage, and you can download a copy.

## The assistant

Type a command such as "add a client called Acme, info@acme.com". A hosted model picks the actions, and the app checks them and carries them out on the page.

- **It asks first.** Deleting a draft, voiding an invoice or recording a payment waits for your approval.
- **It's off until you turn it on.** You need an access code from whoever runs the server.
- **It sends little.** The server and model provider get your command as typed, the kind of page that's open and today's date. A command can include a client's name, email or an amount. Your books, the page's contents and the chat history are not sent.

To set it up on your computer, copy the example settings:

```sh
cp .dev.vars.example .dev.vars
```

Then fill in three values in `.dev.vars` and restart:

| Name | Value |
| --- | --- |
| `ASSISTANT_PROVIDER` | `openai`, `anthropic` or `google` |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` | The key for that provider |
| `ACCESS_CODES` | One or more codes you make up, 20 characters or longer, separated by commas |

[server/README.md](server/README.md) lists the limits on commands and tokens. Set a spending limit with your provider too.

If you have a `server/.env` from an earlier version, move it to `.dev.vars` at the root. `PORT` and `STATIC_DIR` are no longer read.

### Other AI agents

The page offers its tools through standard [WebMCP](https://github.com/webmachinelearning/webmcp), in every build, in a browser that supports it. WebMCP is still an experiment in Chrome: to use it locally, use Chrome 149 or later and turn on `chrome://flags/#enable-webmcp-testing`. An outside agent such as Claude Code can then reach the tools through [Chrome DevTools MCP](https://developer.chrome.com/docs/devtools/agents/webmcp-debugging) started with `--categoryExperimentalWebmcp`, and work in the open page. It goes through the same approval step. [How it all fits together](docs/architecture.md) shows where this sits.

## Put it online

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mohsin-shaikh/open-invoice)

One click copies this repo to your GitHub or GitLab account, asks for the assistant's settings, creates a [D1](https://developers.cloudflare.com/d1/) database, then builds and deploys the app and its server as one [Cloudflare Worker](https://developers.cloudflare.com/workers/) at an HTTPS address. Later pushes to your copy are built and deployed too.

The app and the assistant fit in Cloudflare's [free plan](https://developers.cloudflare.com/workers/platform/pricing/), within its daily limits: requests for the app's files are free, and the assistant's requests and database use are counted. The [$5 a month plan](https://developers.cloudflare.com/workers/platform/pricing/#workers) raises those limits. The model provider bills you separately.

To deploy from your own computer instead, log in once, then create the database with a first deploy and apply its tables:

```sh
npx wrangler login
npm run build
npx wrangler deploy
npm run deploy
```

After that, `npm run build && npm run deploy` is enough. Add the settings as secrets, for example `npx wrangler secret put ACCESS_CODES`.

[Accounts](server/README.md#accounts) stay off until you set them up. With one, Settings → Cloud lets you send an invoice to a [page where a client sees it](server/README.md#the-invoice-page) and email the client its link and a PDF. Email needs a [domain set up](server/README.md#set-up-invoice-email) in Cloudflare Email Service, and on the free plan it only reaches addresses verified in your account.

## Development

```sh
npm test         # unit and in-app tests
npm run lint
npm run build    # type-check, then build to client/dist
```

- `client/`: the React app and its SQLite database, which runs in the browser with sql.js
- `server/`: the Cloudflare Worker (Hono) that runs the assistant and accounts; `wrangler.jsonc` serves the built app with it
- `packages/shared/`: money and document math, and the assistant's tools
- `eval/`: measures how many commands a model gets right ([how it works](eval/README.md))

## License

Copyright (c) 2026 Mohsin Shaikh. Licensed under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only).
