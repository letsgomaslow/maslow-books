# Files for QuickBooks (IIF and journal-entry CSV): outcome

Placeholder written in Task 9 of `docs/superpowers/plans/2026-12-19-quickbooks-export.md`. Task 10 fills in every
section below after the full checks and the walkthrough on a copy. Spec: section 5 of
`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`. Branch: `feature/quickbooks-export`
(not merged; merge order: `feature/hosted-h2a-identity`, then the OFX import, then this branch).

## What shipped

To be written in Task 10.

## Rulings

Copied from the plan. Rulings added during the build continue as R17+.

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
    - IIF segments are cut to 31 characters (QuickBooks Desktop's account-name limit) and trimmed of trailing spaces
      and punctuation;
    - Online names are cut the same way at 100 (QuickBooks Online's account-name limit).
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
  type only when that matches; otherwise its children go flat.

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
    - a month over `maxRows` (default **999** data rows, plus the header) is split at entry boundaries into
      `journal-entries-YYYY-MM-part-1.csv`, `-part-2.csv`, …;
    - an entry with more lines than `maxRows` is refused with `QuickBooksExportError("ENTRY_TOO_LONG")`. This is not
      expected in real books.
  - **Error messages reach the owner's screen** ("Could not download the files: {message}"), so they use plain words
    (no "journal entry", "ledger", "debit"/"credit"):
    - `ENTRY_TOO_LONG`: "The transaction on {Mon D, YYYY} ({description}) has more than {maxRows} lines, too many for
      one QuickBooks file.";
    - `BAD_RANGE`: "The start date {from} is after the end date {to}." (and, from the route's schema, "The dates are
      more than 5 years apart.").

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
    field).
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

## Owner steps

To be written in Task 10.

## How to walk through it on a copy

To be written in Task 10.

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

## Test counts

To be written in Task 10.
