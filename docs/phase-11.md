# Phase 11: one assistant model

Status: built 2026-12-24.

The on-device model, Needle 3, is removed. The assistant now has one model: the hosted one, through our server.

## What was removed

- The model's code in the browser (its worker, tokenizer, weights and file downloads) and `onnxruntime-web`.
- Falling back to it when the server can't answer, and the 60-second pause that went with that.
- The choice between two models, and keeping the model for offline use.
- The cross-origin isolation headers (`COOP` and `COEP`), which were only for its WebAssembly threads.
- Its part of the eval, and `onnxruntime-node`.

## Why

- It got 37 of the 42 test commands right.
- It could do 18 actions, against 50 for the online model.
- It was a 64 MB download and used about 484 MB of memory.
- There were two planners to keep up.

## What is lost

- No assistant offline, or without a server. Asking only for a page ("show me my clients") still works, and so
  does the rest of the app.
- No fully private option: using the assistant sends the typed command to the provider.

## People who had it

- Anyone who had chosen the on-device model finds the assistant off. Nothing is sent until they read what's
  sent, enter an access code and turn it on.
- Anyone who had chosen Online with a code carries on as before. Online with no code now reads as off.
- The downloaded model is deleted when the new service worker takes over, and its settings are removed from
  the browser.
- Saved chats still show, without the "Planned on this computer" line or the reason for a fallback.

## When the assistant can't answer

Nothing on the page is changed, and the command goes back into the message box if nothing else has been typed
there. It doesn't go back when a plan ran and stopped partway, was refused, or was stopped by the person.

| Cause | Message |
|---|---|
| Offline | You're offline, so the assistant isn't available. The rest of the app still works. |
| Server unreachable | The assistant's server can't be reached. Try again in a moment. |
| No answer in time | The assistant took too long to answer. Try again. |
| Access code wrong or missing | Your access code wasn't accepted. Check it in Settings → Assistant. |
| Too many requests, or a daily limit | You've reached the assistant's limit. Try again in 5 minutes. (Or "later", when the server doesn't say when.) |
| App and server versions differ | The app and the server are different versions. Reload the page, then try again. (With a Reload button.) |
| Turned off on the server | The assistant is turned off on this server. |
| Server problem | The assistant's server had a problem. Try again in a moment. |
| Unusable answer | The assistant's answer couldn't be used. Try saying it another way. |
