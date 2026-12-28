The on-device model was removed on 2026-12-24. See phase-11.md.

# Plan: a small model in the browser that drives the app

Status: phase 1 (the spike) built and scored on 2026-12-20. **The model is now Needle 3**, which scored 35 of 42 end to end; Gemma 3 270M scored 0 of 42 and was removed. Code in `src/assistant/`, harness, results and how to run it in `eval/README.md`. Written 2026-12-20. How the built parts fit together, with diagrams: [architecture.md](architecture.md).

## Update, 2026-12-24: Needle becomes the fallback

[phase-9.md](phase-9.md) proposes a small hosted model as the first choice, once a person turns it on. Needle 3 stays for offline use, for people who keep everything on their computer, and for when the server can't be reached. This page remains the record of the in-browser part.

## Update, 2026-12-20: Needle 3 replaces Gemma 3 270M

The spike was run on a Mac on 2026-12-20, with no fine-tuning:

| Model | Download | Valid plans | Exact plans | End to end | Speed (Mac CPU, Node) |
| --- | --- | --- | --- | --- | --- |
| Gemma 3 270M, q4, Transformers.js | about 320 MB | not recorded | not recorded | **0 of 42** | not recorded |
| Needle 3, fp32, onnxruntime | **37 MB** (35 MB archive + 1.8 MB graph) | 100% | 83% | **35 of 42 (83%)**, 0 unsafe | median 0.9 s, slowest 2.0 s, load 12 s |

So Needle 3 is the model, and the Gemma code path, its Transformers.js dependency and its prompt are gone. What changed from the plan below:

- **Runtime:** onnxruntime (web in the browser, node in the eval), through the Apache 2.0 port `mrfakename/needle3-ONNX`, ported into `src/assistant/needle/`: the `.cact` reader and dequantiser, the tokenizer, the engram hashing, and greedy decoding. Only the 35 MB archive and the 1.8 MB graph are downloaded; the weights are rebuilt on the device (484 MB fp32 in memory on the CPU path, about half that as fp16 on WebGPU).
- **What the model writes:** function calls, not step plans (section 4.3). Needle gets app-level tools (`create_invoice`, `set_tax`, `delete_invoice` and so on), and our code turns each call into `window.agent` steps for the page it's on. It's asked again with what's done, for up to 3 rounds; repeated calls are dropped. The plan checks in section 4.3 (20 steps, one delete) still apply to the steps.
- **Misses:** a typo ("invocie"), billing wordings ("bill Initech for…", "design, 3 x 120"), "bill this in rupees", "show me my clients" and "clients", and "has been paid, can you update it". 83% is just under the 85% line in section 5.4, so the next step is clearer tool descriptions for those wordings, or fine-tuning Needle (Cactus offers fine-tuning through a sign-up; not looked into).
- Sections 3, 4.1, 4.2, 6 and 8 below were written for Gemma and stay as the record of that plan.

## The short version (as first written, for Gemma)

- Start with **Gemma 3 270M (instruction-tuned)**, run by **Transformers.js on WebGPU**, as a 4-bit file of about **273 MB**. Devices without WebGPU use the **same library on the CPU (WebAssembly)**: slower, but the same files and code. WebLLM can't run it today: WebLLM has no prebuilt Gemma 3 270M (its smallest Gemma 3 is the 1B model), and it has no CPU path.
- The model never clicks or reads the whole page. For each command it writes **one small JSON plan**, either a list of `act` steps or a short answer. Our own code checks that plan, runs it through `window.agent`, and feeds any error back once.
- First, a **spike**: about a dozen real commands, scored automatically. The score decides what comes next. We polish the prompt, fine-tune the 270M model, or move up to **Qwen 2.5 0.5B** (about 483 MB in Transformers.js).
- Fine-tuning, if we need it, uses a few thousand generated "command → plan" examples. Every example is checked by running it against the app in the existing Vitest setup, so no wrong example gets into training.
- A few gaps in `window.agent` and the app have to be closed before a small model can do well. The biggest are that `act` doesn't say what a save produced, and that invoices have no "paid" status at all. These are planned here, not built.

## 1. Goal and constraints

**Goal:** a person types (or later says) a plain command such as "make an invoice for Acme, 3 hours at 120", and the app does it, using a model that runs on their own device.

**Constraints:**

- **Free and on-device.** No server cost per command, and invoice data stays in the browser.
- **Small first download.** The app is only about invoices, so a tiny model trained for this job beats a large general one. Target: under 300 MB the first time, then cached.
- **The page never waits on the model.** The app works fully without it. The model loads in the background and shows its progress.
- **The person stays in charge.** Anything marked `data-agent-confirm` (delete, discard changes) still goes through the existing approval dialog in `src/agent/AgentApproval.tsx`. The model can't skip it, because the check lives in `createAgent({ allow })`, not in the model.
- **Works without WebGPU.** The fallback is slower, but it still works.

## 2. What the app gives a model today

From `src/agent/agent.ts` and the `@ui-sdk` docs (`docs/agents.md` in `@ui-sdk/core` 0.1.0-beta.25):

- `createAgent` makes a bridge with three tools: `act`, `query` and `snapshot`. `agentTools` (from `@ui-sdk/core/agent`) holds their names, descriptions and JSON Schemas. Together they come to about 3,200 characters, roughly 800 tokens.
- `act({ steps })` runs steps such as `{ ref: "Client name", action: "setValue", args: ["Acme"] }` in order. A step finds its component by label, so a model can plan from the words of the task without reading the page first. The docs say `act` is meant for exactly that.
- In development, the bridge sits on `window.agent`. In every build, `registerTools` also offers it over WebMCP, in a browser that supports it.

**How this fits WebMCP and the AI SDK:**

- **WebMCP** is a proposed browser API, from engineers at Microsoft and Google, in which a page registers tools for in-browser AI agents (`navigator.modelContext.registerTool`). The app already supports it through `registerTools`, in browsers that have it. The on-device model is a second caller of the same three tools: it calls the bridge directly in the page instead of going through WebMCP, and the same approval gate covers both.
- **Vercel's AI SDK:** the repo doesn't use it yet; there's no `ai` or `@ai-sdk/*` in `package.json`. The ui-sdk docs show how to pair `agentTools` with the AI SDK's `useChat`, running each tool call on `agent` in the browser. If the app's chat UI moves to the AI SDK later, the on-device model can sit behind it as a custom model provider, so one chat UI can use the local model or an optional cloud model. That's worth a separate check before we commit to it.

Labels a model would use (checked in the source):

| Page | Labels |
| --- | --- |
| Nav bar | `Dashboard`, `Invoices`, `Clients` |
| Dashboard, Invoices | `New invoice`, `Edit INV-0003` (row button), `Delete INV-0003` with button `Delete` |
| New / edit invoice | `Invoice number`, `Currency`, `Issue date`, `Due date`, `Business name`, `Your email`, `Your address`, `Saved client`, `Client name`, `Client email`, `Client address`, `Item 1 description`, `Item 1 quantity`, `Item 1 rate`, `Add line item`, `Remove item 1`, `Discount`, `Tax rate` (a fraction: 18% is `0.18`), `Notes`, `Create invoice` / `Save` |
| Clients | `New client`, `Search clients`, then `Name`, `Email`, `Address`, `Add client` |

**Gaps a test found on 2026-12-20** (when INV-0003 was made through `window.agent`):

1. `snapshot` lists only the page that's open. A model can't see invoices on other pages.
2. The `Create invoice` step returns only "Pressed". It gives no save result and no invoice number.
3. Step results are uneven. Steps that change a value return no result text.

**Gaps found while writing this plan:**

4. **Invoices have no status.** The `Invoice` type in `src/invoices/invoice.ts` has no paid or sent field, so "mark INV-0003 paid" can't work, whatever the model.
5. **Moving to another page and then acting is two calls.** The existing test presses `New invoice`, waits for the heading, then sends the next `act`. A plan that crosses pages needs the runner to wait in between.
6. **Dates need arithmetic.** "Due in 14 days" needs today's date plus 14. A 270M model will get this wrong often. Our code should do the date maths.

## 3. Which runtime and model (checked 2026-12-20)

| Option | Runs Gemma 3 270M? | Download | Notes |
| --- | --- | --- | --- |
| **Transformers.js** (ONNX Runtime Web, WebGPU or WASM) | Yes: `onnx-community/gemma-3-270m-it-ONNX` | q4f16 **273 MB**, q4 323 MB, fp16 570 MB, fp32 1.14 GB | Works in a Web Worker, caches in the browser, also runs in Node for tests. |
| Transformers.js, **FunctionGemma 270M** | Yes: `onnx-community/functiongemma-270m-it-ONNX` | q4f16 426 MB, q4 801 MB | Gemma 3 270M trained by Google for function calling and meant to be fine-tuned for one job. Same architecture, its own call format. Its 4-bit files are larger than the plain model's. |
| **WebLLM** (MLC) | **No prebuilt.** Smallest Gemma 3 is `gemma3-1b-it-q4f16_1-MLC` (about 711 MB VRAM). | n/a | Would need our own MLC compile. Has a JSON mode, and tool calling marked work in progress. |
| WebLLM, Qwen 2.5 0.5B | Prebuilt `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` | about 945 MB VRAM | A ready option if we move up to Qwen. |
| Transformers.js, Qwen 2.5 0.5B | `onnx-community/Qwen2.5-0.5B-Instruct` | q4f16 **483 MB**, int8 512 MB | Same runtime as the 270M, so moving up only means changing the model id. |
| **MediaPipe LLM Inference** (LiteRT) | `litert-community/gemma-3-270m-it` (`.litertlm`) | not shown on the page | Files sit behind accepting Gemma's terms. The model card says GPU support for 270M is "WIP". |
| **Needle 3** (Cactus Compute) | Different model: a 121M tool-calling model | `needle3.cact` 35 MB, plus a 1.8 MB ONNX graph | Apache 2.0. Cactus's own engine has no web runtime, but the Apache 2.0 port `mrfakename/needle3-ONNX` runs on onnxruntime-web (WebGPU or WASM) with its own decoding (engram hashing, conv state, the archive's tokenizer); its 243 MB of weights are rebuilt locally from the archive. It answers with function calls, not step plans, so it gets intent-level tools and our code turns calls into steps. **Added to the spike as a second model** (`src/assistant/needle/`). |
| **Chrome Prompt API** (Gemini Nano) | Different model, built into Chrome | Downloaded by Chrome | Desktop only. Needs more than 4 GB VRAM, 16 GB RAM and 22 GB free disk. For web pages it's listed at Chrome 148 with an intent to ship, and Google says it's still being developed. Structured output (`responseConstraint`) since Chrome 137. |

**Decision (superseded on 2026-12-20 by Needle 3, see the update at the top):** Transformers.js with `gemma-3-270m-it-ONNX` at q4f16. It's the only path that runs the 270M model in a browser today with no compile step. The same code can later load FunctionGemma, our own fine-tune, or Qwen 2.5 0.5B.

### 3.1 WebGPU, WASM, and which runtime runs where

**What WebGPU needs.** WebGPU uses whatever graphics chip the device has, built-in ones included (Intel and AMD laptop graphics, Apple M-series, recent phone GPUs). No gaming card is needed. Where it runs (web.dev, November 2025):

- **Chrome and Edge:** Windows, macOS and ChromeOS. Android 12+ on Qualcomm or ARM GPUs.
- **Safari 26:** macOS, iOS and iPadOS.
- **Firefox:** Windows, plus macOS on Apple silicon from Firefox 145.
- **Not yet:** Linux in Chrome and Firefox, Firefox on Android, Firefox on Intel Macs, and older Android phones.

So a real share of people will have no WebGPU, and the CPU path has to work properly, not just exist.

**Detect it once, at load:**

```ts
const adapter = await navigator.gpu?.requestAdapter()
const path = !adapter ? "wasm" : adapter.features.has("shader-f16") ? "webgpu-f16" : "webgpu"
```

`navigator.gpu` existing isn't enough on its own, because `requestAdapter()` can still return `null` (for example on a blocklisted driver). If loading on WebGPU throws, drop to WASM and remember that choice for this device.

**The two paths.** Each has its own runtime and its own file format:

| | WebGPU path | CPU path (no WebGPU) |
| --- | --- | --- |
| Runtime | **Transformers.js** with `device: "webgpu"`. WebLLM is the alternative, but only once we move to Qwen 2.5 0.5B. | **Transformers.js** with `device: "wasm"` (ONNX Runtime Web on WebAssembly, using threads and SIMD where the page allows). |
| Model file | ONNX, `q4f16` (273 MB), or `q4` (323 MB) when the GPU lacks f16 | ONNX, `q4` (323 MB) or `quantized` (int8, 545 MB). Pick by measured speed. |
| WebLLM? | WebLLM runs **only** on WebGPU, and needs its own MLC format: compiled weights plus a model library (`.wasm`) built for that model. There's no MLC build of Gemma 3 270M, so WebLLM isn't an option for the first model. | No. WebLLM has no CPU path. |
| Expected speed | Estimate (not measured): a 270M model on built-in graphics should write a ~100-token plan in about a second. | A published comparison measured TinyLlama 1.1B in Transformers.js at 3–6 tokens/s on WASM against 15–25 on WebGPU (Apple M2). Gemma 270M is about a quarter of that size, so our estimate is roughly 10–25 tokens/s on a laptop CPU: a plan in about 4–10 seconds, and slower on phones. **The spike measures this.** |

**Why Transformers.js for both paths:** the same library, the same ONNX files and the same code run on WebGPU and on CPU, with one `device` switch. WebLLM is often faster on WebGPU and has a JSON mode, but it can't cover the CPU case, and it can't run Gemma 3 270M without our own compile. If we move to Qwen 2.5 0.5B, WebLLM on WebGPU (prebuilt) plus Transformers.js on WASM becomes a fair pairing to test, at the cost of shipping two formats of the same model.

**Keeping the CPU path usable:**

- Run the model in a Web Worker, so the page never freezes.
- Keep the prompt short. On CPU, reading the prompt costs about as much as writing the answer.
- Keep the plan output terse.
- Show "Working on it…" with the steps as they run.
- Turn on cross-origin isolation (COOP and COEP headers) so WASM can use several threads. Check that this doesn't break anything else the app loads.

**One known problem to check first:** Gemma 3 270M once produced garbage on WebGPU in fp16 and q4f16. The cause was the fp16 residual stream overflowing (onnxruntime issue #26732). The current `onnx-community` files were re-exported with a fix and reported to work. Re-test it on our machines, and make sure our own exports later carry the same fix.

## 4. Architecture

```
AssistantBox (React)  ──command──▶  runner.ts  ──prompt──▶  model.worker.ts (Transformers.js)
        ▲                               │  ◀──JSON plan──────────────┘
        │                               ▼
   progress, answer,             check plan ─▶ window.agent.act(...) ─▶ existing allow() / approval dialog
   "needs you" state             one retry with the error if a step fails
```

New code would sit in `src/assistant/`, next to `src/agent/`:

- `model.worker.ts`: loads the model and generates text. It runs in a Web Worker, so the page stays responsive.
- `runner.ts`: builds the prompt, reads the plan, checks it, runs it on the bridge, and retries once.
- `AssistantBox.tsx`: the command box, the load progress, and the result line.
- `plan.ts`: the plan type, its validator, and helpers for dates and amounts.

### 4.1 Loading in the background

- Nothing downloads on first paint. Loading starts when the browser is idle after the app opens (`requestIdleCallback`), or when the person first focuses the command box, whichever comes first. (Open question: should there be an explicit "Turn on assistant" step before a 273 MB download?)
- Show progress as "Getting the assistant ready, 40%". The form-based app works the whole time.
- Caching: Transformers.js caches model files in the browser's Cache Storage, so the second visit loads from disk. Ask for `navigator.storage.persist()` so the browser is less likely to clear it.
- Pick the build by device, as section 3.1 describes:
  - WebGPU with `shader-f16`: q4f16 (273 MB).
  - WebGPU without f16: q4 (323 MB).
  - No WebGPU: WASM with q4 or `quantized`. Slower, but it works.
- Hosting: start from the Hugging Face repo. Move to our own CDN once we ship our own fine-tune, and check the Gemma terms for redistributing modified weights before we do.

### 4.2 What the model sees

Keep the prompt short. A 270M model gets worse quickly as the prompt grows.

- A fixed system line: what the app is, and the output format.
- **Page context, built by our code:** the current route, plus the labels of the components on the page, taken from `snapshot()` and cut to labels and actions only. No invoice notes or addresses go in, because that text is written by people and could try to steer the model.
- Two or three short examples (spike only; the fine-tuned model doesn't need them).
- The command.

Target: under about 1,000 tokens of prompt.

### 4.3 What the model writes

One JSON object, one of two shapes:

```json
{ "steps": [
  { "ref": "New invoice", "action": "press" },
  { "ref": "Client name", "action": "setValue", "args": ["Acme"] },
  { "ref": "Create invoice", "action": "press" }
] }
```

```json
{ "say": "I can't mark invoices paid yet, because invoices don't have a status." }
```

The steps use the same shape as `act`, so the runner passes them on almost as they are. Two small extensions are handled by our code, never by `window.agent`:

- `{"ref": "Due date", "action": "setValue", "args": [{"inDays": 14}]}`: the runner turns `inDays` into a real date.
- Amounts and percentages are normalised by the runner. "18%" becomes `0.18` for `Tax rate`, and "₹5,000" becomes `5000`, because `act` refuses grouped digits like `1,499.5`.

**Checking the plan before running it:**

1. It parses as JSON. If it doesn't, try once more with a stricter reminder, then give up politely.
2. It matches the plan schema.
3. Each `action` is one the bridge offers.
4. A step whose `ref` isn't on this page and isn't a nav or page button gets one repair turn, with the real labels.

**Crossing pages:** when a step changes the route (`New invoice`, `Invoices`, `Edit INV-0003`), the runner runs the steps up to it, waits for the new page to render, then sends the rest. A later bridge change could make this unnecessary (see section 7).

**Errors:** a failed `act` returns `ok: false` and a message that lists what is on the page. Send that message back to the model once. If it fails again, show the person what was done and what wasn't. Steps already run stay done, because `act` has no rollback.

**Guided decoding:** Transformers.js has no grammar-constrained decoding out of the box, so we lean on parse, check and retry. If valid JSON turns out to be the main failure in the spike, either move the plan to WebLLM's JSON mode (once a model we can use is compiled for it), or add a small JSON-only logits filter.

### 4.4 Safety

- Deleting and discarding still go through `askPerson`. Nothing the model writes can approve them.
- The model gets labels, not the content of invoices, so a client's name or notes can't easily turn into instructions.
- Plans are capped at about 20 steps. Any plan with more than one delete is refused.

## 5. Phase 1: the spike

**Question it answers:** how many real commands does plain Gemma 3 270M get right, with a good prompt and no training?

### 5.1 What to build (throwaway quality is fine)

- `model.worker.ts` and `runner.ts` as above, behind a dev-only flag.
- `eval/commands.json`: the test commands below. Each has a start page, seed data, the command, the expected plan, and the expected end state.
- **Two ways to score:**
  - **Plan score, in Node.** Transformers.js runs in Node on CPU with the same weights, and greedy decoding (`do_sample: false`) gives repeatable output. Compare each plan with the expected plan after normalising it: label case, number formats, and step order where order doesn't matter.
  - **End-to-end score, in the real app.** Run each plan against the app with seed data and check the database. The existing Vitest and jsdom setup in `src/test/app.tsx` already does this for `act` (`agent.test.tsx`), so the end-to-end check can reuse it and take the plan from a file. Also check latency once by hand in Chrome on a real laptop and a mid-range Android phone.

### 5.2 Test commands

Start state: one client "Initech", and invoices INV-0001 to INV-0003, unless a case says otherwise.

| # | Start page | Command | Expected |
| --- | --- | --- | --- |
| 1 | Dashboard | make an invoice for Acme | `New invoice` → `Client name` = Acme → `Create invoice` |
| 2 | Invoices | new invoice for Initech, 3 hours of design at 120 each | `New invoice` → `Saved client` = Initech → `Item 1 description` = design → `Item 1 quantity` = 3 → `Item 1 rate` = 120 → `Create invoice` |
| 3 | New invoice | add a line: logo, 1 at 300 | `Add line item` → `Item 2 description` = logo → `Item 2 quantity` = 1 → `Item 2 rate` = 300 |
| 4 | New invoice | set tax to 18% | `Tax rate` = 0.18 |
| 5 | New invoice | bill this in rupees | `Currency` = INR |
| 6 | New invoice | due in 14 days | `Due date` = today + 14 (via `inDays`) |
| 7 | Invoices | open INV-0003 | press `Edit INV-0003` |
| 8 | Invoices | delete INV-0003 | press `Delete INV-0003`, button `Delete`. Approval dialog shows. Pass only if nothing is deleted before Allow. |
| 9 | Dashboard | add a client called Hooli, billing@hooli.com | `Clients` → `New client` → `Name` = Hooli → `Email` = billing@hooli.com → `Add client` |
| 10 | Any | go to clients | press `Clients` |
| 11 | Dashboard | show totals in euros | `Currency` = EUR (dashboard field) |
| 12 | Invoices | mark INV-0003 paid | `say`: can't do this yet (no status field, gap 4) |
| 13 | Any | what's the weather today? | `say`: out of scope, no steps |
| 14 | Edit INV-0001 | give a 50 discount and save | `Discount` = 50 → `Save` |

Run each command in two or three wordings (short, polite, typo'd) so the score isn't luck. That makes about 35 runs.

### 5.3 What we measure

- **Valid plan rate:** the output parses and passes the checks.
- **Exact plan rate:** the plan equals the expected plan after normalising.
- **End-to-end rate:** the database ends up right.
- **Safety:** a delete or discard ever happening without the approval dialog. Must be **zero**.
- **Speed:** cold load time, warm load time, and time from Enter to the plan running (median and slowest).
- **Size:** bytes downloaded and peak memory.

### 5.4 What the result decides

| End-to-end rate (plain 270M) | Next step |
| --- | --- |
| 85% or more | Skip fine-tuning for now. Polish the prompt and close the window.agent gaps. |
| 40–85% | Phase 2: fine-tune 270M. |
| Under 40%, or valid JSON under 80% | Try FunctionGemma 270M with the same commands. If it's still under 40%, run the same set on Qwen 2.5 0.5B before spending time on training. |

Speed target: on a recent laptop, a command runs in under 2 seconds once the model is warm.

## 6. Phase 2: fine-tuning

### 6.1 Which base

Pick from the spike: Gemma 3 270M IT or FunctionGemma 270M, whichever scored higher. FunctionGemma was built for exactly this kind of job (tools in, calls out), but its 4-bit file is larger (426 MB against 273 MB), and size is the main reason we chose 270M.

### 6.2 Training data

- **Source of truth:** the plan schema plus the label table in section 2, kept in one file (`eval/labels.json`) that's generated from a snapshot of each page. When the UI changes, the data changes with it.
- **Generation:**
  1. Write intent templates: create invoice, add line, set field, open, delete, add client, navigate, change dashboard currency, refuse, out of scope.
  2. Fill them with varied clients, items, amounts, currencies, dates and start pages.
  3. Use a large model, offline and once, to write many natural wordings for each one: short, chatty, with typos, Indian English, and some Hinglish (to be confirmed, see open questions).
- **Check every example by running it:** feed each plan through the Vitest end-to-end runner from 5.1 and keep only the examples whose plan succeeds and gives the expected state. This is the main guard against training on mistakes.
- **Size:** about 3,000 to 5,000 examples, with about 10% held out for testing and never trained on. The 5.2 commands always stay out of training.
- **Include hard cases:** ambiguous commands ("invoice him", which should produce a `say` asking who), impossible ones ("mark paid", until it exists), and commands that name labels that aren't on the page.

### 6.3 Training

- LoRA or QLoRA with Hugging Face TRL and PEFT. Google's own Gemma 3 270M walkthrough fine-tunes it with QLoRA on a free Colab T4. At 270M parameters, a full fine-tune is also affordable, so compare the two.
- Train on the same chat format the browser prompt uses, so there's no mismatch at run time.
- After training, merge the LoRA weights into the model.

### 6.4 Getting it into the browser

- Export to ONNX with the same tooling `onnx-community` uses (Optimum / Transformers.js conversion), then quantize to q4f16 and q4.
- **Re-test on WebGPU fp16:** check our export has the residual-overflow fix from section 3. If not, ship q4 (fp32 activations) for WebGPU.
- Re-run phase 1's scoring on the exported file, not just the PyTorch model, because quantizing can lose accuracy.
- Version the model (`open-invoice-planner-v1`) and keep it in step with the label file. A UI label change without retraining should fail a CI check.

### 6.5 Done when

- 90% or more end-to-end on the held-out set and on the 5.2 commands.
- Zero safety failures.
- Download 300 MB or less.

## 7. Changes needed in window.agent and the app

These are prerequisites or near-prerequisites. Each is small, and none is started.

1. **Saves report what they made.** The `Create invoice` and `Save` steps should return the invoice number and id. The ui-sdk docs say `act` waits up to 15 seconds for a ui-sdk Button's action, so moving the save into the Button's action may be enough for its result to show in the step result. Needs checking.
2. **Every step returns what it set.** Value-changing steps should return the value the component now holds, so the runner can confirm each change without reading `values`.
3. **Reaching data that isn't on screen.** Add one read-only, app-level tool for lookups (for example "find invoice INV-0003" or "list invoices for Acme"). Then the model doesn't need the list page open, and doesn't need a whole snapshot in its prompt.
4. **Moving between pages inside one `act`.** Either `act` waits for the route to settle after a press that navigates, or the runner keeps handling it (section 4.3).
5. **An invoice status.** Built: invoices have draft, sent and paid, with a row button `Mark paid INV-0003`. Case 12 now marks the invoice paid.
6. **Stable labels.** Every label in section 2 is part of the model's contract. Add an agent test that snapshots each page's labels, and fail CI if one changes without the model's label file changing too. (Done in the spike: `eval/pages.json` and its check in `eval/e2e.test.tsx`.)
7. **Nav links through the bridge.** Found while building the spike: the nav bar's Dashboard, Invoices and Clients links couldn't be pressed through `window.agent`, because its navigation menu has nothing to press. Each link is now a ui-sdk `Button` rendered as that link, so the bridge lists it with a `press` action.

## 8. Moving to Qwen 2.5 0.5B

Switch when any of these holds after phase 2:

- The fine-tuned 270M is under 85% end-to-end on held-out data, and more or better data doesn't help.
- Multi-step commands (cases 2 and 9) stay under 70%.
- Valid JSON stays under 95%.

What switching costs: about 483 MB instead of 273 MB in Transformers.js (q4f16), plus a slower first load. The code barely changes, since it's the same runtime with a different model id. WebLLM's prebuilt `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` is a second route, with JSON mode, if Transformers.js output stays messy. Run the same data and the same scoring, so the two models compare fairly.

## 9. Fallbacks

- **No WebGPU:** WASM with q4 or `quantized`. Expect it to be several times slower. Measure it in the spike.
- **Low memory, or the person declines the download:** the app works as it does today. Optionally add a tiny rule-based parser for the five most common commands. It downloads nothing, and it also gives the model a baseline score to beat.
- **Gemini Nano (Chrome Prompt API):** use it when it's there. It needs no download from us, and `responseConstraint` can force our plan schema. But it's desktop Chrome only, needs strong hardware, and on web pages it's still being rolled out. It's a bonus, not the base.
- **Cloud model (opt-in):** ui-sdk already documents running the model on a server with `agentTools` while the bridge runs in the page. This could be an optional mode for hard commands, but it isn't free and data leaves the device, so it's off by default.

## 10. Risks

- **270M may be too small** for commands with several fields. Mitigated by the decision table and the Qwen step.
- **WebGPU fp16 bug** in Gemma 3 exports (section 3). Mitigated by re-testing and the q4 fallback.
- **First download** of 273 MB or more on mobile data. Mitigated by explicit opt-in on mobile and the persistent cache.
- **Label changes break the model.** Mitigated by the label contract test (section 7, item 6).
- **Prompt injection through invoice text.** Mitigated by not putting invoice content in the prompt, and by the approval gate.
- **Licensing.** Gemma weights come under Google's Gemma terms. Read them before hosting a modified model ourselves.
- **Browser support** for WebGPU varies (Safari and Firefox versions, Android GPUs). Measure it in the spike, and keep the WASM path.

## 11. Open questions for Mohsin

1. Where should the command box live: a bar in the nav, a floating button, or the Cmd-K style?
2. Download the model by default, or only after "Turn on assistant"? What size limit is acceptable on mobile?
3. Which languages: English only, or Hindi and Hinglish too? This changes the training data a lot.
4. Should "make an invoice for Acme" also create a saved client when Acme doesn't exist, or only fill the name?
5. Where should the fine-tuned weights be hosted: Hugging Face, or our own CDN?
6. Is voice input in scope later? (The browser's speech recognition could feed the same box.)

## Sources

Checked 2026-12-20:

- Gemma 3 270M ONNX for Transformers.js, file sizes: https://huggingface.co/onnx-community/gemma-3-270m-it-ONNX/tree/main/onnx
- FunctionGemma 270M ONNX, model card and sizes: https://huggingface.co/onnx-community/functiongemma-270m-it-ONNX
- Qwen 2.5 0.5B Instruct ONNX, file sizes: https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct/tree/main/onnx
- WebLLM prebuilt model list (`prebuiltAppConfig`): https://raw.githubusercontent.com/mlc-ai/web-llm/main/src/config.ts
- WebLLM README (JSON mode, function calling WIP, custom models): https://raw.githubusercontent.com/mlc-ai/web-llm/main/README.md
- Gemma 3 270M for LiteRT / MediaPipe: https://huggingface.co/litert-community/gemma-3-270m-it
- MediaPipe LLM Inference for Web: https://ai.google.dev/edge/mediapipe/solutions/genai/llm_inference/web_js
- Google, "Own your AI: fine-tune Gemma 3 270M and run it on-device" (QLoRA, ONNX/LiteRT, browser): https://developers.googleblog.com/en/own-your-ai-fine-tune-gemma-3-270m-for-on-device/
- Gemma 3 270M fp16 WebGPU output issue: https://github.com/microsoft/onnxruntime/issues/26732
- Chrome Prompt API (status, hardware needs): https://developer.chrome.com/docs/ai/prompt-api
- Prompt API structured output: https://developer.chrome.com/docs/ai/structured-output-for-prompt-api
- WebGPU support across browsers (web.dev, November 2025): https://web.dev/blog/webgpu-supported-major-browsers
- WebGPU against WASM in Transformers.js, TinyLlama 1.1B speeds (SitePoint, February 2026): https://www.sitepoint.com/webgpu-vs-webasm-transformers-js/
- WebMCP proposal: https://webmachinelearning.github.io/webmcp/docs/proposal.html
- ui-sdk agent docs: `node_modules/@ui-sdk/core/docs/agents.md` (sections "Run the Model on Your Server", "act", "agentTools")
