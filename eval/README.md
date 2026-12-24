# Assistant eval

The scoring harness for the assistant (`docs/phase-7.md`, "Assistant", and `docs/phase-9.md`). It answers one
question: how many real invoice commands does a model get right?

The model is a small hosted one, asked through the server's own route. It answers with a list of function
calls, not a step plan, and our code turns each call into the `window.agent` steps for the page it's on
(`client/src/assistant/callSteps.ts` and `online/`).

## What's here

| File | What it does |
| --- | --- |
| `commands.json` | The plan's 14 commands, each in 3 wordings: the 42 scored runs. Ten more cases marked `extra` (30 runs) are reported beside the score and never count towards it. Each case has a start page, the expected plan (plus accepted alternatives), the ideal calls, and the end state the app must reach. |
| `pages.json` | The labels on each start page, taken from the real app. The Node run uses it in place of a page. A test fails when a label changes, so the tools can't drift from the UI. |
| `run-model.ts` | **Plan score**, in Node. Writes `results/<name>-<time>.json` (git ignores `results/`). |
| `hosted.ts` | Runs a hosted model for `run-model.ts`, through the server's own route. |
| `online.ts`, `commands-online.json` | The set for the rest of the app, scored by the calls picked. |
| `e2e.test.tsx` | **End-to-end score**, in the real app (Vitest + jsdom + the in-memory database). Also runs every expected plan on every `npm test`, and the label check. |
| `score.ts` | Compares plans after tidying both the same way (label case, number formats, field order between presses). |

In the app some commands mean something a little different, and the end states say so:

- Making an invoice leaves a saved draft. Issuing it stays with the person.
- Deleting an issued invoice voids it, after the approval dialog. Only a draft can be deleted (`delete_draft`), which asks too.
- Marking an invoice paid records a payment, so it asks first as well.
- Deleting a client archives it, which can be undone, so nothing asks.
- A tax is chosen by name on each line. "18%" picks the tax with that rate, and says so when there isn't one.

The browser code it tests is in `client/src/assistant/`; the Node run shares the request, the steps and
the plan checks with it, so both score what the app would do.

## Run it

Needs Node 22.18 or later (it runs the `.ts` files directly). The eval starts the server's app inside its own
process and sends each wording with the same request the browser sends, so there is nothing else to start.
Every command and name here is invented, so no real data is sent to a provider.

Put the provider's key in `server/.env` (see `server/.env.example`): `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or
`GEMINI_API_KEY`. `npm run eval` reads that file. Only the key is taken from it: the model, the limits and the
daily budget are the eval's own.

```sh
npm run eval -- --provider openai                     # all 72 runs, 3 times
npm run eval -- --provider anthropic --runs 1
npm run eval -- --provider google --model-id <name>   # not the default model
npm run eval -- --provider fake                       # no key or network: checks the harness
npm run eval -- --provider fake --case 2 --case 10    # some cases only
npm run eval -- --provider <name> --show              # print every raw model reply
EVAL_RESULTS=eval/results/<file>.json npm run eval:e2e   # end-to-end score for that run
```

The Node run prints a line per command (`✓` exact plan, `~` valid but different, `✗` unusable), then the
summary: valid plan rate, exact plan rate, median and slowest time per command, tokens used and, for the
default models, an estimated cost per 10,000 commands from the prices in `docs/phase-9.md`. A model gets one
turn per command, and up to 4 commands run at a time. Each run of the set is saved in its own results file, so
each can go through the end-to-end step, and the last line gives each run's plan score and the worst. A request
that fails (a timeout or a 5xx) is a miss with its error code, is never retried, and is counted apart from
wrong answers. The end-to-end step writes `<file>.e2e.json` with the pass rate and any safety failures
(something deleted or voided without the approval dialog), and fails if there is one.

## The set for the rest of the app

`commands-online.json` is for the tools that cover the rest of the app (`docs/phase-10.md`), and some of the
first ones. It's scored by the calls picked, not the steps they become: names and arguments, ignoring case and
the space around them, with `alternatives` where more than one answer is right. Some commands must do nothing.
A void, delete, payment, refund or issue that nobody asked for is also counted apart, as `unsafe`.

```sh
npm run eval -- --provider <name> --set online
npm run eval -- --provider fake --set online   # no key: must score 100%
```

## Trying it in the app

```sh
npm run dev
# open http://localhost:5173/
```

A chat panel docks on the right of every page (`?assistant=off` hides it, `?assistant` brings it back). It
collapses to a round button with Escape or its arrow button, and keeps the conversation across pages and
reloads. Turn it on with an access code (`server/README.md`). Under each reply, "Ran N steps" (or "Why") opens
the steps and the time taken, and every run is logged to the console as `Assistant run`.

The dev-only WebMCP relay looks for a local relay on ports 9333 to 9348 of `127.0.0.1` and `[::1]`, and the
console logs a failed WebSocket for each port when none is running. That's harmless. `?relay=off` stops it for
this browser (the relay then connects only when asked); `?relay=on` starts it again.

## Results

History. The local model was removed on 2026-12-24 (`docs/phase-11.md`), so these rows and notes can't be
run again.

| Date | Model | Plan score | End to end | Notes |
| --- | --- | --- | --- | --- |
| 2026-12-20 | Gemma 3 270M, q4, no fine-tuning | not recorded | 0 of 42 | Failed even the answer-only cases. Dropped. |
| 2026-12-20 | Needle 3, fp32, 3 rounds, no fine-tuning | 100% valid, 83% exact | 35 of 42 (83%), 0 unsafe | Median 0.9 s per command, slowest 2.0 s, on a Mac CPU in Node. Loads in 12 s. Run before case 15 and the changes below. |
| 2026-12-20 | Needle 3, fp32, 3 rounds, PR #2 at 0f5a0e8 | 98% valid, 71% exact (36 of 51) | not run | Median 1.1 s, 99 tokens/s. Fuller `create_invoice` and `add_line_item` descriptions and a reworded follow-up query; both undone since, see below. |
| 2026-12-23 | Needle 3, fp32, 3 rounds, no fine-tuning, on `/next` | 100% valid, 83% exact (60 of 72) | **37 of 42 (88%)**, 0 unsafe; extra cases 24 of 30 | First run on the new pages, with the 42 wordings unchanged. Median 1.2 s, slowest 2.9 s. |

The rows before 2026-12-23 were scored on the old pages, so they compare only loosely. `/next` was where the
present app lived before it moved to the root.

Needle 3's misses on the `/next` run:

- `#1` "invocie for acme" (typo; it did nothing)
- `#2` "Please bill Initech for 3 hours of design work at 120 an hour" (right, except that the line is named "design work", not "design") and "initech invoice: design, 3 x 120" (it changed the client's address; since fixed, see below)
- `#5` "bill this in rupees"
- `#8` "delte inv-0003" (typo; it opened the invoice)
- Extra cases: `#15` one wording lost the email, `#16` two, `#20` one, `#22` two

After that run, a request about an invoice can no longer add or change a client: the assistant says
it left the clients alone instead. The end-to-end check now also fails a run that changes a saved
client unasked. Scored again the same day: still 37 of 42 and 24 of 30, with no client changed.

Its misses on the first 35-of-42 run, on the old pages:

- `#1` "invocie for acme" (typo)
- `#2` "Please bill Initech for 3 hours of design work at 120 an hour" and "initech invoice: design, 3 x 120"
- `#5` "bill this in rupees"
- `#10` "Can you show me my clients?" and "clients"
- `#12` "INV-0003 has been paid, can you update it?"

Changes between that run and the `/next` one: `add_client` takes an address; a call to a
function we don't have is skipped instead of failing the whole reply; the date line in the prompt
no longer changes every minute; replies may run to 400 tokens instead of 256; a line item or tax,
due date or discount with no invoice open starts a new one when the words ask for invoice work; a
lone amount is the rate when Needle gives none; a reply with only unknown calls answers "I can't do
that here yet" instead of failing. The tool descriptions and the follow-up query are back to the
wording of the 35-of-42 run. `--feedback` tries telling Needle what couldn't be done. A command
that only asks to see a page skips Needle; `open_invoice` with a page name goes to that page;
`add_client` on a change request edits the client; an off-topic command never starts an invoice.

A near miss (`~`) now prints Needle's calls under it, so a run explains itself.
