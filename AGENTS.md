# Agent notes

## ui-sdk

Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read `node_modules/@ui-sdk/react/docs/llms.txt`.

To build a new component, also search `node_modules/@ui-sdk/react/docs/core.md` by heading, and read `node_modules/@ui-sdk/react/docs/rendering.md` next to it.

## Code layout

- `client/src/app`: the app. `AppRoot.tsx` sets up the router, `App.tsx` opens a database and matches the pages.
- `client/src/core`: the pages everyone gets, and the shell, lists, forms and fields they share.
- `client/src/modules`: the pages a business can switch on (quotes, recurring, expenses, time, stock).
- `client/src/db`: the SQLite database (sql.js), the file it's saved to, and the store pages read and write through. The queries and writes for each area are in `db/repos`.
- `client/src/agent`: the agent bridge, its WebMCP tools, the dev-only relay, and the approval dialog.
- `client/src/invoicePage`: the page a client opens at `/i/<token>`, its own entry (`client/invoice.html`). It draws `core/paper` and must not import the app, `db` or ui-sdk.
- `client/src/assistant`: the assistant panel, what it asks the server's model, the steps each answer becomes, and the plan runner.
- `client/src/cloud`: sending invoices online: the server's routes, the sync that keeps it right, and what Send, the links and Settings → Cloud do. Its SQL is in `db/repos/cloud.ts`.
- `client/src/offline`: what registers the service worker (`client/public/sw.js`).
- `client/src/theme`, `client/src/shared`, `client/src/styles`: the color scheme, icons, and global CSS.
- `client/src/test`: Vitest setup, the in-memory file that stands in for File System Access, and render helpers.
- `packages/shared`: money and document math, and the assistant's tools, used by the app and the server.
- `server`: the Cloudflare Worker that runs the assistant, deployed with the built app (`wrangler.jsonc`). Its D1 migrations are in `server/migrations`.

Tests sit next to what they test. Pages read with `useQuery` and write with `useStore().write`, both from `client/src/db/hooks.ts`, calling functions in `client/src/db/repos`. Pages don't write SQL or open the database themselves.
