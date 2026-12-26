# Open Invoice server

The server runs the online assistant. It's a Cloudflare Worker, deployed with the built app's files, so the app and
the assistant share one address. `wrangler.jsonc` at the root of the repo describes both.

It takes one command and returns the tool calls a small hosted model picked. It doesn't receive or keep the books.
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

The assistant is on only when a provider is named and its key is set. With no access codes, the server refuses every
command. If a setting can't be read, every `/api` request answers 500, the log says which setting, and the app's
pages still load.

## The database

The counts are kept in the D1 database bound as `DB`. Its tables come from the SQL files in `server/migrations`,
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
