# Architecture

How the invoice app, its agent bridge and the on-device assistant fit together. Everything here
is in the code on this branch, except where a part is marked **future**.

## The whole picture

```mermaid
flowchart LR
  subgraph Browser["Browser tab (localhost:5173)"]
    direction TB
    UI["App pages<br/>Dashboard · Invoices · Clients<br/>(React + ui-sdk)"]
    Store["Store<br/>useStore() over SQLite (sql.js)"]
    File[("invoices.db<br/>File System Access")]
    Bridge["Agent bridge: window.agent<br/>snapshot · query · act<br/>(client/src/agent/agent.ts)"]
    Approval["Approval dialog<br/>(askPerson, for deletes)"]
    Box["Assistant chat panel (dev only)<br/>AssistantPanel.tsx + chat.ts"]
    Runner["Runner<br/>checks the plan, runs it step by step<br/>(runner.ts, plan.ts, page.ts)"]
    Planner["Needle planner + app tools<br/>(needle/planner.ts, needle/tools.ts)"]
    subgraph Worker["Web Worker (needle.worker.ts)"]
      direction TB
      Needle["Needle 3 decoder<br/>tokenizer · engram hashing · greedy decode<br/>(needle/model.ts)"]
      ORT["onnxruntime-web 1.30<br/>CPU: WASM, up to 4 threads<br/>or WebGPU (?assistant=webgpu)"]
    end
    Relay["WebMCP relay widget (dev only)<br/>@mcp-b/webmcp-local-relay"]
  end

  HF[("Hugging Face<br/>needle3.cact 35 MB + graph 1.8 MB<br/>kept in Cache Storage")]
  LocalRelay["Local relay CLI<br/>ws://127.0.0.1:9333–9348"]
  OutsideAI["Outside AI tools<br/>(e.g. Claude Code via .mcp.json)"]

  UI <--> Store --> File
  Bridge -- "reads and drives the components" --> UI
  Bridge -- "asks first for marked steps" --> Approval
  Box --> Runner
  Runner -- "snapshot (labels only)" --> Bridge
  Runner -- "act (steps)" --> Bridge
  Runner --> Planner
  Planner -- "system line + tools + command" --> Worker
  Needle --> ORT
  Worker -- "first load" --> HF
  Bridge -- "WebMCP tools" --> Relay
  Relay <-- "WebSocket" --> LocalRelay
  LocalRelay <--> OutsideAI
```

## The parts

**App pages and store.** The pages (`client/src/invoices`, `client/src/clients`, `client/src/dashboard`) read and write
data only through `useStore()` (`client/src/storage/store.ts`). The store keeps a SQLite database in
memory (sql.js) and saves it to an `invoices.db` file the person picks, through the browser's File
System Access API.

**Database schema.** `client/src/storage/billingSchema.ts` defines `organizations`, `clients`, `tax_rates`,
`products`, `invoices`, `invoice_items`, `payments` and `invoice_events`; `recurring` comes from an
earlier migration in `client/src/storage/db.ts`. Totals and payments are whole numbers in the currency's
smallest unit; prices, quantities and rates are decimal text. Each invoice keeps a copy of both
parties' details. `recalculate` refreshes its totals and status after every save, and `markOverdue`
runs when a file opens. Nothing uses `tax_rates`, `products` or the `void` status yet.

**Agent bridge (`window.agent`).** `client/src/agent/agent.ts` creates the ui-sdk bridge. It can list the
page's components by label (`snapshot`), find components and their choices (`query`), and run
steps on them (`act`), such as `{ ref: "Client name", action: "setValue", args: ["Acme"] }`. Steps
on anything marked `data-agent-confirm`, such as deleting an invoice, wait for the approval dialog
(`askPerson`). No caller, the assistant included, can skip it, because the check lives in the
bridge's `allow`. In dev builds the bridge is also on `window.agent`.

**Assistant chat panel (dev only).** `client/src/assistant/AssistantPanel.tsx` is a chat docked on the
right of every page, turned on with `?assistant` in the address. `Root.tsx` renders it next to the
routed page, not inside it, so changing pages never unmounts it, and it collapses to a round button
in the corner (Escape or the arrow button; the choice is kept in `localStorage`). On wide screens
the page makes room for it; below 64rem it lies over the page. The conversation lives in
`client/src/assistant/chat.ts`, a store outside React: a command keeps running while the panel is
collapsed or the runner changes pages, Stop ends it before its plan runs, and the last 60 messages
are kept in `localStorage` across reloads (a run cut off by a reload reads as stopped). Each reply
can open to show the steps that ran, the time and tokens per second, and, when a reply couldn't be
used, why and the raw replies. The footer shows Needle's load progress, device, threads and
cross-origin isolation. The worker is a module-level singleton (`model.ts`) that starts loading when
the page is idle, so it's warmed up once per visit. The panel is marked `data-agent-hidden`, so
the planner reads the page, never the chat.

**Worker and runtime.** Needle runs in a Web Worker (`client/src/assistant/needle/needle.worker.ts`), so
the page never waits on it. On first use it downloads Cactus Compute's `needle3.cact` archive and
the ONNX graph from the Apache 2.0 port `mrfakename/needle3-ONNX`, keeps both in Cache Storage, and
rebuilds the graph's weights from the archive in memory (`cact.ts`, `weights.ts`). It runs on
onnxruntime-web: on the CPU (WebAssembly) by default, with up to 4 threads when the page is
cross-origin isolated (the dev server sends the COOP and COEP headers), or on WebGPU with
`?assistant=webgpu`. After loading, it reads the system line and tools once (warm-up), so later
commands only pay for their own words. Requests run one at a time.

**Needle 3 and the app tools.** Needle 3 (121M parameters, Apache 2.0) is a tool-calling model: given
a list of tools and a command, it answers with a list of function calls. `needle/tools.ts`
defines app-level tools (`create_invoice`, `add_line_item`, `set_tax`, `set_currency`,
`set_due_date`, `set_discount`, `set_notes`, `pick_client`, `save_invoice`, `open_invoice`,
`find_invoice`, `mark_paid`, `delete_invoice`, `add_client`, `update_client`, `delete_client`,
`go_to_page`) and turns each call into bridge steps for the page it's on. For example, `add_client`
on the dashboard becomes: press "New client", set "Name", "Email" and "Address", press "Add
client". The model only picks the tool and pulls out the values; the steps are always ours.
A call that needs an open invoice (`add_line_item`, `set_tax`, `set_due_date`, `set_discount`)
starts a new one when none is open, named for a client the command gives ("invoice for Acme …",
"bill Acme …"), once per command, and only when the words ask for invoice work (invoice, bill,
line or item, or an amount for a line item) and name no invoice number. When the model leaves a line item's rate out, the command's
own words decide: a lone amount is the rate with quantity 1, and "3 x 120" or "3 at 120" give
both (`amountsIn` and `clientIn` in `tools.ts`). A command that only asks to see a page ("Can you
show me my clients?", "clients") goes there without asking Needle (`pageAskedFor`). `update_client`
changes a saved client. If Needle still answers a change request with `add_client`, the words
decide that it's an edit: the client the words name, the one that's open, or the one the
conversation was last about (the chat passes it in as `lastClient`). `find_invoice` opens the
invoice, then the runner reads the form and says the number, client, status and due date.

**Rounds loop.** `needle/planner.ts` asks Needle once, then again with what's done ("Already done:
… If that covers it, call no function."), for up to 3 rounds. It stops when a round adds nothing
new; a call that only differs by empty arguments (`rate: null`) counts as a repeat. Calls like
`create_invoice` count once per command, so a second round can't make a second invoice. A call for
a function that doesn't exist is skipped, and a reply with only such calls answers "I can't do that
here yet." When nothing could be done, the answer says why. The `feedback` option also tells Needle
what couldn't be done; it's off until an eval run shows it helps (`npm run eval -- --feedback`).

**Invoices billed by name.** An invoice whose client was typed into "Client name" (as the assistant
does) rather than picked from "Saved client" is linked to the one saved client with that name,
ignoring case and spaces, whenever an invoice or client is saved and when a file opens
(`linkByName` in `client/src/storage/db.ts`), so client counts include it.

**Runner.** `client/src/assistant/runner.ts` reads the page (`snapshot`, cut to labels by `page.ts`),
gets a plan from the planner, checks it (`plan.ts`: at most 20 steps, at most one delete, dates and
amounts filled in), and runs it with `act`, one press at a time, waiting for each new page. Model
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
  participant Pl as Needle planner
  participant W as Worker (Needle 3)
  participant B as window.agent
  participant App as App + store

  P->>AB: types the command, presses Enter
  AB->>R: runCommand(command)
  R->>B: snapshot()
  B-->>R: components on the page
  R->>Pl: command + page labels
  Pl->>W: system line + tools + command
  W-->>Pl: [add_client(name: Acme, email: info@acme.com)]
  Pl->>W: same, plus "Already done: add_client(…)"
  W-->>Pl: same call again (dropped) or nothing
  Pl-->>R: plan: New client, Name, Email, Add client
  R->>R: check the plan (steps, deletes, values)
  R->>B: act([press New client])
  B->>App: opens the new client page
  R->>B: act([set Name, set Email, press Add client])
  B->>App: fills the form and saves
  App-->>App: store writes invoices.db
  R-->>AB: Done
  AB-->>P: "Done.", and the steps, time and tokens/s under it
```

A delete goes the same way, except that `act` stops at the delete step until the person answers
the approval dialog. If they say no, the run ends and the model doesn't get another try.

## The eval harness (Node)

```mermaid
flowchart LR
  Cmds["eval/commands.json<br/>18 commands × 3 wordings"]
  Pages["eval/pages.json<br/>labels of each start page"]
  RunModel["npm run eval<br/>eval/run-model.ts"]
  NodeNeedle["Needle 3 on onnxruntime-node<br/>eval/needle-node.ts<br/>(files in eval/.cache)"]
  Results[("eval/results/*.json<br/>(not in git)")]
  E2E["npm run eval:e2e<br/>eval/e2e.test.tsx"]
  AppTest["Real app in Vitest + jsdom<br/>with an in-memory database"]

  Cmds --> RunModel
  Pages --> RunModel
  RunModel --> NodeNeedle
  RunModel -- "plan score" --> Results
  Results --> E2E
  Cmds --> E2E
  E2E --> AppTest
```

`npm run eval` runs every wording through the same planner and tools the browser uses, with Needle
on onnxruntime-node, and scores each plan against the expected one. `npm run eval:e2e` replays
those plans in the real app and checks what was saved, and fails if anything was deleted without
the approval dialog. Every `npm test` also runs each expected plan end to end and checks that
`pages.json` still matches the real page labels. See `eval/README.md` for commands and results.

## Future (not built)

- **Fine-tuning** Needle for this app's commands, if clearer tool descriptions don't lift the score
  past 85% (see `docs/in-browser-model-plan.md`).
- **A hosted model first, Needle as the fallback**, through a Hono server that also serves the app.
  Proposed in [phase-9.md](phase-9.md). It replaces the earlier idea of running Needle on a server.
- **Production use** of the assistant: it's in dev builds only. A production host would need the
  COOP and COEP headers, and onnxruntime-web's thread file served next to the worker.
- **Bridge gaps** listed in the plan's section 7, such as saves that report the invoice number.
