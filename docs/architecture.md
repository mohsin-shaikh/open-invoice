# Architecture

How the invoice app, its agent bridge and the on-device assistant fit together. Everything here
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
    Planner["Planner + app tools<br/>(choose.ts, hosted.ts)<br/>(needle/planner.ts, needle/tools.ts)"]
    subgraph Worker["Web Worker (needle.worker.ts)"]
      direction TB
      Needle["Needle 3 decoder<br/>tokenizer · engram hashing · greedy decode<br/>(needle/model.ts)"]
      ORT["onnxruntime-web 1.30<br/>CPU: WASM, up to 4 threads<br/>or WebGPU (?assistant=webgpu)"]
    end
    Relay["WebMCP relay widget (dev only)<br/>@mcp-b/webmcp-local-relay"]
  end

  HF[("Hugging Face<br/>needle3.cact 35 MB + graph 1.8 MB<br/>kept in Cache Storage")]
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
  Planner -- "command, kind of page, date<br/>(only if Online is chosen)" --> Server
  Planner -- "system line + tools + command" --> Worker
  Needle --> ORT
  Worker -- "first load" --> HF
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
lies over the page. The person chooses the online model or the on-device one (`choose.ts`, and
[phase-9.md](phase-9.md)). The conversation lives in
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
`find_invoice`, `mark_paid`, `delete_invoice`, `delete_draft`, `add_client`, `update_client`, `delete_client`,
`go_to_page`) and turns each call into bridge steps for the page it's on. For example, `add_client`
on the home page becomes: go to "Clients", press "New client", set "Client name", "Client email" and
"Billing address line 1", press "Save". The model only picks the tool and pulls out the values; the steps are always ours.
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
  Pl-->>R: plan: New client, Client name, Client email, Save
  R->>R: check the plan (steps, deletes, values)
  R->>B: act([press New client])
  B->>App: opens the new client page
  R->>B: act([set Client name, set Client email, press Save])
  B->>App: fills the form and saves
  App-->>App: store writes books.db
  R-->>AB: Done
  AB-->>P: "Done.", and the steps, time and tokens/s under it
```

A delete goes the same way, except that `act` stops at the delete step until the person answers
the approval dialog. If they say no, the run ends and the model doesn't get another try.

## The eval harness (Node)

```mermaid
flowchart LR
  Cmds["eval/commands.json<br/>24 commands × 3 wordings"]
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
- **Bridge gaps** listed in the plan's section 7, such as saves that report the invoice number.
