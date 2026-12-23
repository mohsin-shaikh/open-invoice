# Phase 8 contract

Status: agreed and built 2026-12-23.

Ready for a second country, without building one. The United States stays the only country the app supports. This
phase changes only what gets harder once people have real books. The plan: [app-plan.md](app-plan.md). What it builds
on: [phase-0.md](phase-0.md) to [phase-7.md](phase-7.md); their rules still hold.

Done when: **a business has a country that can't change after its first issued document, tax IDs are stored under a
general name for the business and its clients, dates and numbers get their style from one place, the US rules listed
below live in one file, and a US business sees nothing different except the new client tax ID field.**

## Country

1. A business has a `tax_country`, a two-letter code, `US` by default. It says whose rules the books follow. It is
   separate from the country in the business's address, which stays free to change.
2. Only a country with a country pack (below) is accepted. Today that is `US`.
3. It can change until the first document of any type is issued. After that a trigger refuses it, so raw SQL can't get
   round it. A void document counts as issued.
4. Setup saves it. While there is one pack there is nothing to choose, so setup shows no picker. Settings → Business
   shows "Tax country: United States" as text.
5. Issued documents keep the country they were issued under, in the business's snapshot.

## Tax IDs

1. `organizations.ein` becomes `organizations.tax_id`. The country pack gives its label, so a US business still sees
   "EIN" on the settings page and on paper, exactly as now.
2. `parties` gains `tax_id`, optional. The client and supplier forms and pages show it as "Tax ID".
3. A client's tax ID is copied into the snapshot when a document is issued. A US invoice doesn't print it. The pack
   decides, so another country can.
4. The books aren't encrypted, so the app still doesn't store Social Security numbers. A party's tax ID written like
   one (`123-45-6789`) is refused, and the field says why. Nine digits without dashes can't be told from an EIN, so the
   field's description also asks people not to enter one.
5. No other check is made on a tax ID's format.
6. CSV import takes an optional `tax_id` column for clients and suppliers. The accountant's export includes it.

## Dates and numbers

1. One file, `packages/shared/src/format.ts`, holds the locale and every date, number, money, list and name formatter
   the app shows. No other file in `src/core`, `src/modules`, `src/db` or `packages/shared` names a locale. Today 21 do.
2. The locale is one constant, `en-US`. Choosing it per business comes with the second country.
3. What people see doesn't change. CSV files keep plain numbers and ISO dates.
4. A test fails if a locale such as `"en-US"` is written anywhere else in those folders. Test files are exempt.

## Country pack

1. `packages/shared/src/countries/us.ts` holds what is true only of the United States. `countries/index.ts` finds a
   pack by code. No DOM, no React and no sql.js, because the server will use it too.
2. The US pack holds:

   | Field | For the US |
   | --- | --- |
   | `code`, `name` | `US`, United States |
   | `currency`, `paper_size` | USD, Letter: what new books start with |
   | `states`, `state_label`, `postal_label` | The state list, "State", "ZIP code" |
   | `tax_id_label`, `prints_client_tax_id` | "EIN", no |
   | `sales_tax_name` | "Sales tax", which setup suggests |
   | `tax_levels` | State, county, city and other, with their labels |
   | `expense_categories` | The Schedule C categories and their lines |

3. New books are seeded from the pack. Address fields use the pack of the **address's** country, not the business's:
   an address in a country without a pack keeps today's "State or province" and "Postal code".
4. Code asks the pack for a value. It doesn't compare a country with `"US"` to choose a rule.
5. The year-end report, the 1099 mark and the sales tax report stay where they are. They are US screens, and a second
   country decides what replaces them.

## Data

`SCHEMA_VERSION` becomes 7.

- **organizations**: `ein` renamed `tax_id`; `tax_country TEXT NOT NULL DEFAULT 'US'`.
- **parties**: `tax_id TEXT`.
- **tax_rates**, **line_taxes**: `jurisdiction` loses its list of allowed values. Saving a tax rate checks it against
  the pack's `tax_levels`.
- A trigger refuses a new `tax_country` once any document isn't a draft.

**Books made before this phase won't open.** Until the first release the schema is edited in place, with no
migrations, so version 6 files are refused with the message there is now. That covers any `/next` books made while
testing, and `sample/books.db`.

- `scripts/sample-books.ts` is updated and can write a new sample.
- `sample/books.db` had uncommitted changes. They are dropped: a new sample replaces it.

## Left out

GST, HSN/SAC codes, place of supply, tax-inclusive prices, yearly numbering, translations, a locale setting and a
country picker. Each waits until a second country is chosen.

## Who builds it

Three steps, one after another, because they share files. Small models write the code. The main session writes each
brief, reads each diff and runs the checks before the next step starts.

| Step | Model | Work |
| --- | --- | --- |
| 1. Formatting | Haiku | `format.ts`, moving the 21 files to it, the test that guards it |
| 2. Data | Sonnet | Schema, trigger, country pack, seeding, repos, snapshots, import, export, sample script |
| 3. Screens | Sonnet | Setup, business settings, client and supplier forms and pages, address fields, paper |

After each step: type check, lint and the full tests. After step 3 as well:

- The build, and a click through setup, a client, an invoice and its print page in a real browser.
- The assistant's expected plans still run, and `eval/pages.json` matches the new client form.
- An invoice, a statement and the reports, compared before and after, read the same for a US business.

## Decided on 2026-12-23

1. No existing `/next` books are kept, and `sample/books.db` is replaced with a new sample.
2. Tax levels are opened up now. The database no longer lists them; they are checked against the country pack.
