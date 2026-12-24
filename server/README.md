# Open Invoice server

The server runs the online assistant and serves the built app, so the app and the assistant share one address.

It takes one command and returns the tool calls a small hosted model picked. It doesn't receive or keep the books.
Each request carries the command as typed, the page's address (such as `/next/invoices/:id`), today's date and the
tool list's version. It keeps no commands, arguments or replies, and it logs none of them. Each log line has the time,
status, model, token counts, duration, the provider's HTTP status when a call fails, and the first 8 characters of a
hash of the access code. Nothing in the books is checked or run here; that happens in the browser.

## Settings

Put them in `server/.env`. Copy `server/.env.example` to start.

| Setting | Default | What it does |
| --- | --- | --- |
| `PORT` | `8787` | The port the server listens on |
| `ASSISTANT_PROVIDER` | empty (off) | `openai`, `anthropic` or `google` |
| `ASSISTANT_MODEL` | the provider's default: `gpt-6-luna`, `claude-haiku-5-5` or `gemini-3.5-flash-lite` | The model's name |
| `OPENAI_API_KEY` | none | Needed when the provider is `openai` |
| `ANTHROPIC_API_KEY` | none | Needed when the provider is `anthropic` |
| `GEMINI_API_KEY` | none | Needed when the provider is `google` |
| `ACCESS_CODES` | empty | Access codes for testers, comma separated, 20 characters or more each |
| `CODE_PER_MINUTE` | `20` | Commands each access code may send in a minute |
| `CODE_PER_DAY` | `300` | Commands each access code may send in one UTC day |
| `DAILY_TOKENS` | `2000000` | Tokens the whole server may use in one UTC day |
| `STATIC_DIR` | the repo's `client/dist` folder | The folder with the built app |

The assistant is on only when a provider is named and its key is set. With no access codes, the server refuses every
command.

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

That starts the app (Vite, port 5173) and this server (port 8787) together, and Ctrl+C stops both. Open
http://localhost:5173: Vite sends `/api` to the server, which restarts when its files change. To run just one, use
`npm run dev:client` or `npm run dev:server`. Put the settings in `server/.env`, and leave `PORT` at 8787, since Vite
expects the server there.

## Run it in production without Docker

```sh
npm ci
npm run build
npm run server
```

`npm run build` writes the app to `client/dist`, and `npm run server` reads `server/.env` and serves it.

## Run it with Docker

```sh
docker build -t open-invoice .
docker run --rm -p 8787:8787 --env-file server/.env open-invoice
```

The image runs as the `node` user and checks `/api/health`. The settings are read when the container starts, not
built into the image, and `.dockerignore` keeps every `.env` file out of it.

## Before it's public

- **HTTPS.** When the server isn't on localhost, put HTTPS in front of it. Access codes travel in a header.
- **One copy.** The counts are kept in memory, so run one copy. A restart starts them again.
- **Spending limit.** Set a monthly spending limit at the provider. The server's daily budget is kept in memory and starts again on a restart, so the provider's limit is the real stop.
- **Google keys.** Use a key from a paid project. Google's free tier may use what's sent to improve its products.

The code is AGPL-3.0, so someone who runs a changed version for others must offer them its source.
