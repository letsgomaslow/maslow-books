# Maslow Books (local)

A local double-entry bookkeeping engine that replaces Mercury Books. `packages/books-core` holds the ledger
(Postgres via PGlite + Drizzle, money as `bigint` cents), the Mercury Books export importer, the reports
(P&L, balance sheet, cash-flow analysis, trial balance), cleanup-task detectors and a `books` CLI.

Two companies live in one database: the **Mercury mirror** (read-only, replaced on each export refresh, used
for to-the-cent parity with Mercury's reports) and the **working books** (imported once, closed through
2025-12-31, then edited here).

Design: `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md`.

## Setup

Requires Node 24.2 or newer.

```sh
npm install
npm test             # vitest (books-core)
npm run typecheck    # tsc
npm run lint         # biome check (lint + format check); `npm run format` rewrites formatting
npm run e2e          # Playwright browser tests (headless Chromium) over the built app
```

## Run the app

```sh
npm run dev          # development: API on 127.0.0.1:5180, Vite client with hot reload on localhost:5173
npm start            # production build: builds the client, then serves app and API at http://127.0.0.1:5180
```

- The app listens on 127.0.0.1 only, at `http://127.0.0.1:5180` (`BOOKS_PORT` changes the port, `BOOKS_DATA_DIR`
  the data folder).
- First time: import your export with `books import --mode mirror|working` (see [CLI](#cli)), once per mode.
- Stop the app before running CLI imports (one process per data folder): the running app holds the data folder's
  lock, so an import started alongside it fails with "database in use".
- `npm run e2e` runs the browser tests. Each test gets its own temp data and files folders (the synthetic mini
  fixture, or empty for the first-run specs) and starts the production server on its own port (5199 and up); your
  `.data/` is never touched. Statements and receipts come from the synthetic generators, the only AI provider is a
  fake that answers from the test's temp folder, secrets stay in memory (never the Keychain), and Mercury is a local
  mock. The first run on a machine may need `npx playwright install chromium` (in `apps/books-local`).

## Start from scratch

With no business yet, the app opens on **Welcome**: **Set up your business** (or **Explore the demo business**).
Setup takes four steps, each of which can be skipped and changed later in Settings:

1. **Your business:** its name, the books start date (the first day the books cover; it can change until the books
   have entries) and how it files taxes ("Not sure yet" is an answer).
2. **Business details:** legal name, EIN (shown masked afterwards, `••-•••6789`), address and the rest; **Fill from
   Mercury** appears once a Mercury token is saved.
3. **Accounts:** each checking, savings, card, loan or cash account, with an optional opening balance (statement
   terms: the bank balance, or the amount owed on a card).
4. **Bring in your transactions:** upload bank and card statements, add receipts, or connect Mercury. **Finish
   setup** goes to Home, where a getting-started checklist tracks what's left. **Businesses → Create a business…**
   adds another one later; every business keeps its own books in the same data folder.

## Import statements

**Import** (or the upload cards in setup): choose bank or card, the account, then one or more files. Each file is
its own import and waits in a review; nothing reaches the books until you press **Post**.

- **Formats:** CSV (columns detected; a mapping step asks when it isn't sure, such as DD/MM against MM/DD dates or a
  card file's signs, and remembers the answer for that account) and PDF statements with a text layer, read on this
  Mac. A scanned PDF says it is a scan and offers **Read with** your AI provider when one is on. Your bank's
  QuickBooks or Quicken file (.qbo, .qfx, .ofx) is read on this Mac too, with the bank's own ids, so a second download
  is matched against the first. The file's ending balance is used when its date matches the statement's end, and the
  beginning balance then comes from your books; otherwise you type both, as for a CSV without balances. The first
  time a bank file is brought into an account, the review asks you to check it is that account; a file already
  added to another account is refused.
- **The tie-out rule:** a statement posts only when beginning balance + its transactions = ending balance (a card:
  amounts owed). The review shows the equation, or "Off by …" with the first row where the running balance breaks.
  A file without balances asks you to type them from the statement. Lines the reader skipped that may be
  transactions must be acknowledged before posting.
- **Dedupe:** the same file again says "You uploaded this file on …" and every row shows "Duplicate — skipped". A
  transaction already in the books (same account, date, amount and description, or the same Mercury banking id) is
  skipped; a near match asks **Post anyway** or **Skip**. Two genuine identical rows on one day stay two rows. A
  bank's QuickBooks file is also matched by the bank's own transaction id against earlier bank files for the same
  account, only when the date and amount are the same too; otherwise the usual match above applies, so a bank that
  renumbers its ids per download never has a new charge skipped.
- **Transfers:** a card payment found on both statements is paired and nets to zero on Credit Card Payments in
  Transit; the review shows `Transfer ↔ <account>`. A checking payment posted first waits on that ledger (book
  it there in the review) until the card statement brings its other side.
- **Held rows:** rows dated in a closed period never post. The tie-out still covers the whole file; each held row can
  be dismissed or posted as a correcting entry in an open period.
- **Rules:** categorize a payee once (in the review, or in Transactions, then "Create a rule …") and **Save and
  apply** categorizes the rest; rule-categorized rows show the Rule badge.

## Receipts

**Receipts → Upload receipts** takes photos (PNG, JPEG, WebP, GIF) and PDFs. With a receipt provider on (Settings →
AI providers), each is read and matched to a money-out transaction by amount, date (the charge 0–5 days after the
receipt) and merchant. A clear winner is attached on its own ("Matched to …"); otherwise it waits under **Needs a
match** with its possible matches (**Attach**) or **Find a transaction**. The entry panel's Receipts section shows
what is attached and can **Attach from inbox**. Attaching never changes the books (it works in closed periods too).
Without a provider, type the merchant, date and total yourself and the match runs the same way.

## AI providers

Settings → AI providers (one setting for every business). Nothing is sent anywhere until you turn a provider on, and
a file is sent only when you ask (Read with …, Suggest categories, or uploading a receipt with a receipt provider on).

- **Claude Code** and **Codex** use the CLI already installed and signed in on this Mac, with your own subscription:
  for your personal use on this Mac. Claude Code needs poppler for PDFs over 10 pages: `brew install poppler`.
  The Gemini CLI is detected but not supported yet.
- **Anthropic API**, **OpenAI API** and **Gemini API** use your API key, stored in the macOS Keychain (never in the
  database, logs or exports; shown as `••••` and the last 4). Files go to that company (Gemini: Google; create the
  key in Google AI Studio).
- **Local model (Ollama or LM Studio)** runs on this Mac, so files stay on this computer and there is nothing to pay.
  Choose Ollama or LM Studio (or type an address on this computer), click Check again, then pick a model for text
  and, for receipt photos, one that reads images (for example `qwen2.5vl` or `gemma3`). Statements and PDF receipts
  are sent as their text; a scanned PDF needs another provider. Runs can take a few minutes.
- Status is a guess until **Check again** asks the provider. Choose a default provider and, per task, another one
  (reading statements, reading receipts, suggesting categories).
- **Usage** lists the last 30 days' runs, failures, tokens and cost per provider.
- Tests never call a provider: they use a fake one, and the real adapters are tested against recorded responses.

## Demo business

**Explore the demo business** (Welcome) or **Businesses → Open the demo business** builds "Riverbend Studio (Demo)"
on this Mac, offline: four months of synthetic checking (CSV) and card (PDF) statements posted through the real
import pipeline, with two monthly client retainers, rules, and receipts (four attached, two waiting). The last
month is left unreviewed, with a few payees still to categorize. Demo mode shows a banner and lists only the
demo; **Exit demo mode** goes back to your business (or to Welcome when there is none). **Reset demo** builds it again;
your own businesses are never touched.

## Import accuracy

Measured against the synthetic generators with the production readers (`npm run accuracy -w @maslow/books-core`;
the full table is in `docs/superpowers/plans/2026-11-22-plan-3-accuracy-report.md`):

- CSV, 7 layouts × 30 statements: 210/210 tie out and match the truth (the mapping step asks first for every
  ambiguous DD/MM file and 3 card files with many refunds); 0 wrong rows tied out.
- PDF, 200 noisy variants of the four text layouts: 200/200 tie out and match the truth; 0 wrong rows tied out.
  `npm test -w packages/books-core -- pdf-accuracy` prints:

  ```
  PDF accuracy: 200/200
  ```

- Scans: 30/30 detected as scans; no text PDF taken for a scan.

## Mercury daily sync

Settings → Mercury connection (the working books): add the Read Only token (kept in the Keychain; **Import token
from .env.local** moves it there). Saving it starts the first sync, and Settings says what it brought: "Connected.
{N} accounts, {M} transactions waiting for your OK." with **See what needs you**. **Test connection** shows
`Connected to <org>`.

The header's **Sync** (a connected working business only) runs everything, in order: Mercury's accounts and their
amount signs, new statements, starting balances, transactions (rules applied, signs gated, posted), months that match
the bank marked reconciled ("Matches the bank ✓ (marked by Sync)"; Unmark stays), certain invoice matches, cleanup
checks, then "Synced", then categorize ("Categorizing…") and the cleanup checks again. Beside it: "Synced {when}",
or "Sync stopped. See Needs you" after a failed run, and "Needs you · N". There are no other sync, refresh, sign-check,
statement-load, re-check or mark-reconciled buttons.

Each Sync maps a new Mercury account by itself when its recent transactions are already in the books (or suggests
one by name or last 4); otherwise choose one under Settings → Mercury connection (or **Add** it from Needs you).
Nothing syncs for an account until its amount sign is confirmed ("Amounts confirmed …"); a card whose evidence
disagrees shows "Paused: card sign" and nothing posts for it, and each Sync checks a paused sign again, so it
unpauses on its own once the evidence agrees.
Sync brings in transactions from the day after the working import's latest export entry; transactions the export
already holds are recognized by their banking id and never booked twice. **Categorize new transactions with AI** (on
by default; Settings → Mercury connection and Settings → AI providers) lets Sync's categorize step ask AI for what
"Same as last time" can't fill; every row it categorizes waits for your OK. Transactions → **Mercury comparison**
compares our categories with Mercury Books' until Dec 31, 2026.

Sync also runs on its own once a token is saved: at start when it's due, and daily while the app is running. Start
the app with `BOOKS_MERCURY_SCHEDULER=off` to turn that off for development. The header's Sync works either way.

## Tax-ready books

**Taxes** (Tax summary, Tax mapping, 1099 contractors, Year end) follows the return named in Settings → Business
details (Schedule C, Form 1065, 1120-S or 1120). Tax summary, Tax mapping, the tax summary CSV and the CPA package's
README carry the disclaimer "Suggested mapping, not tax advice. Review it with your tax professional." Maslow Books
organizes the books for the tax professional; it doesn't prepare returns or calculate tax.

- **Form lines are data with a source.** Each line, rule, threshold and due date carries its tax year and the IRS
  page it was read from (shown as "IRS source" links). When a year's form isn't published yet, the app uses the
  latest earlier one and says so: 2026 Forms 1065, 1120-S and 1120 show "Based on the 2025 form; confirm against
  the final" (Schedule C has its 2026 lines). When the IRS publishes the final 2026 forms and instructions, re-verify
  the lines and add those catalogs.
- **Mappings are suggested, then yours.** Each ledger's line is suggested from its tax category (a ledger without
  one, such as the Mercury mirror's, uses the starter chart's category for the same code, then its parent's, then
  its type: balance-sheet accounts aren't on the form; on Forms 1120-S and 1065 owner draws and distributions go to
  the distributions line). Uncategorized ledgers, and any ledger nothing suggests a line for, show as "Not mapped —
  review". **Tax mapping** changes a ledger's line for one year or every year; your choice wins over the
  suggestion, every change is audited, and mappings stay editable in closed years (they aren't journal entries).
  Meals show at their full amount and the deductible 50%, with the non-deductible half where the form reports it
  (Schedule K line 16c on Form 1120-S, 18c on Form 1065, Schedule M-1 on Form 1120). Clicking a ledger's amount
  opens its lines.
- **1099 contractors.** **Find contractors** lists the year's payees from expense payments, largest first; mark the
  ones who are contractors and add their W-9 details. A contractor needs a Form 1099-NEC when payments made in the
  year reach the threshold for that payment year: $600 through 2025, $2,000 from 2026 (the IRS may adjust it for
  inflation from 2027). Card and payment-app payments are left out and shown with the reason (they're reported on
  Form 1099-K), as are transfers and reversed payments; refunds are netted. Corporations get none unless the
  payments are for legal services. Forms are due Jan 31 of the next year (the next business day when that is a
  weekend). Status reads, in order: exempt, below threshold, "Missing: …", "Needs a 1099". Sources: Instructions
  for Forms 1099-MISC and 1099-NEC (https://www.irs.gov/pub/irs-pdf/i1099mec.pdf, Rev. December 2026; Rev. April
  2025 for 2025), the IRS Form 1099-NEC FAQ, and Publication 1099 (https://www.irs.gov/pub/irs-pdf/p1099.pdf). A
  TIN is stored in its own column, shown masked (`•••-••-1234`, an EIN `••-•••1234`), and revealed only by **Show
  TIN** in the payee panel (audited).
- **Year end** checks a tax year: everything reviewed, no uncategorized balance (the link opens the General ledger
  for that account), transfer clearing at zero, bank accounts match statements through Dec 31, contractors complete, business details complete, the books closed
  through Dec 31, and every account with activity on a tax line. Each check says what it found and links to where
  it's fixed. For an S corporation it also lists the year's officer salary and distributions from the books, as
  facts and questions for the tax professional (no advice).
- **CPA package** (Year end; Tax summary links there): one zip with `README.txt` (the disclaimer, the checklist, for an S
  corporation the year's officer salary and distributions as facts and questions with no advice, and what each file
  is), `business-details.txt`, the year's profit & loss, balance sheet and trial balance,
  `tax/tax-summary-<form>-<year>.csv`, the general ledger, the 1099 contractors, the prior-period corrections and,
  if you choose "Include receipts", the receipts with an index (the download asks each time: "Leave receipts out" or "Include receipts"). **Tax IDs are always masked in the files Maslow Books writes**,
  the EIN and every TIN alike; there is no option to include them, and your tax professional will ask you for the
  full numbers directly. Receipts are copied exactly as you uploaded them: check them for full card, account or tax ID
  numbers before you send the package, or choose "Leave receipts out".
  It downloads whether or not the year is ready ("Download anyway (not ready)").
- **Files for QuickBooks** (Money › For your accountant; also inside the CPA package as `quickbooks/`): the year's
  entries as a QuickBooks Desktop IIF file and QuickBooks Online journal-entry CSVs (one per month, under 1,000 lines
  each), with a chart-of-accounts CSV and a README that gives the import order. Every entry balances and the totals
  match the trial balance for the same dates. Account names are the accounting names; a colon becomes ` - ` and names
  are cut to 31 characters (QuickBooks Desktop's limit) in both files, listed in the README. No tax IDs are written.
  Balances from before the range are not included. Journal numbers can change when the books change after a
  download, so re-import a year whole; when an account's name or type differs from an earlier import (the chart
  changed, or an account got its first entry), rename it in QuickBooks or re-import the earlier years too.
- **Tax money on Home.** The **Estimated tax dates** card shows the year's due dates (Form 1040-ES dates for the
  owners of a sole proprietorship, partnership or S corporation; the corporation's own installments for a C
  corporation). In Settings → **Tax money** you enter the amount for each date and a set-aside rate, both from you
  or your tax professional, and the account you keep tax money in; Home then compares the next amount with that
  account. Maslow Books doesn't calculate tax and never moves money. Partnerships see the dates only: each owner
  keeps their own tax money.
- **Prior-period corrections** (Reports): every entry posted in an open period to fix a closed one, with the entry
  it corrects and its note, exported to CSV and included in the CPA package.

## CLI

```sh
npm run books -w packages/books-core -- parity --export <export-dir>
npm run books -w packages/books-core -- import --mode mirror|working --export <export-dir> [--data-dir <dir>]
npm run books -w packages/books-core -- tasks [--as-of YYYY-MM-DD] [--data-dir <dir>]
npm run books -w packages/books-core -- changes --export <export-dir> [--data-dir <dir>]
```

- `parity` imports the export into a throwaway in-memory mirror and compares every report cell with
  Mercury's; it exits 1 on any mismatch.
- `import --mode mirror` replaces the stored mirror with the export. `import --mode working` loads the
  working books once; a later run must change nothing, or it fails and writes nothing.
- `tasks` lists the working books' cleanup tasks.
- `changes` compares the working books' imported 2026 entries with the export and lists, one line each, the
  entries Mercury recategorized, the entries you edited here that now differ from the export, and the ones
  missing from the export; then the counts (`<n> changes`) and how many export entries the working books don't hold. It only
  reads. A working import that Mercury's changes would refuse prints the same report after its error line.

Real-data parity test (skipped unless the variable is set):

```sh
BOOKS_EXPORT_DIR=<export-dir> npm test -w packages/books-core -- parity.real
```

## Dec 28 refresh

The final Mercury Books refresh: the export is imported **into the mirror** only (for the final parity and
reconciliation). The working books are never overwritten; they get transactions from the day after the working
import's latest export entry through the daily sync (above). Run from `maslow-books/`, in this order:

1. Stop the app (one process per data folder).
2. Back up `.data/books.db`: copy the whole folder, e.g. `cp -R .data/books.db .data/books.db.backup-2026-12-28`.
3. Run the export into a new folder: `node --env-file=.env.local scripts/mercury-books-export/export.ts` (it writes
   `.data/mercury-books-export/<today>/`), then read that folder's `verify-report.md`.
4. `npm run books -w packages/books-core -- changes --export <new>` and keep the output for the owner: what
   Mercury recategorized in 2026 that the working books don't follow.
5. `npm run books -w packages/books-core -- import --mode mirror --export <new>`.
   - **5a.** Right after step 5: `npm run books -w packages/books-core -- backfill` and keep the output for the
     owner: it fills the Mercury comparison from the refreshed mirror for any synced day a daily pull missed.
6. `npm run books -w packages/books-core -- parity --export <new>`: 0 mismatches expected.
7. Keep the Mercury API token: do **not** delete or revoke it in Mercury. The daily banking sync reuses this Read
   Only token from the app's Keychain storage (Settings → Mercury connection → Import token from .env.local). Delete
   `maslow-books/.env.local` only once the token has been moved into the app and this export has run.

`<new>` is the folder step 3 wrote. Running step 5 before step 4 loses nothing: the report compares against the
working books, not the mirror.

## Known limitations

- **A transfer leg already posted to Uncategorized can't be paired later.** Pairing only looks at posted legs on a
  clearing ledger (Credit Card Payments in Transit, Transfers Between Accounts) or a card liability. If one side of a
  card payment or an own transfer posted to Uncategorized Cash Outflow or Inflow (for example, checking imported now
  and the card statement next month, without booking the payment to clearing in the review), the other side won't
  pair with it: both show as uncategorized spending and income. Recategorize both legs by hand to the clearing
  ledger in Transactions; it then nets to zero.
- **Undo waits for what depends on an import.** Undo is refused while a later import or the Mercury sync left
  transactions out as duplicates of it (undo that one first), or while a correcting entry points at it.
- **Undoing or discarding a Mercury sync batch** takes its transactions back to the sync: the next sync brings them
  in again (and posts them on its own when the account auto-posts).
- A local model can't read scanned PDFs, and long statements may need a bigger context length in Ollama or LM Studio.

## Data

The database defaults to `.data/books.db` (`BOOKS_DATA_DIR`), uploaded statements and receipts to `.data/files`
(`BOOKS_FILES_DIR`), and exports live under `.data/mercury-books-export/`. The Mercury token and AI keys live in the
macOS Keychain, not in `.data/`. `.data/` holds real financial data and is git-ignored; never commit anything from
it, and keep test fixtures synthetic.

One process at a time per data directory: opening a database takes a lock file (`.books.lock`) in it, and a
second process gets a "database in use" error (naming the holder's pid) until the first one closes. A lock
left by a process that has exited is taken over; a lock file with no readable pid is treated as held. If no
books process is running and the error persists, delete `<data dir>/.books.lock` by hand.

### Copies before updates

When an update brings changes to how the books are stored, the app saves a copy first. On start, if the data folder
already holds books and has changes still to apply, it copies the whole folder to
`<parent of the data folder>/backups/<folder name>-before-<change name>-<date>-<time>` (for the default,
`.data/backups/books.db-before-…`) and prints where, then updates the books. If the copy fails, nothing is updated and
the app does not start. To go back to a copy: stop the app, move the current data folder aside, and put the copy
in its place under the data folder's name (e.g. `.data/books.db`). A start with nothing to apply makes no copy.
