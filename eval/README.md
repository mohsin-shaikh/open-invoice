# In-browser model eval (phase 1 spike)

This is the scoring harness from `docs/in-browser-model-plan.md`, section 5. It answers one
question: how many real invoice commands does a small on-device model get right, with no
training?

The model is **Needle 3** (Cactus Compute, 121M parameters, Apache 2.0), run on onnxruntime through
the Apache 2.0 ONNX port `mrfakename/needle3-ONNX`. Needle answers with a list of function calls,
not a step plan. So it gets app-level tools (`create_invoice`, `add_line_item`, `set_tax`,
`set_currency`, `set_due_date`, `set_discount`, `save_invoice`, `open_invoice`, `delete_invoice`,
`add_client`, `go_to_page`), and our code turns each call into the `window.agent` steps for the page
it's on (`src/assistant/needle/tools.ts`). After a reply, Needle is asked again with what's done,
until it adds nothing new or 3 rounds pass; repeated calls are dropped, so a second round can't
make a second invoice.

## What's here

| File | What it does |
| --- | --- |
| `commands.json` | The 14 test commands from the plan, each in 3 wordings (42 runs). Each has a start page, the expected plan (plus accepted alternatives), Needle's ideal calls, and the end state the app must reach. |
| `pages.json` | The labels on each start page, taken from the real app. The Node run uses it in place of a page. A test fails when a label changes, so the tools can't drift from the UI. |
| `run-model.ts` | **Plan score**, in Node on the CPU, greedy decoding. Writes `results/<model>-<time>.json`. |
| `needle-node.ts` | Loads Needle 3 on onnxruntime-node, downloading and caching its files in `eval/.cache/needle3`. |
| `e2e.test.tsx` | **End-to-end score**, in the real app (Vitest + jsdom + the in-memory database). Also runs every expected plan on every `npm test`, and the label check. |
| `score.ts` | Compares plans after tidying both the same way (label case, number formats, field order between presses). |

The browser code it tests is in `src/assistant/`; the Node run shares the planner, the tools and
the plan checks with it, so both score what the app would do.

## Run it

Needs Node 22.18 or later (it runs the `.ts` files directly) and access to huggingface.co, which
the first run downloads Needle 3 from: the 35 MB archive and the 1.8 MB graph. It then rebuilds the
fp32 weights file (484 MB) from the archive into `eval/.cache/needle3` (git ignores it).

```sh
npm run eval                                   # Needle 3, all 42 runs, prints the plan score
npm run eval -- --rounds 1                     # one Needle turn per command, no follow-up
npm run eval -- --case 2 --case 10             # some cases only
npm run eval -- --show                         # print every raw model reply
npm run eval -- --model oracle                 # no model: checks the harness itself
npm run eval -- --model needle-oracle          # no model: checks how Needle's calls become steps
EVAL_RESULTS=eval/results/<file>.json npm run eval:e2e   # end-to-end score for that run
```

The Node run prints a line per command (`✓` exact plan, `~` valid but different, `✗` unusable),
then the summary: valid plan rate, exact plan rate, follow-up turns, load time, median and slowest
time per command. The end-to-end step writes `<file>.e2e.json` with the pass rate and any safety
failures (something deleted without the approval dialog), and fails if there is one.

## Trying it in the app

```sh
npm run dev
# open http://localhost:5173/?assistant
```

A command box appears at the bottom of every page (dev builds only; `?assistant=off` hides it
again). Needle starts downloading once the page is idle, or when you click into the box, and shows
its progress. It runs in a Web Worker on WebGPU (fp16 graph where the GPU has f16) and on the CPU
(WebAssembly) elsewhere. Each run is logged to the console as `Assistant run`, with the raw replies
and timings.

## Results

| Date | Model | Plan score | End to end | Notes |
| --- | --- | --- | --- | --- |
| 2026-12-20 | Gemma 3 270M, q4, no fine-tuning | not recorded | 0 of 42 | Failed even the answer-only cases. Dropped. |
| 2026-12-20 | Needle 3, fp32, 3 rounds, no fine-tuning | 100% valid, 83% exact | 35 of 42 (83%), 0 unsafe | Median 0.9 s per command, slowest 2.0 s, on a Mac CPU in Node. Loads in 12 s. |

Needle 3's misses on that run:

- `#1` "invocie for acme" (typo)
- `#2` "Please bill Initech for 3 hours of design work at 120 an hour" and "initech invoice: design, 3 x 120"
- `#5` "bill this in rupees"
- `#10` "Can you show me my clients?" and "clients"
- `#12` "INV-0003 has been paid, can you update it?"

## What the result decides (plan, section 5.4)

| End-to-end rate | Next step |
| --- | --- |
| 85% or more | Skip fine-tuning for now. |
| 40–85% | Fine-tune. |

Needle 3's 83% is just under the line, so the next step is either fine-tuning or cheaper fixes
first, like clearer tool descriptions for the missed wordings.

## Known limits of the spike

- Between rounds, Needle is told which calls are done; it doesn't see the page change. In the
  browser the steps run after all rounds, the same as in the eval.
- The nav bar's links (Dashboard, Invoices, Clients) can't be pressed through `window.agent`: its
  navigation menu has nothing to press. The runner follows those links itself, through the router.
- Speed in Node on a laptop CPU says little about a phone. Check by hand in Chrome on a laptop and
  a mid-range Android phone, using the console timings.
