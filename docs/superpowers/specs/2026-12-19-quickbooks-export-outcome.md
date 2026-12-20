# Files for QuickBooks (IIF and journal-entry CSV): outcome

Plan: `docs/superpowers/plans/2026-12-19-quickbooks-export.md` (Tasks 1–10). Spec: section 5 of
`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`, approved as written by the owner on
2026-12-19. Branch: `feature/quickbooks-export` (not merged; merge order: `feature/hosted-h2a-identity`, then the OFX
import, then this branch). Not pushed; no PR yet. The two owner steps below are still open.

## What shipped

The accountant can take a year of Maslow Books into QuickBooks as balanced journal entries, with the categories
already done. Both QuickBooks Desktop and QuickBooks Online are covered. There is no `.qbo` bank file (spec §5, "Not
proposed"; R15).

- **Core** (`packages/books-core/src/export/quickbooks/`):
  - `names.ts`, `types.ts`: one QuickBooks name and type per ledger, worked out over the whole chart (R5, R7, R18).
    Names are the accounting names, as `Parent:Child`, cleaned to ASCII, cut to 31 characters a segment and made
    unique case-insensitively.
  - `entries.ts`: the range's entries in a stable order with journal numbers `MBYYMM-nnnn` (R2, R4).
  - `iif.ts`: the Desktop file, `!ACCNT` account list then `TRNS`/`SPL`/`ENDTRNS` general journal entries (R8).
  - `qbo-csv.ts`: Online journal-entry CSVs with Intuit's US sample columns, one per month, split at entry
    boundaries under 1,000 lines a file, plus `chart-of-accounts.csv` (R9).
  - `files.ts`: the bundle `quickBooksFiles` (README, IIF, Online CSVs, `entry-numbers.csv`) and its zip; the README
    gives the import order for both products, the balances note, renamed names and flat children (R14).
  - `tax/package.ts`, `tax/package-files.ts`: the CPA package zip now carries the same files in `quickbooks/` (R19 for
    the one way it can fail).
- **Server** (`apps/books-local/server/routes/quickbooks-files.ts`): `GET /quickbooks-files?from=&to=` returns the zip,
  writes the `quickbooks_files.download` audit row (R13), and maps `QuickBooksExportError` to plain-words 4xx answers.
- **UI** (`packages/books-ui/src/screens/accountant/QuickBooksFiles.tsx`): **Money › For your accountant › Files for
  QuickBooks**, a fold with a tax-year picker (default: the tax year, R11) and a download button, with a glossary
  entry for the accounting words.
- **e2e** (`apps/books-local/e2e/quickbooks-files.spec.ts`): downloads the demo business's year and checks every IIF
  entry sums to zero, every Online journal number balances, every Online file is under 1,000 lines and the README
  holds the import order. `BOOKS_E2E_BASE_PORT` lets parallel builds pick their ports (R16).
- **Golden tests from the demo business** (`packages/books-core/test/quickbooks-files.test.ts` and the writer tests):
  every entry balances, and each account's total over the files equals the trial balance for the same dates (R3).
  Tax IDs never appear (R12).
- **Docs:** a README bullet and the CPA package's file list, a project-history row, and the spec's pointer here.

**What the demo business gives** (tax year 2026, built with `today = 2027-01-15`, checked at Close):

- 136 entries and 272 lines, 17 of them not reviewed yet; the README says so.
- Files: `README.txt`, `desktop/riverbend-studio-2026-01-01-to-2026-12-31.iif`, `online/chart-of-accounts.csv`,
  `online/journal-entries-2026-08.csv` … `-2026-12.csv` (the demo starts with its opening entries on Aug 31) and
  `entry-numbers.csv`.
- 19 accounts. The bank and card parents keep their types: `Cash and Cash Equivalents:Everyday Checking` is Bank,
  and `Credit Cards Payable:Summit Rewards Card` is Credit Card. No children go flat, because the demo never posts to
  `10000` or `21000` directly (this was Task 1's open question about R7).
- One shortened name: `80100 Opening Balance Retained Earnings` becomes `Opening Balance Retained Earnin` (31
  characters, R5), which the README lists.

## Rulings

Copied from the plan, with the whole-branch review's corrections folded in. Rulings added during the build are
R17–R19, after R16.

- **R1: One reader, two writers, one bundle.**
  - The Online and Desktop files come from the same `QbEntry[]` and the same `QbAccount[]`, so they can't disagree.
  - The bundle function `quickBooksFiles` is shared by the route and the CPA package.
  - The writers are pure functions of those arrays, so golden tests need no database.
- **R2: Which entries.**
  - Every `journal_entries` row of the company with `entry_date` in `[from, to]`, whatever its `creation_source`,
    `review_status` or `is_opening_balance`. That is the same set the CPA package's general ledger lists
    (`CORE/tax/package-csv.ts:69-90`) and that `trialBalance` sums (`CORE/reports/trial-balance.ts`).
  - The README counts the unreviewed entries ("{n} entries are not reviewed yet in Maslow Books").
  - The mirror company may export too: the export reads only, like the CPA package (`SRV/routes/cpa-package.ts:8-10`).
- **R3: What "equals the trial balance" means.**
  - `trialBalance(asOf)` is a balance from inception (`CORE/reports/activity.ts:33-54`, `"balance"` mode).
  - The export holds the range's activity, so the per-account check is against `ledgerActivity(db, companyId,
    [{startDate: from, endDate: to}], "activity")`. That equals `trialBalance(to)` minus `trialBalance(from − 1 day)`.
  - When the range starts on or before the first entry (the demo's tax year), it equals `trialBalance(to)` itself.
    The test asserts both, and a mid-books range shows the difference.
  - **Zero balances.** `trialBalance` drops every ledger whose balance is `0n` (`CORE/reports/trial-balance.ts:26-27`),
    while `ledgerActivity` and `accountTotals` keep a ledger that had lines netting to `0n` (the demo's clearing
    ledger `19300`, where matched card payments meet, clears to zero by year end). So the comparison reads a missing trial-balance row as
    `0n`: for every key of `accountTotals`, `(tb.get(id) ?? 0n) === total`; and every trial-balance row has a total.
    The equality with `ledgerActivity(…, "activity")` stays exact, zeros included. The export never drops a
    zero-total ledger or its lines (R10).
- **R4: Order and journal numbers.**
  - Entries are ordered by:
    1. `entry_date`;
    2. `entry_at` (nulls last);
    3. `description`;
    4. a canonical text of the lines (sort code and cents, in line order);
    5. `id`, last.

    Ties after step 4 are entries with identical content, so their order doesn't change the bytes.
  - Lines keep `sort_order, id`, as `ledgerLines` does (`CORE/tax/package-csv.ts:89`).
  - **Journal number:** `MB` + `YYMM` + `-` + a 4-digit sequence within the month, starting at `0001`, for example
    `MB2601-0007`. That is 11 characters, within QuickBooks Desktop's entry-number field (the owner step confirms the
    limit) and Online's.
  - Numbers are unique within one export and stable across exports of the same books and range.
  - Above 9,999 entries in one month the sequence grows to 5 digits; the README then says so. This is not expected:
    the demo has under 200 a month.
  - `quickbooks/entry-numbers.csv` maps `Journal No.` to the date, the description and Maslow Books' entry id, so the
    accountant can trace a line back.
  - Importing the same file twice gives duplicate numbers. The README says to turn on Online's "Warn if duplicate
    journal number is used", or to import a range once.
  - Numbers are counted within a month from the first entry in the range, so they are stable only for the same books
    and the same range. An entry added or back-dated after a download renumbers the later entries of its month. The
    README says so and asks for a year to be re-imported whole, from a fresh download (whole-branch review). Numbers
    built from a hash of the entry id were rejected: the readable `MBYYMM-nnnn` form is the approved design.
- **R5: Account names.**
  - The **accounting name** (`ledgers.name`). The full path follows `parent_id`: `Cash and Cash
    Equivalents:Everyday Checking`.
  - **Each segment is cleaned:**
    1. Unicode NFKD; drop combining marks; map `‘’` → `'`, `“”` → `'`, `–—` → `-`, `…` → `...`, `•` → `-`;
    2. any other non-ASCII character becomes a space;
    3. `"` becomes `'`;
    4. tab, CR and LF become a space;
    5. **a colon, with the spaces around it, becomes ` - `**;
    6. runs of spaces collapse, and the segment is trimmed;
    7. **leading `=`, `+`, `-` and `@` characters, and the spaces after them, are stripped** (formula safety, Review
       Focus 7), then the segment is trimmed again;
    8. an empty result becomes `Account {sortCode}`.

    So `Services Revenue: Refunds` becomes `Services Revenue - Refunds`, and `- Misc` becomes `Misc`.
  - **Memos and descriptions** go through `cleanText`: steps 1–4 and 6 only (no colon rule, no leading-character
    strip, no empty fallback; `null` becomes `""`). The writers then apply `formulaSafe` (`CORE/tax/csv.ts:22`) to
    them. So bank text like `Café — “Main”` reaches every file as `Cafe - 'Main'`.
  - **Length:**
    - segments are cut to 31 characters (QuickBooks Desktop's account-name limit) and trimmed of trailing spaces
      and punctuation, in both files (see "Same names everywhere" below; Online's own limit, 100, is never reached);
    - **Collisions** are resolved after cutting **and after flattening** (R7), on each account's final parent, and
      compared **case-insensitively**. When two accounts under the same final parent (or two at the root, including
      a flattened child next to a root ledger) would share a name, the later one in sort-code order is cut to leave
      room for ` (2)`, ` (3)`… and gets that suffix. This also covers two ledgers with identical names, since names
      are not unique in Maslow Books. The result: every `fullName` is unique case-insensitively across the list.
  - **Same names everywhere.** Both formats use the Desktop-safe names (31 per segment), so the IIF and the CSVs name
    every account the same way. The README lists every shortened name next to its full name.
  - **Account numbers:**
    - the IIF's `!ACCNT` rows carry `ACCNUM` = `sortCode`; Desktop uses it only when account numbers are on;
    - the Online CSVs carry no numbers, because Intuit says to turn account numbers off before a journal import, and
      the README says so.
- **R6: No opening entry.**
  - The files hold the range's entries only. They carry no synthetic "balances at the start" entry, because spec §5
    doesn't propose one. Such an entry would double the balances in a QuickBooks company that already holds the
    earlier years, and the books' retained earnings are computed, not posted (`CORE/reports/balance-sheet.ts:55-70`).
  - The README says: "These files hold the entries dated {from} to {to}. Balances from before {from} are not
    included: import the earlier years first, or enter opening balances in QuickBooks."
  - `ledgers.opening_balance_cents` (written by the Mercury-export loader, `CORE/import/mercury-export/load.ts:328`,
    and by chart upserts, `CORE/ledger/upsert.ts:34`) is not a journal line. `trialBalance` leaves it out too, so the
    tie-out holds. `QbAccount` doesn't carry it: `files.ts` reads `openingBalanceCents` from the loaded
    `LedgerRecord`s, and the README notes it when any exported account's is non-zero.
  - Backlog: an opt-in "Start with balances on {day}" entry.
- **R7: QuickBooks types.** Each ledger gets one `QbType`, chosen in this order:
  1. `financial_account_type`: `bankAccount` and `treasury` → `BANK` (the mirror has Treasury ledgers,
     `CORE/import/mercury-export/load.ts:80`), `creditCard` → `CCARD`, `loan` → `LTLIAB`; any other value falls
     through;
  2. the starter code's own type, for the few codes whose section is too broad: `16900` (Security Deposits) →
     `OASSET`;
  3. `sub_type`:
     - `currentAssets` and `transfersBetweenAccounts` → `OCASSET`;
     - `nonCurrentAssets` → `FIXASSET`;
     - `currentLiabilities` → `OCLIAB`;
     - `nonCurrentLiabilities` → `LTLIAB`;
     - `equity` and `retainedEarnings` → `EQUITY`;
     - `operatingRevenues` → `INC`;
     - `otherIncome` → `EXINC`;
     - `costOfGoodsSold` → `COGS`;
     - `operatingExpenses` → `EXP`;
     - `otherExpenses` → `EXEXP`;
  4. `type` as the last fallback: asset → `OCASSET`, liability → `OCLIAB`, equity → `EQUITY`, revenue → `INC`,
     expense → `EXP`. The mirror's `sub_type` is free text from Mercury's export, so any sub-type not in step 3's
     list lands here. No step ever yields an A/R or A/P type.

  **The parent rule:** a ledger that has exported children takes their type when they all share one, so `10000` with
  bank children becomes `BANK` and `21000` becomes `CCARD`. When its children's types differ, the children are
  exported **flat**, without the parent prefix, and the README lists them. A parent with its own lines keeps its own
  type only when that matches; otherwise its children go flat. The rule runs over the whole chart, with "lines"
  meaning lines at any date (R18).

  **Online's Type and Detail Type** come from this table:

  | QbType | IIF `ACCNTTYPE` | Online Type | Online Detail Type |
  |---|---|---|---|
  | BANK | `BANK` | Bank | Checking |
  | CCARD | `CCARD` | Credit Card | Credit Card |
  | OCASSET | `OCASSET` | Other Current Assets | Other Current Assets |
  | FIXASSET | `FIXASSET` | Fixed Assets | Other fixed assets |
  | OASSET | `OASSET` | Other Assets | Security Deposits |
  | OCLIAB | `OCLIAB` | Other Current Liabilities | Other Current Liabilities |
  | LTLIAB | `LTLIAB` | Long Term Liabilities | Other Long Term Liabilities |
  | EQUITY | `EQUITY` | Equity | Owner's Equity |
  | INC | `INC` | Income | Service/Fee Income |
  | EXINC | `EXINC` | Other Income | Other Miscellaneous Income |
  | COGS | `COGS` | Cost of Goods Sold | Supplies & Materials - COGS |
  | EXP | `EXP` | Expenses | Other Business Expenses |
  | EXEXP | `EXEXP` | Other Expense | Other Miscellaneous Expense |

  Two overrides by purpose:
  - `required_purpose = retainedEarnings` → Detail Type "Retained Earnings";
  - `16645` Accumulated Depreciation → Detail Type "Accumulated Depreciation".

  The Online words are owner question 3. The accountant's import into a test company confirms them (Task 10 Step 4).
- **R8: The IIF layout** (Intuit's IIF import kit, general journal sample). Tab-separated fields, CRLF lines, ASCII.
  1. `!ACCNT\tNAME\tACCNTTYPE\tDESC\tACCNUM`, then one `ACCNT` row per exported account, parents before children.
     `DESC` is empty.
  2. `!TRNS\tTRNSID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO`
  3. `!SPL\tSPLID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO`
  4. `!ENDTRNS`
  5. Then per entry: its first line as `TRNS`, every other line as `SPL`, then `ENDTRNS`.
     - `TRNSID` and `SPLID` are empty.
     - `TRNSTYPE` is `GENERAL JOURNAL`.
     - `DATE` is `MM/DD/YYYY`.
     - `AMOUNT` is debit-positive with two decimals and no separators, which is the books' own sign.
     - `NAME` is empty.
     - `DOCNUM` is the journal number (R4).
     - `MEMO` is the line's memo, else the entry's description, through `cleanText` (R5) and then `formulaSafe`.

  An entry's amounts sum to zero (Review Focus 1). One file for the whole range: Desktop has no row limit.
- **R9: The Online journal-entry CSV.**
  - **Header**, from Intuit's US article "Import journal entries in QuickBooks Online": `Journal No.,Journal
    Date,Account Name,Debits,Credits,Description,Name`.
  - One row per line, in entry order, with an entry's lines contiguous.
  - `Journal Date` is `MM/DD/YYYY`.
  - A debit goes in `Debits` and a credit in `Credits`, as positive decimals; the other cell is empty.
  - `Description` is the line's memo, else the entry's description, through `cleanText` (R5) and then `formulaSafe`
    (`CORE/tax/csv.ts:22`).
  - `Name` is always empty, and no A/R or A/P type is ever written (R7), so Online never requires a Name.
  - **Splitting:**
    - one file per month: `quickbooks/online/journal-entries-YYYY-MM.csv`;
    - a month over `maxRows` (default **998** data rows, so a file with its header is 999 lines, under 1,000
      however the header is counted; changed from 999 in the whole-branch review) is split at entry boundaries into
      `journal-entries-YYYY-MM-part-1.csv`, `-part-2.csv`, …;
    - an entry with more lines than `maxRows` is refused with `QuickBooksExportError("ENTRY_TOO_LONG")`. This is not
      expected in real books.
  - **Error messages reach the owner's screen** ("Could not download the files: {message}"), so they use plain words
    (no "journal entry", "ledger", "debit"/"credit"):
    - `ENTRY_TOO_LONG`: "The transaction on {Mon D, YYYY} ({description}) has more than {maxRows} lines, too many for
      one QuickBooks file.";
    - `BAD_RANGE`: "The start date {from} is after the end date {to}." Only direct callers of the core reach it: the
      route's schema refuses a start after the end first;
    - the route's schema (`LOCAL/server/schemas.ts`, `quickBooksFilesQuery`): "Choose an end date on or after the
      start date." and "Choose a range of 5 years or less."

    A test runs `findRetiredWords` (`UI/help/retired.ts`) over each message (Task 6).
  - **Chart of accounts:** `quickbooks/online/chart-of-accounts.csv` with `Account Name,Type,Detail Type`, parents
    first.
  - Lines end CRLF, through `csvLine` (`CORE/tax/csv.ts:25`).
- **R10: Which accounts are listed.** Every ledger with a line in the range, plus its ancestors (so `Parent:Child`
  resolves), archived ones included. A ledger with no line in the range is not listed, so the accountant's chart
  doesn't fill with unused rows. A ledger whose lines in the range **net to zero** (a clearing ledger such as `19300`)
  has lines, so it **is** listed and its lines are exported (R3).
- **R11: The range.**
  - The route takes `from` and `to` (ISO dates, `from ≤ to`, at most 5 years apart; otherwise a 400 naming the
    field, with "Choose an end date on or after the start date." or "Choose a range of 5 years or less."). Five years
    from Feb 29 ends on Feb 28.
  - The fold picks a **tax year** (Jan 1 – Dec 31) with `useTaxYear` (`UI/screens/taxes/TaxYearPicker.tsx:24-42`);
    its default is `defaultTaxYear`.
  - The CPA package uses its own `taxYear`.
- **R12: Tax IDs.**
  - No file in `quickbooks/` carries a tax-ID field: no EIN, no TIN, and no payee column, since `Name` is empty (R9).
  - Text the owner typed into a description is copied as it is. That is the same rule as the general ledger CSV, and
    the README's existing line about the package covers it.
  - A test scans every file for the demo's fictional EIN and a contractor's TIN (Task 5).
- **R13: Audit.**
  - The standalone download writes `quickbooks_files.download` with `{ from, to, entryCount, fileCount }` and no
    values, as `cpa_package.download` does (`CORE/tax/package.ts:371-380`).
  - Inside the CPA package, the package's own audit row covers it; no second row is written.
- **R14: The README** (`quickbooks/README.txt`). The accountant's file, so accounting words are fine. It holds:
  - the business name and range;
  - the counts of entries, lines and unreviewed entries;
  - **import order for Online:**
    1. turn account numbers off;
    2. import `chart-of-accounts.csv` (Settings › Import data › Accounts);
    3. skip any account QuickBooks says already exists;
    4. import each `journal-entries-*.csv` in month order (Settings › Import data › Journal entries), choosing the
       date format MM/DD/YYYY;
  - **for Desktop:** File › Utilities › Import › IIF Files, then `desktop/{file}.iif`;
  - the duplicate-journal-number note (R4);
  - the balances note (R6);
  - shortened names (R5), and children exported flat (R7);
  - "Made by Maslow Books on {date}. These are journal entries, not bank feed transactions: they are not matched to
    QuickBooks bank feeds."
- **R15: No `.qbo` bank file** (spec §5, "Not proposed").
- **R16: The e2e port.**
  - `BASE_PORT = 5199` is hard-coded (`E2E/fixtures.ts:15`, checked 2026-12-19), and the OFX build's e2e uses the
    same ports.
  - Task 8 adds a one-line override: `const BASE_PORT = Number(process.env.BOOKS_E2E_BASE_PORT ?? 5199)`. The
    shared-app base follows it (`:167`).
  - This build runs e2e with `BOOKS_E2E_BASE_PORT=5220`, so workers use 5220–5223 and the shared app 5320+.
  - With the variable unset, nothing changes.
  - After the whole-branch review the value is checked: it must be a whole number from 5191 to 65000, or the run
    stops with a clear error. Every port the tests use is at or above the base, so none can land on 5180. The OFX
    branch shares this fixture; its rebase keeps this version.

Rulings added during the build:

- **R17: An unused parent whose children went flat is not listed.** A parent with no lines in the range, whose
  children all went flat under the parent rule (R7), is dropped from both lists. Why: nothing resolves through it any
  more, so it would be an empty, unused account in the accountant's chart (R10 lists only what the entries need).
- **R18: Names and types come from the whole chart** (whole-branch review). Names (R5) and the parent rule (R7) are
  worked out once over every ledger of the chart, and the parent rule's "has lines" means "has ever had a line, at
  any date", not "has a line in this range". Then only the range's used ledgers and the parents they resolve through
  are listed. Why: worked out from one range's accounts only, the same account could get a different name (a ` (2)`
  moving between two same-named siblings) or type (a card parent that is `CCARD` one year and Other Current
  Liability the next) in another year's files, and the second import would post to the wrong account or clash with
  the type the first one created. Ledgers never posted to keep their names but never change a type. What can still
  move names or types, for every year at once: a chart change, or a ledger getting its very first line, which
  changes the parent rule (a card parent's first direct entry flattens its cards; a new non-bank child of `10000`
  getting its first transaction flattens the banks). Re-importing one year does not fix that, so the README says to
  rename the account in QuickBooks or re-import the earlier years too. Journal numbers move when an entry is added or
  back-dated, so the README also says to re-import a year whole from a fresh download (R4). Pinned by a two-year
  export test in `quickbooks-files.test.ts` that compares every shared account by sort code.
- **R19: The CPA package survives an entry too long for one file** (whole-branch review). When the year can't be
  written as QuickBooks files (`ENTRY_TOO_LONG`), the package still builds: its `quickbooks/` folder holds only a
  README that gives the reason ("The files for QuickBooks are not in this package. {message} The other files are
  complete."). Why: the package worked before this branch even when "not ready", and an extra folder must not block
  the P&L, balance sheet, general ledger and tax summary. The standalone download still refuses with the message
  (a 422). `CpaPackageOptions.quickBooksMaxRows` is the test seam.

Choices made during the build that needed no new ruling, listed for the reviewer:

- **Task 1:**
  - `shortenedFrom` is set whenever the final segment differs from the raw `ledgers.name` (a cut, a ` (n)` suffix,
    or cleaning such as the colon rule). So the README lists every renamed account, not only the cut ones.
  - Sort-code order is plain string order, so a 4-digit bank or card code sorts before a 5-digit code ("1102" <
    "15000"). This decides which of two same-named accounts gets ` (2)`.
  - The two Online Detail Type overrides apply only to the matching type ("Accumulated Depreciation" only with
    FIXASSET, "Retained Earnings" only with EQUITY), so Type and Detail Type never disagree.
  - Trailing punctuation is trimmed only when a name is actually cut; short names keep a trailing `...` or `Inc.`.
- **Task 2:** `entry_at` is read as UTC text (`to_char(… at time zone 'UTC', …)`), so the order doesn't depend on
  the session time zone. The mid-books test works out its start date from the data.
- **Task 3:** a range with no entries still gets the IIF's four header lines and its account list.
- **Task 4:** a zero-amount line, if one ever appears, is written as `0.00` under Debits. The `ENTRY_TOO_LONG`
  description goes through `cleanText`. A missing account name throws a plain `Error`, as in `iif.ts`.
- **Task 6:** `apps/books-local/server/test/errors.test.ts` gained a `QUICKBOOKS_EXPORT` table (the export of
  `QuickBooksExportError` from core had turned its "every error class is mapped" test red). It was committed with
  the task though the plan's list didn't name it. The status tables use `QuickBooksExportError["code"]`, so core
  exports nothing more. `BAD_RANGE` is a fallback for direct callers; the route's schema refuses a reversed range
  first.
- **Task 7:** the fold's status line is named "Files for QuickBooks download", like the package button's, so tests
  can find it among several status lines. No CSS was added (see the backlog).
- **Task 8:** Playwright's browser cache was empty, so the build ran `npx playwright install --only-shell chromium`
  (Playwright 1.62.1's headless shell, in the shared cache). The new test is numbered "12."; `workflows.spec.ts`
  already had duplicate numbers before this branch.

## Owner steps

Both are still open. Nothing else on this branch needs the owner.

1. **Walkthrough** (plan Task 10 Step 3). The demo-business recipe below needs no copy of the real books. To try it on
   the owner's own books, the owner copies the data folder as in the recipe's step 3; agents never copy `.data`.
   - Result: not done yet.
2. **The accountant imports into a TEST QuickBooks company** (plan Task 10 Step 4; spec §7; needs the owner's and the
   accountant's consent; agents never log in to QuickBooks). One month's files from the demo business are enough.
   - Online: turn off account numbers, import `chart-of-accounts.csv`, then one `journal-entries-*.csv`.
   - Desktop: import the `.iif`.
   - Unconfirmed until then: the Online Detail Type words (R7), Desktop's 31-character name limit (R5), the
     11-character entry numbers (R4), the MM/DD/YYYY date format, and whether QuickBooks' trial balance for the month
     matches Maslow Books'.
   - Result: not done yet. The agent records it here and fixes any refused table entry with a test.

## How to walk through it on a copy

On the demo business; no `.data` and no `.env` are involved. Never use port 5180. The OFX walkthrough may hold 5191,
so this one uses **5192** and its own folders.

1. **Copy the code** (the destination is a new folder in `$HOME`, never a worktree):

   ```sh
   rsync -a --exclude .data --exclude .env --exclude '.env.*' \
     /Users/kesh/Documents/maslow-books-wt/qb-export/ "$HOME/qb-walkthrough-copy/"
   mkdir -p "$HOME/qb-walkthrough-data"
   ```

2. **Start it on its own empty data folder** (fake AI, no Mercury, no keychain), as one command, and note the server's
   PID:

   ```sh
   cd "$HOME/qb-walkthrough-copy"
   export BOOKS_PORT=5192 \
     BOOKS_DATA_DIR="$HOME/qb-walkthrough-data/books.db" \
     BOOKS_FILES_DIR="$HOME/qb-walkthrough-data/files" \
     BOOKS_SECRET_STORE=memory BOOKS_MERCURY_SCHEDULER=off \
     BOOKS_MERCURY_ENV_FILE="$HOME/qb-walkthrough-data/no-env-file.env" \
     BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 BOOKS_AI_PROVIDERS=fake
   [ "$BOOKS_PORT" = 5192 ] && [ "$BOOKS_DATA_DIR" != "${BOOKS_DATA_DIR#$HOME/qb-walkthrough-data/}" ] && [ "$BOOKS_FILES_DIR" != "${BOOKS_FILES_DIR#$HOME/qb-walkthrough-data/}" ] || { echo "refusing: set BOOKS_PORT=5192, BOOKS_DATA_DIR and BOOKS_FILES_DIR to the copy"; exit 1; }
   npm install && npm start
   ```

   Never drop the guard to "fix" a refusal; fix the exports. It builds the client, then listens at
   `http://127.0.0.1:5192`.

3. **Open `http://127.0.0.1:5192`** and choose **Explore the demo business**. (For the owner's own books instead: stop
   the copy, copy the data folder into `$HOME/qb-walkthrough-data/` yourself as `books.db` and `files`, and start it
   again with the same command.)
4. **Things to look at:**
   - **Money › For your accountant › Files for QuickBooks:** the year defaults to the tax year. Pick the demo's year
     and download. The status line says "Downloaded".
   - In the zip: `README.txt` (import order, the 17 unreviewed entries, the shortened name), the `.iif` in
     `desktop/`, and in `online/` the chart and one CSV per month from August.
   - Open a month's CSV in a spreadsheet: Debits and Credits per journal number are equal.
   - **Taxes › Send to your accountant**, then the package's Download: the zip has a `quickbooks/` folder with the same files.
   - The words on the fold, in a 390px-wide window too.
5. **Stop the server by its PID**, then delete `$HOME/qb-walkthrough-copy` and `$HOME/qb-walkthrough-data`.

## Backlog

- An opt-in "Start with balances on {day}" entry, for a QuickBooks company that doesn't hold the earlier years (R6).
- Custom dates in the "Files for QuickBooks" fold; today it picks a tax year only (R11).
- Name, Class and Location columns in the Online journal-entry CSV (R9).
- An Account Number column in the Online chart-of-accounts CSV (owner question 2).
- Confirm against the accountant's import into a test company: the Online Detail Type words (R7), and QuickBooks
  Desktop's entry-number length and 31-character account-name limit (R4, R5).
- QuickBooks Online's other regional column sets (the spec's "columns vary by region"); today the files follow the US
  sample.
- A QuickBooks Online API connection instead of files.
- Cut long names at a word boundary (`Opening Balance Retained Earnin` reads badly); today the cut is at 31
  characters, then trailing spaces and punctuation are trimmed (R5).
- Styles for the fold's container `mb-accountant__quickbooks` in `theme/money.css`, if the walkthrough finds the
  spacing tight (Task 7).
- Rebase onto `main` after H2a and the OFX import merge (this branch lands third). Expect small conflicts only in:
  - `packages/books-core/src/index.ts` (export lines);
  - `apps/books-local/server/app.ts` (route mounts), `server/errors.ts`, `server/schemas.ts`,
    `server/test/errors.test.ts`;
  - `packages/books-ui/src/api/client.ts`, `api/hooks.ts`, `api/types.ts`,
    `apps/books-local/contract/api-contract.ts`;
  - `packages/books-ui/src/screens/accountant/ForYourAccountant.tsx`;
  - `packages/books-ui/src/help/glossary.ts` (appended entries at the end);
  - `apps/books-local/e2e/fixtures.ts` (`BOOKS_E2E_BASE_PORT`, shared with the OFX branch; keep this branch's
    checked version, R16);
  - `README.md`, `docs/project-history.md`.

  Keep both sides' appended entries. On H2a, check that `books-cloud` mounts the new route in its read-only group and
  that the per-business access check covers it (the CPA package's route is the model). Re-take the count baselines
  from `main` before writing counts anywhere, including `CLAUDE.md`'s counts line, which this branch leaves alone.
  Pushing and the PR wait for the owner's OK, after the walkthrough. Agents never merge.

## Test counts

Run at Close (2026-12-19) on `0d11c98`, from the worktree. All green.

| Suite | Baseline (branch base `b4fe580`) | Now | Added |
|---|---|---|---|
| core (`npm test`) | 1400 (+2 skipped) | 1454 (+2 skipped) | +54 |
| core on Postgres (`npm run test:pg -w @maslow/books-core`, no server needed) | | 1454 (+2 skipped) | |
| ui | 1101 | 1107 | +6 |
| local | 431 | 441 | +10 |
| e2e (from a copy, `BOOKS_E2E_BASE_PORT=5220`) | 127 | 128 | +1 |

- The core baseline was worked out from the per-file counts (Task 5), not run at `b4fe580`. The two skips were
  there before this branch: `parity.real.test.ts` (needs a real Mercury export) and `migrate.test.ts`'s "two
  concurrent migrations" (needs a direct Postgres URL).
- e2e ran at `a7188a7`. The one later commit, `0d11c98`, changed a core test and one README sentence in `files.ts`;
  the e2e checks a different README line ("Turn off account numbers"), so it was not re-run under the machine's load.
- `npm run typecheck` and `npx biome check packages apps scripts biome.json package.json` are clean.
- The retired-word guard is green (part of ui).
