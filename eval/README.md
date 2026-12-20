# In-browser model eval (phase 1 spike)

This is the scoring harness from `docs/in-browser-model-plan.md`, section 5. It answers one
question: how many real invoice commands does a small model get right, with a good prompt and no
training?

## What's here

| File | What it does |
| --- | --- |
| `commands.json` | The 14 test commands from the plan, each in 3 wordings (42 runs). Each has a start page, the expected plan (plus accepted alternatives) and the end state the app must reach. |
| `pages.json` | The labels on each start page, taken from the real app. The Node run builds its prompts from this, since it has no page. A test fails when a label changes, so the model's label list can't drift from the UI. |
| `run-model.ts` | **Plan score**, in Node on the CPU, greedy decoding. Writes `results/<model>-<time>.json`. |
| `e2e.test.tsx` | **End-to-end score**, in the real app (Vitest + jsdom + the in-memory database). Also runs every expected plan on every `npm test`, and the label check. |
| `score.ts` | Compares plans after tidying both the same way (label case, number formats, field order between presses). |

The browser code it tests is in `src/assistant/`: `prompt.ts`, `plan.ts` and `runner.ts` are shared
with the Node run, so both score exactly what the app would do.

## Run it

Needs Node 22.18 or later (it runs the `.ts` files directly) and access to huggingface.co, which
the first run downloads the model from (about 320 MB for Gemma 3 270M at q4).

```sh
npm run eval                                   # Gemma 3 270M, all 42 runs, prints the plan score
npm run eval -- --model qwen-2.5-0.5b          # the step-up model from the plan
npm run eval -- --case 2 --case 9              # some cases only
npm run eval -- --model oracle                 # no model: checks the harness itself
EVAL_RESULTS=eval/results/<file>.json npm run eval:e2e   # end-to-end score for that run
```

The Node run prints a line per command (`✓` exact plan, `~` valid but different, `✗` unusable),
then the summary: valid plan rate, exact plan rate, retries, load time, median and slowest time per
command. The end-to-end step writes `<file>.e2e.json` with the pass rate and any safety failures
(something deleted without the approval dialog), and fails if there is one.

## Trying it in the app

```sh
npm run dev
# open http://localhost:5173/?assistant
```

A command box appears at the bottom of every page (dev builds only; `?assistant=off` hides it
again). The model starts downloading once the page is idle, or when you click into the box, and
shows its progress. It runs in a Web Worker on WebGPU where the browser has it, and on the CPU
(WebAssembly) where it doesn't. Each run is logged to the console as `Assistant run`, with the raw
model replies and timings.

## What the result decides (plan, section 5.4)

| End-to-end rate (plain 270M) | Next step |
| --- | --- |
| 85% or more | Skip fine-tuning for now. |
| 40–85% | Fine-tune 270M. |
| Under 40%, or valid JSON under 80% | Try FunctionGemma 270M, then Qwen 2.5 0.5B. |

## Known limits of the spike

- The prompt's second worked example ("invoice Globex for 2 hours of support at 90, due in 7 days")
  is close in shape to cases 2 and 6, so those two scores are a little optimistic.
- The end-to-end step replays the plan the model wrote in Node. In the browser, a step that fails
  goes back to the model once with the bridge's error; the replay can't do that, so the browser can
  only score the same or better.
- The nav bar's links (Dashboard, Invoices, Clients) can't be pressed through `window.agent`: its
  navigation menu has nothing to press. The runner follows those links itself, through the router.
- Speed in Node on a server CPU says little about a phone. Check by hand in Chrome on a laptop and a
  mid-range Android phone, using the console timings.
