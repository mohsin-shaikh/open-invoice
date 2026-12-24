# Architecture

How the invoice app, its agent bridge and the assistant fit together. Everything here
is in the code on this branch, except where a part is marked **future**.

## The whole picture

```mermaid
flowchart LR
  subgraph Browser["Browser tab (localhost:5173)"]
    direction TB
    UI["App pages<br/>Home · Invoices · Clients · more<br/>(React + ui-sdk)"]
    Store["Store<br/>useQuery · write, over SQLite (sql.js)"]
    File[("books.db<br/>a picked file, or browser storage")]
    Bridge["Agent bridge: window.agent<br/>snapshot · query · act<br/>(client/src/agent/agent.ts)"]
    Approval["Approval dialog<br/>(askPerson, for marked steps)"]
    Box["Assistant chat panel<br/>AssistantPanel.tsx + chat.ts"]
    Runner["Runner<br/>checks the plan, runs it step by step<br/>(runner.ts, plan.ts, page.ts)"]
    Planner["Planner<br/>(planner.ts, hosted.ts)"]
    Steps["Calls to steps<br/>(planCommand.ts, callSteps.ts, online/)"]
    Relay["WebMCP relay widget (dev only)<br/>@mcp-b/webmcp-local-relay"]
  end

  Server["Our server (Hono)<br/>and a small hosted model"]
  LocalRelay["Local relay CLI<br/>ws://127.0.0.1:9333–9348"]
  OutsideAI["Outside AI tools<br/>(e.g. Claude Code via .mcp.json)"]

  UI <--> Store --> File
  Bridge -- "reads and drives the components" --> UI
  Bridge -- "asks first for marked steps" --> Approval
  Box --> Runner
  Runner -- "snapshot (labels only)" --> Bridge
  Runner -- "act (steps)" --> Bridge
  Runner --> Planner
  Planner -- "command, kind of page, date<br/>(only once it's turned on)" --> Server
  Planner --> Steps
  Bridge -- "WebMCP tools" --> Relay
  Relay <-- "WebSocket" --> LocalRelay
  LocalRelay <--> OutsideAI
```

## The parts

**App pages and store.** `client/src/app/App.tsx` opens a database, then matches the pages: the core ones
(`client/src/core`) and those of the modules switched on (`client/src/modules`). Pages read with `useQuery` and
write with `store.write` (`client/src/db/hooks.ts`), calling functions in `client/src/db/repos`. The store
keeps a SQLite database in memory (sql.js) and saves it to a `books.db` file the person picks, through the
browser's File System Access API, or keeps it in browser storage where files can't be picked. It rereads only
the areas a save changed, lets one tab edit at a time, and keeps dated backups.

**Database schema.** `client/src/db/schema.ts` defines the tables. Invoices, quotes, credit notes and the other
papers share one `documents` table with `document_lines`. Money is a whole number in the currency's smallest
unit. Triggers (`triggers.ts`) protect issued documents, views (`views.ts`) work out balances, and every
change is recorded so it can be replayed (`replay.ts`). The math is in `packages/shared`.

### Changing the schema

A books file keeps its version in `user_version`. Opening an older one, from version 7 on, upgrades it in
memory (`migrations.ts`); the file changes on the next save, and a copy of the original goes to the backups
first. To change a table, index, trigger or view:

1. Change `schema.ts`, `triggers.ts` or `views.ts`, and raise `SCHEMA_VERSION` by 1.
2. Add `{ to: SCHEMA_VERSION, up }` to `migrations`. `up` changes tables and data only, in literal SQL, and
   imports no current definitions. Indexes, triggers and views are dropped before the steps and made again
   after them, so a change to only those needs an empty `up`.
3. To do more than `ALTER TABLE` can, create the new table under another name, copy the rows, drop the old
   one and rename the new one. Foreign keys are off meanwhile and checked before the commit.
4. Don't edit a released step or `fixtures/v7.sql`. `migrations.test.ts` fails when an upgraded version 7
   file doesn't match a new one.

Known limit: steps don't write to the `changes` log, so changes made before an upgrade can't simply be
replayed on the newer schema. Cloud B has to start from a full copy.

**Agent bridge (`window.agent`).** `client/src/agent/agent.ts` creates the ui-sdk bridge. It can list the
page's components by label (`snapshot`), find components and their choices (`query`), and run
steps on them (`act`), such as `{ ref: "Client name", action: "setValue", args: ["Acme"] }`. Steps
on anything marked `data-agent-confirm`, such as deleting a draft, wait for the approval dialog
(`askPerson`). No caller, the assistant included, can skip it, because the check lives in the
bridge's `allow`. In dev builds the bridge is also on `window.agent`.

**Assistant chat panel.** `client/src/assistant/AssistantPanel.tsx` is a chat docked on the right of every
page. It shows unless `?assistant=off` hides it. `App.tsx` renders it next to the routed page, not inside it,
so changing pages never unmounts it, and it collapses to a round button in the corner (Escape or the arrow
button; the choice is kept in `localStorage`). On wide screens the page makes room for it; below 64rem it
lies over the page. The person turns the assistant on with an access code, in the panel or in Settings →
Assistant, after reading what's sent (`setup.ts`, `AssistantSetup.tsx`). Nothing is sent before that. The
conversation lives in `client/src/assistant/chat.ts`, a store outside React: a command keeps running while the
panel is collapsed or the runner changes pages, Stop ends it before its plan runs, and the last 60 messages
are kept in `localStorage` across reloads (a run cut off by a reload reads as stopped). Each reply
can open to show the steps that ran, the time taken and, when a plan couldn't be used, why. The panel is marked
`data-agent-hidden`, so the planner reads the page, never the chat.

**The model, through our server.** `planner.ts` sends the command, the kind of page and today's date
(`hosted.ts`) to the server in `server/`, which holds the provider's key, prompt and limits
([phase-9.md](phase-9.md)). The model answers with function calls from `ONLINE_TOOLS`
(`packages/shared`). When no answer arrives, nothing on the page has changed: the reply says why, and the
command goes back into the message box. The rest of the app works without the server.

**Calls to steps.** The model only picks tools and pulls out values; the steps are always ours.
`planCommand.ts` drops a call said twice, turns the rest into bridge steps for the page they're on, and checks
them (at most 40 steps and one delete or void). `online/` maps the tools for the whole app
([phase-10.md](phase-10.md)), and `callSteps.ts` the first ones, for invoices and clients. For example,
`add_client` on the home page becomes: go to "Clients", press "New client", set "Client name", "Client email"
and "Billing address line 1", press "Save". A call that needs an open invoice (`add_line_item`, `set_tax`,
`set_due_date`, `set_discount`) starts a new one when none is open, named for a client the command gives
("invoice for Acme …", "bill Acme …"), and only when the words ask for invoice work (invoice, bill, line or
item, or an amount for a line item) and name no invoice number. When the model leaves a line item's rate out,
the command's own words decide: a lone amount is the rate with quantity 1, and "3 x 120" or "3 at 120" give
both. A command that only asks to see a page ("Can you show me my clients?", "clients") goes there without a
model. If the model answers a change request with `add_client`, the words decide that it's an edit: the client
the words name, the one that's open, or the one the conversation was last about. A call for a function that
doesn't exist is skipped, and when nothing could be done the answer says why.

**Runner.** `client/src/assistant/runner.ts` reads the page (`snapshot`, cut to labels by `page.ts`),
gets a checked plan from the planner, fills in its dates and amounts (`plan.ts`), and runs it with `act`, one press at a time, waiting for each new page. Model
output never touches the page directly.

**WebMCP relay (dev only).** `client/src/agent/agent.ts` also registers the bridge's three tools with
WebMCP (`registerTools`, with the `@mcp-b/global` polyfill), so outside AI tools can use the same
bridge and the same approval dialog. `client/src/agent/relay.ts` adds the relay widget, which looks for a
local relay program on ports 9333 to 9348 and connects to it over a WebSocket; `.mcp.json` starts
that program for an MCP client. `?relay=off` stops the port search.

## One command: "add a client called Acme, info@acme.com"

```mermaid
sequenceDiagram
  actor P as Person
  participant AB as Chat panel
  participant R as Runner
  participant Pl as Planner
  participant S as Server + model
  participant B as window.agent
  participant App as App + store

  P->>AB: types the command, presses Enter
  AB->>R: runCommand(command)
  R->>B: snapshot()
  B-->>R: components on the page
  R->>Pl: command + page
  Pl->>S: command, kind of page, date
  S-->>Pl: [add_client(name: Acme, email: info@acme.com)]
  Pl-->>R: plan: New client, Client name, Client email, Save
  R->>R: fill in dates and amounts
  R->>B: act([press New client])
  B->>App: opens the new client page
  R->>B: act([set Client name, set Client email, press Save])
  B->>App: fills the form and saves
  App-->>App: store writes books.db
  R-->>AB: Done
  AB-->>P: "Done.", and the steps and time under it
```

A delete goes the same way, except that `act` stops at the delete step until the person answers
the approval dialog. If they say no, the run ends and the model doesn't get another try.

## The eval harness (Node)

```mermaid
flowchart LR
  Cmds["eval/commands.json<br/>24 commands × 3 wordings"]
  Pages["eval/pages.json<br/>labels of each start page"]
  RunModel["npm run eval<br/>eval/run-model.ts"]
  Server["The server's own route<br/>(a hosted model, or a fake one)"]
  Results[("eval/results/*.json<br/>(not in git)")]
  E2E["npm run eval:e2e<br/>eval/e2e.test.tsx"]
  AppTest["Real app in Vitest + jsdom<br/>with an in-memory database"]

  Cmds --> RunModel
  Pages --> RunModel
  RunModel --> Server
  RunModel -- "plan score" --> Results
  Results --> E2E
  Cmds --> E2E
  E2E --> AppTest
```

`npm run eval` sends every wording through the server's own route, plans the answer as the browser does, and
scores each plan against the expected one. `npm run eval:e2e` replays
those plans in the real app and checks what was saved, and fails if anything was deleted without
the approval dialog. Every `npm test` also runs each expected plan end to end and checks that
`pages.json` still matches the real page labels. See `eval/README.md` for commands and results.

## Future (not built)

- **Bridge gaps** listed in section 7 of [in-browser-model-plan.md](in-browser-model-plan.md), such as saves
  that report the invoice number.
