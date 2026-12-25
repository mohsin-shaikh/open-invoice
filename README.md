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

Open http://localhost:5173. To look around with data already in it, choose **Open database…** and pick `sample/books.db`. The app saves changes to the file you open, so use a copy if you want to keep the sample as it is.

Everything except the assistant works without any setup.

## Where your books are kept

In browsers that let a page save to a file you pick, such as Chrome and Edge, your books are a normal `.db` file on your computer. In other browsers that support it, they're kept in the browser's own storage, and you can download a copy.

## The assistant

Type a command such as "add a client called Acme, info@acme.com". A hosted model picks the actions, and the app checks them and carries them out on the page.

- **It asks first.** Deleting a draft, voiding an invoice or recording a payment waits for your approval.
- **It's off until you turn it on.** You need an access code from whoever runs the server.
- **It sends little.** The server and model provider get your command as typed, the kind of page that's open and today's date. A command can include a client's name, email or an amount. Your books, the page's contents and the chat history are not sent.

To set it up, copy the example settings:

```sh
cp server/.env.example server/.env
```

Then fill in three values in `server/.env` and restart:

| Name | Value |
| --- | --- |
| `ASSISTANT_PROVIDER` | `openai`, `anthropic` or `google` |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` | The key for that provider |
| `ACCESS_CODES` | One or more codes you make up, 20 characters or longer, separated by commas |

`server/.env.example` also lists the limits on commands and tokens. Set a spending limit with your provider too.

### Other AI agents

In development, the page also offers its tools through [WebMCP](https://github.com/webmachinelearning/webmcp), so an outside agent such as Claude Code can work in the open page. It goes through the same approval step. [How it all fits together](docs/architecture.md) explains the relay it uses.

## Run it with Docker

One container serves the app and the assistant's server. Create `server/.env` as above first; the assistant stays off if you leave its values empty.

```sh
docker build -t open-invoice .
docker run --env-file server/.env -p 8787:8787 open-invoice
```

Then open http://localhost:8787.

## Development

```sh
npm test         # unit and in-app tests
npm run lint
npm run build    # type-check, then build to client/dist
```

- `client/`: the React app and its SQLite database, which runs in the browser with sql.js
- `server/`: a Hono server for the assistant, which also serves the built app
- `packages/shared/`: money and document math, and the assistant's tools
- `eval/`: measures how many commands a model gets right ([how it works](eval/README.md))

## License

Copyright (c) 2026 Mohsin Shaikh. Licensed under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only).
