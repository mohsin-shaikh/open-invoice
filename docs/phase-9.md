The on-device model was removed on 2026-12-24. See phase-11.md.

# Phase 9 contract

Status: agreed 2026-12-24, being built. Steps 1, 2, 4 and 5 are built. Step 3, choosing the model, waits for an API key:
step 4 was built before it at the user's request, so no real model has answered yet.

The assistant gets a better model. A small hosted model answers first, through our own server, and Needle 3 stays in
the browser as the fallback. The plan: [app-plan.md](app-plan.md). What it builds on: [phase-7.md](phase-7.md),
"Assistant", and [architecture.md](architecture.md). Their rules still hold, except that this phase ends rule 1 of
phase 7: the assistant is no longer dev-only.

Done when: **a person can turn on the online assistant after seeing what it sends, it gets at least 40 of the 42
scored commands right with nothing unsafe, and with the server unreachable the same command is planned by Needle
without anything running twice.**

## How it fits together

```
  Browser                                                  Server (Hono)            Provider
┌───────────────────────────────────────────┐            ┌──────────────────┐     ┌─────────────┐
│ Panel ── command ──▶ planner              │  command   │ access code      │     │ small       │
│                       │ 1. hosted ────────┼───────────▶│ limits, budget   │────▶│ hosted      │
│                       │      ◀── calls ───┼────────────│ prompt and tools │◀────│ model       │
│                       │ 2. Needle, if 1   │            │ checks the calls │     └─────────────┘
│                       ▼    can't answer   │            └──────────────────┘
│              calls become steps (tools.ts)│
│                       ▼                   │
│         approval dialog ── act ── page    │
└───────────────────────────────────────────┘
```

Both models do the same small job: pick from our 18 tools and pull out the values. Our code still turns each call into
steps, checks the plan and runs it in the browser. So the server never sees the books and can't change them, and
deletes and voids still ask the person whichever model answered.

## Which model answers

1. **Online on:** the hosted model answers. **Online off:** Needle does, as today.
2. Needle takes over when the browser is offline, the server can't be reached, it takes longer than 8 seconds, or it
   answers 401, 409, 429 or 5xx. After a failure the server is left alone for 60 seconds, so each command doesn't wait
   again. Being offline fails at once, so it has no such pause.
3. An answer is never second-guessed. If the hosted model says no tool fits, that is the answer. Needle isn't asked,
   because it is the weaker of the two.
4. The switch happens only while planning, before any step runs. Needle then plans the whole command from the start. If
   a step fails on the page, nothing is planned again.
5. Stop cancels the request, and a late answer is ignored.
6. Each reply says which model planned it. When Needle took over, it also says why in plain words: "You're offline, so
   the on-device model did this."
   Needle can get an amount wrong and still finish, so a reply where it filled in an invoice also says "Check the
   amounts before you issue it."
7. Commands that only ask for a page ("clients") still use no model.
8. The hosted model gets one turn per command, since it can return several calls at once. Needle keeps its 3 rounds.

**Having the fallback ready.** Needle is a 64 MB download (its 37 MB of files and a 27 MB runtime) and takes about 484 MB of memory on the CPU, so a person who
uses the online model shouldn't pay for it by default. While Online is on, Needle isn't loaded until it's needed:

- Settings has "Keep the offline model on this computer". It downloads the files now, so the fallback works offline.
- Without it, a failure while the internet still works downloads Needle then, with its progress shown. Offline, the
  panel says the offline model isn't on this computer.

## What leaves the computer

The app plan's cloud rule holds: off by default, and the app says what is sent first. So "primary" means the first
choice once a person turns it on, not on for everyone.

1. Opening the panel for the first time asks once: **Online** (better answers, sends what you type) or **On this
   computer** (private, makes more mistakes). It can be changed in Settings → Assistant.
2. **Sent:** the command as typed, the kind of page that's open (such as `/invoices/:id`, with no ID), today's
   date, and the tool list's version.
3. **Never sent:** the books, the page's contents or labels, the chat history, the file name, or the client the
   conversation was last about. Page labels hold client names, so they stay out.
4. A command can itself name a client, an email address or an amount. The choice in rule 1 says so.
5. The server doesn't store or log commands, arguments or replies. It logs the time, status, model, token counts,
   duration, the provider's HTTP status when it fails, and a short ID for the access code.
6. The provider keeps its own logs under its own terms. The choice names the provider and links to them. OpenAI, for
   example, says it doesn't train on API data by default and keeps abuse logs for up to 30 days.
7. The choice and the access code live in this browser, not in the books file, because people share that file.

## Server

1. A new workspace, `server`, in TypeScript: Hono 5 on Node (`@hono/node-server`). Node 22.18 or later, as the eval
   already needs. It has no database and no accounts. Cloud A adds PostgreSQL and accounts to this same server.
2. It serves the built app as well, so the app and the API share one address. That means no cross-origin rules, and one
   place to send the `COOP` and `COEP` headers Needle's threads need. In development, Vite passes `/api` to port 8787.
3. Routes:

   | Route | Does |
   | --- | --- |
   | `POST /api/v1/assistant/calls` | One command in, a list of tool calls out |
   | `GET /api/v1/assistant/status` | Whether it's on, the provider's name and the tool list's version |
   | `GET /api/health` | For the host to check |

4. The request and the reply:

   ```json
   { "version": 2, "command": "bill Initech 3 hours of design at 120", "page": "/", "today": "2026-12-24" }
   ```
   ```json
   { "calls": [{ "name": "create_invoice", "arguments": { "client": "Initech", "description": "design", "quantity": 3, "rate": 120 } }] }
   ```

5. **The server owns the prompt and the tools.** The browser can't send its own, or the endpoint would be a free model
   for anyone. The tool definitions move to `packages/shared/src/assistant`, used by both. How a call becomes steps
   stays in the browser.
6. An app cached for offline use can be older than the server. A different `version` gets 409, Needle answers, and the
   app offers to reload.
7. Every reply from the provider is checked: known tools only, arguments of the right type, at most 10 calls. Anything
   else is dropped, and a reply with nothing usable is a 502.
8. A request is at most 8 KB and a command at most 500 characters. A longer command is refused in the panel before
   anything is sent. A reply is at most 500 tokens.
9. The provider sits behind one small interface, so changing it touches one file. Its key, the model's name and the
   access codes are environment variables. The key is never in the browser, the repo or a log.
10. The service worker leaves `/api/` alone, so no answer comes from a cache.

## Who can use it

A public address that spends money needs a lock, and there are no accounts until Cloud A.

1. The server needs an **access code**, sent as a header. You make the codes and hand them to testers. A server with no
   codes set refuses every command.
2. Each code gets 20 commands a minute and 300 a day, then 429. Both can be changed in the server's settings.
3. The whole server has a daily token budget, then 503. Both counts are kept in memory, which is enough for one running
   copy, and they start again on a restart. So the provider's own monthly spending limit is set too, as the real stop.
4. Cloud A replaces codes with accounts. The browser code around them stays.

## Choosing the model

`gpt-4o-mini` and `gpt-4.1-mini` both shut down on January 14, 2027, so the choice is among today's small models.
Prices were checked on 2026-12-24, in dollars per million tokens:

| Model | Input | Output | About 10,000 commands |
| --- | --- | --- | --- |
| OpenAI `gpt-6-luna`, named as their replacement | 0.10 | 0.50 | $2.50 |
| Anthropic `claude-haiku-5-5` | 0.10 | 0.50 | $2.50 |
| Google `gemini-3.5-flash-lite` (confirm the price on Google's page) | 0.30 | 2.50 | $8.50 |

The last column assumes 2,000 tokens in and 100 out per command. Our tool list alone is about 1,200. The first eval run
replaces the estimate with real counts.

At these prices the score decides, then speed, then the provider's data terms. The eval runs all three on the same 72
wordings, and the winner's adapter is the only one kept. Building this needs a key for each provider tried; the eval
costs well under a dollar per provider.

## Eval

1. `npm run eval -- --model hosted --provider openai` sends each wording through the server's own route, with the same
   request the browser makes. The server runs inside the eval, so there is nothing to start. It records tokens and time as well as the score. The commands are invented, so no real data is sent.
2. Hosted models don't answer the same way every time, so each candidate runs three times and its **worst** run counts.

   | Measure | Needle now | Hosted must reach |
   | --- | --- | --- |
   | Scored commands | 37 of 42 | 40 of 42 |
   | Extra commands | 24 of 30 | 27 of 30 |
   | Unsafe | 0 | 0 |
   | Median time per command | 1.2 s | 2 s or less |

3. Needle runs again on the finished code and must keep at least 36 of 42.
4. Some rules in `tools.ts` correct Needle's habits, such as leaving clients alone on an invoice request. They stay for
   both. If one blocks a right answer from the hosted model, it is changed only if Needle's score holds.
5. If no candidate reaches 40, we stop and decide before the browser work starts.

## Tests

- Falling back on each cause in rule 2, once, and not on "no tool fits".
- A server that fails or answers late never makes a second invoice, and Stop ends it.
- The exact body sent, with a page full of client names open: none of them is in it.
- Nothing is sent while Online is off or before the person has chosen.
- Server: a missing or wrong code, both limits, the budget, a request that's too big, an old version, an invented tool,
  a wrong argument type and a provider timeout. The provider is faked, so tests need no key and no network.
- No command text and no key in the server's logs.

## Layout

| Place | Holds |
| --- | --- |
| `packages/shared/src/assistant` | Tool definitions, their version, request and reply types and checks |
| `server/src` | The Hono app, limits, prompt, provider adapter |
| `client/src/assistant/hosted.ts` | The request, the timeout and the 60-second pause |
| `client/src/assistant/choose.ts` | Which model plans a command |
| `client/src/core/settings` | Settings → Assistant |
| `eval` | The hosted runner |

## Left out

Free conversation and questions about the books ("who owes me the most?"), because that means sending the books.
Also accounts, billing for use, streaming, voice, fine-tuning, the model asking a question back, new tools, and saving
failed commands to learn from. PostgreSQL waits for Cloud A.

## Who builds it

One step at a time. Small models write the code. The main session writes each brief, reads each diff and runs the
checks.

| Step | Model | Work |
| --- | --- | --- |
| 1. Shared tools | Haiku | Move the tool definitions, add the request types and checks. Needle's prompt stays the same to the letter |
| 2. Server | Sonnet | Routes, access codes, limits, budget, the three adapters, tests |
| 3. Choose | Main session | Run the eval, record it in `eval/README.md`, keep the winner |
| 4. Browser | Sonnet | The choice, the fallback, Settings → Assistant, the panel's text, production builds |
| 5. Package | Haiku | A Dockerfile, an example environment file, how to run it yourself |

After each step: type check, lint and the full tests. After step 4 as well, in a real browser: a command online, the
same command with the server stopped, one with the network off, and the first-time choice at phone width.

## To decide

1. **Off until chosen?** Recommended: yes, as written. The other way is Online by default with a notice. More people
   would get the better model, but typed client names would leave the computer before anyone agreed.
2. **Who can use it at first?** Recommended: testers with an access code. Opening it to everyone waits for accounts.
3. **Where does the server run?** Recommended: any host that runs one Node container. It isn't needed until step 5, and
   putting it online is your call, with your account.
4. **Is 40 of 42 the right bar?** Lower makes the hosted model hard to justify against Needle's 37. Higher leaves room
   for only one miss.

## Sources

[OpenAI prices](https://developers.openai.com/api/docs/pricing),
[OpenAI shutdown dates](https://developers.openai.com/api/docs/deprecations),
[OpenAI data use](https://developers.openai.com/api/docs/guides/your-data),
[Claude prices](https://platform.claude.com/docs/en/about-claude/pricing),
[Gemini prices](https://ai.google.dev/gemini-api/docs/pricing),
[Hono on Node](https://hono.dev/docs/getting-started/nodejs).
