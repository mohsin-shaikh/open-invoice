The on-device model was removed on 2026-12-24. See phase-11.md.

# Phase 10: the online assistant works across the app

Status: built 2026-12-24. Not yet scored with a real online model.

The online model gets its own, longer list of tools. The on-device model keeps its 18, unchanged.

## Rules

1. **The on-device list doesn't change.** `TOOLS` in `packages/shared/src/assistant/tools.ts` stays byte for byte the
   same, and so do the steps its calls become. `ONLINE_TOOLS` is a new list: those 18 (with a longer `go_to_page`)
   plus the ones below. The server offers and checks `ONLINE_TOOLS`. `TOOLS_VERSION` becomes 3.
2. **Nothing new is sent.** Still only the command, the kind of page, the date and the tools version. The model never
   sees names, amounts or labels from the books, so a tool takes what the person said, and our code finds it on the page.
   When it can't, or two records match, it stops and says so. It never guesses.
3. **The model picks a tool; our code writes the steps,** which go through the agent bridge like today's.
4. **The app asks the person first** (`data-agent-confirm`) for anything that moves money, changes stock, issues a
   document or can't be undone, whichever model or agent is asking. Added in this phase: mark paid, record a payment,
   take a sales receipt's payment, apply credit, receive a delivery, and save a stock count or adjustment.
5. **A plan deletes or voids at most one thing,** and has at most 40 steps for the online model (20 on-device).
6. **No tool for:** restoring or replacing books, CSV import, numbering, modules, the assistant's own settings, closing or
   opening files, choosing files, and answering questions about the books. The model can't reach these by any argument.
7. A page whose module is off gives a plain message, not a failed step.

## Tools added for the online model

Few tools with a `kind` or `action` choice, so the list stays short. Dates are `YYYY-MM-DD`. Everything the person
didn't say is left out.

| Area | Tools |
|---|---|
| Getting around | `go_to_page` with every page except the settings in rule 6; `open_record` (kind, name or number) |
| Documents | `create_document` (quote, credit note, sales receipt, purchase order), `document_action` (kind, number or client; issue, copy, print, remind, void, delete draft, accept, decline, turn into an invoice, make recurring, credit), `set_document_details` (dates, terms, PO number, shipping), `edit_line`, `remove_line` |
| Recurring | `create_recurring`, `recurring_action` (pause, resume, archive, restore) |
| Payments | `record_payment`, `refund_payment`, `reverse_payment`, `apply_credit` |
| Clients and suppliers | `add_contact`, `update_contact` (role, and every text field on the form), `archive_contact` (and restore), `open_statement` |
| Items and stock | `add_item`, `update_item`, `archive_item`, `adjust_stock`, `receive_order` |
| Time and expenses | `start_timer`, `stop_timer`, `add_time`, `add_project`, `add_expense`, `bill_work` |
| Reports | `open_report` (which, period, basis, currency), `export_csv` (what's open) |
| Settings | `set_business_details`, `add_tax`, `archive_tax` |

"Remind" opens the reminder for the person to send. "Print" is always a plan's last step, since the print dialog is
the browser's.

## Layout

- `packages/shared/src/assistant/onlineTools.ts`: `ONLINE_TOOLS`.
- `client/src/assistant/online/`: one file per area, each exporting its handlers (tool name to steps), and `index.ts`,
  which joins them. A tool with no handler, or a handler with no tool, fails a test.
- `client/src/assistant/needle/tools.ts` stays the on-device mapping. The online planner uses it for the 18 it shares.

## Checks

- Each tool has a test that runs it on the real app, over seeded books, and reads the result from the database.
- `eval/commands-online.json`: at least two wordings per tool, plus commands that must do nothing. Scored apart from
  the 42 and 30, which must not change.
- A test lists every tool that moves money, changes stock, issues or can't be undone, runs each with approval
  refused, and checks that the books didn't change.
