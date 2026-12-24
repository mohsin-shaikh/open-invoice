The on-device model was removed on 2026-12-24. See phase-11.md.

# Phase 7 contract

Local reach, in the core. The plan: [app-plan.md](app-plan.md). What it builds on: [phase-0.md](phase-0.md) to
[phase-6.md](phase-6.md); their rules still hold.

Done when: **a browser without a file picker can keep books, the app opens offline once it has been loaded, a dated
backup can be restored, a CSV of clients or items can be imported, and the assistant scores at least 35 of 42 on the
rewritten set.**

## Files

1. Where the browser can pick a file (`showOpenFilePicker` and `showSaveFilePicker`), that stays the way books are
   opened and created. The picked file is still the one that is saved.
2. Where it can't, books live in the browser's own storage (OPFS), as one file named `books.db`. Creating and opening
   need no picker. The connect screen says the books stay in this browser until they are downloaded.
3. **Download a copy** is always offered once books are open, and on the connect screen when books already sit in this
   browser. The download is the current saved bytes, named `books.db` or the open file's name.
4. **Open a downloaded copy** uses a normal file input when there is no picker. The chosen bytes are opened with the
   same checks as a picked file. In a browser without pickers, opening a copy replaces `books.db` in this browser
   after the person confirms.
5. `?file=browser` stays the dev-only path for automated browsers. It is not the fallback in rule 2.
6. A browser with neither a file picker nor OPFS still says it can't keep books.

## Backups

1. A backup is a full copy of the books, named `books-YYYY-MM-DD.db` for the local day it was made. A second backup
   on the same day replaces that day's copy. Each set of books keeps its copies in a folder named after the id in its
   database, so two books never share or replace each other's.
2. One is made after the books open and the first save of that day succeeds, and again just before a CSV import or a
   restore. The first-save copy is skipped if that day already has one, so a reload can't replace the copy from before
   an import.
3. The last 14 days are kept. Older copies are removed.
4. Where the receipts folder is connected, backups go in `backups/<id>/` inside that folder. Otherwise they go in OPFS
   `backups/<id>/`. Both places are listed. If the folder needs permission again, the Files page says so and offers to
   reconnect it.
5. Settings → Files lists the backups, newest first, with Download and Restore. Restore asks first, then replaces the
   open books with that copy and reloads them. The copy being replaced is backed up first.
6. A failed backup is said on the Files page. It does not block saving the books.

## Offline and install

1. The app has a manifest: name Open Invoice, start at `/next`, standalone display, the existing icon.
2. A service worker caches the app shell, its scripts, styles and the sql.js WebAssembly file. It does not cache the
   assistant's model files.
3. After one successful load, `/next` opens with no network. Books already in this browser, or a file whose permission
   is still granted, open as usual. If the file can't be written, the save status says so.
4. The service worker is registered in production and in development, so a local check can turn the network off.

## CSV import

1. Settings → Import takes one CSV of clients, suppliers, or items. Invoices, payments and other records are not
   imported: issued documents stay as they were written.
2. The first row is headers. Names are matched ignoring case and surrounding space. Extra columns are ignored.
   A missing required header refuses the file before any row is read.
3. Clients and suppliers: required `name`. Optional `email`, `phone`, `currency`, `notes`. A row is a client, a
   supplier, or both, from optional `client` and `supplier` columns (`yes` / `no`). If both are absent, the row is a
   client. A name that already exists is skipped, not overwritten.
4. Items: required `name` and `type` (`service` or `product`). Optional `description`, `sku`, `unit`, `price`,
   `currency` (the business currency if empty), `cost`, `taxable` (`yes` / `no`, default yes). A name that already
   exists is skipped.
5. The page shows each row as add, skip, or error, with the reason. Nothing is written until Import is pressed.
   Import writes only the add rows, in one go. A backup is made first.
6. The CSV reader accepts the same quoting `toCsv` writes, including a leading byte-order mark.

## Assistant

1. The assistant stays dev-only and off until `?assistant`. It mounts on `/next` as well as on the old pages. The
   agent bridge keeps working on both.
2. Its tools name the new screens and labels: home, invoices, clients, items, payments, and the other pages the
   rewritten eval uses. A tool becomes `window.agent` steps. The model never writes those steps itself.
3. Deletes and voids still ask the person. The model can't approve them.
4. The eval set is rewritten for `/next`: 14 commands, each in 3 wordings, 42 scored runs. Start pages, labels and
   expected end states come from the new app. `eval/pages.json` is updated with those labels.
5. Scoring stays end to end, the way Needle is scored today. The phase is not done under 35 of 42.

## Layout

| Place | Holds |
| --- | --- |
| `src/storage` | File pickers, the OPFS fallback, downloads, backups |
| `src/core/screens` | The connect screen, including the no-picker path |
| `src/core/settings` | Files, and Import |
| `public` | Manifest, service worker, icons |
| `src/assistant`, `eval` | Tools and the rewritten set |

Pages still read and write only through `useStore()`.
