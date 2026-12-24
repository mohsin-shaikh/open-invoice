# Agent notes

## ui-sdk

Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read `node_modules/@ui-sdk/react/docs/llms.txt`.

To build a new component, also search `node_modules/@ui-sdk/react/docs/core.md` by heading, and read `node_modules/@ui-sdk/react/docs/rendering.md` next to it.

## Code layout

- `client/src/app`: routes (`App.tsx`) and the layout every page shares (`Root.tsx`).
- `client/src/invoices`: the invoice model (`invoice.ts`), its components, and the list, create and edit pages.
- `client/src/storage`: the SQLite database (sql.js), the file it's saved to (File System Access), and the store pages read and write through (`useStore`).
- `client/src/agent`: the agent bridge, its WebMCP tools, the dev-only relay, and the approval dialog.
- `client/src/theme`, `client/src/shared`, `client/src/styles`: the color scheme, hooks used by more than one feature, and global CSS.
- `client/src/test`: Vitest setup, the in-memory file that stands in for File System Access, and render helpers.

Tests sit next to what they test. Pages get data only through `useStore()` from `client/src/storage/store.ts`, never from `db.ts` directly.
