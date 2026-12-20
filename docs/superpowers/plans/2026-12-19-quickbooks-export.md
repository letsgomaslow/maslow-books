# Files for QuickBooks (IIF and journal-entry CSV) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the owner can hand the accountant files that **import into QuickBooks** and carry the categories already
done in Maslow Books, as balanced journal entries:
- an **IIF** file for QuickBooks Desktop (`!ACCNT` account list plus `TRNS`/`SPL`/`ENDTRNS` journal entries);
- **journal-entry CSVs** for QuickBooks Online, one per month and under 1,000 rows each, plus a chart-of-accounts CSV.

The files are offered under **Money › For your accountant** as "Files for QuickBooks" and inside the **CPA package**
zip as a `quickbooks/` folder. The audience is an accounting firm, so every file must be correct and must import
cleanly.

**Architecture:**
- **One reader and two writers in `books-core`**, in a new folder `CORE/export/quickbooks/`:
  - `names.ts`: each ledger's QuickBooks name (`Parent:Child`, cleaned and shortened where QuickBooks needs it) and
    its QuickBooks type (pure, no database);
  - `entries.ts`: every journal entry dated in the range, in a stable order, with a short journal number per entry;
  - `iif.ts`: the Desktop file (pure);
  - `qbo-csv.ts`: the Online journal-entry CSVs, split by month and by a row limit, plus the chart-of-accounts CSV
    (pure);
  - `files.ts`: `quickBooksFiles(db, companyId, range)` returns the folder's files (README, IIF, CSVs and an
    entry-number list). `buildQuickBooksZip` wraps them in a zip and writes the audit row.
- **Both places use the same function.** The new route `GET /quickbooks-files?from&to` serves the zip, and
  `buildCpaPackage` (`CORE/tax/package.ts:349`) adds the same files under `quickbooks/` for the tax year.
- **No migration and no new dependency.** The export only reads `journal_entries`, `journal_lines` and `ledgers`
  (`CORE/db/schema.ts:61-89`, `:156-235`). The zip uses `fflate`, already a `books-core` dependency
  (`packages/books-core/package.json:26`).
- **Money stays `bigint` cents** until the writers format it with `centsToDecimal` (`CORE/tax/csv.ts:10`).
- **UI:** a fifth fold on `UI/screens/accountant/ForYourAccountant.tsx` with a tax-year picker (`defaultTaxYear`,
  `UI/screens/taxes/TaxYearPicker.tsx:11`) and a Download button. It downloads through the existing `downloader`
  (`UI/api/client.ts:281-300`) and saves with `downloadBlob` (`UI/screens/reports/csv.ts`), like the CPA package's
  dialog (`UI/screens/taxes/PackageDialog.tsx:64-88`).

**Tech Stack:** TypeScript (Node ≥ 24.2, ESM, `.ts` imports), PGlite + Drizzle (Postgres through the hosted driver
in `test:pg`), Express 5, React 19 + React Router 7 + TanStack Query, Vitest + Testing Library, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`, §5 ("Gap 3: a file the
accountant can import into QuickBooks"); also §6 Q2 (Online or Desktop) and §7 (owner steps). This plan adds detail
to §5 that the code survey showed it needs. It does not reverse §5. The added detail:
- a colon inside an account name;
- QuickBooks Desktop's name length;
- parent and child account types;
- journal numbers;
- balances before the range.

These are rulings R4–R8 below. The plan wins where they differ.

**Where work happens:** the worktree `/Users/kesh/Documents/maslow-books-wt/qb-export`, on branch
`feature/quickbooks-export`. The branch was cut from `docs/local-ai-and-quickbooks`, which is `main` plus the spec and
the OFX plan. Never switch branches there, and never touch the main clone or other worktrees.

**Merge order (owner, 2026-12-19):**
1. `feature/hosted-h2a-identity`;
2. `feature/ofx-import`;
3. this branch.

This branch rebases onto `main` after the other two land (Task 10 Step 5 has the rebase note). Agents never merge.

**Paths:** all relative to the **repo root** (the folder with the root `package.json`).

| Alias | Path |
|---|---|
| CORE | `packages/books-core/src` |
| CORE-T | `packages/books-core/test` |
| SRV | `apps/books-local/server` |
| SRV-T | `apps/books-local/server/test` |
| UI | `packages/books-ui/src` |
| UI-T | `packages/books-ui/test` |
| E2E | `apps/books-local/e2e` |
| QB | `packages/books-core/src/export/quickbooks` |

**Commands:** run them from the repo root, in the foreground. The worktree is outside the Bash sandbox's write area,
so run test, typecheck, lint and git commands with the sandbox off.

| What | Command |
|---|---|
| Core, one file | `npm test -w @maslow/books-core -- test/<file>.test.ts` |
| Core on the hosted driver | `npm run test:pg -w @maslow/books-core` |
| Server, one file | `npm test -w @maslow/books-local -- server/test/<file>.test.ts` |
| Screens, one file | `npm test -w @maslow/books-ui -- test/<file>.test.tsx` |
| Typecheck | `npm run typecheck` |
| Lint | `npx biome check packages apps scripts biome.json package.json` |
| Everything | `npm test && npm run typecheck && npx biome check packages apps scripts biome.json package.json` |
| e2e | from a copy only (Task 8 gives the recipe) |

**Size:** 9 tasks plus Close, against the spec's estimate of 5–7. The extra tasks are the account-name rules (Task 1)
and the shared bundle with its README (Task 5); the survey showed both are needed for clean imports.

## Scope

**In:**
- the QuickBooks Desktop IIF file: the account list and every journal entry in the range;
- the QuickBooks Online journal-entry CSVs, split under 1,000 rows (by month, then at entry boundaries), plus a
  chart-of-accounts CSV;
- a README for the accountant: import order and settings, shortened names, the journal-number list, and what the
  files leave out;
- the route, the "Files for QuickBooks" fold, and the `quickbooks/` folder in the CPA package;
- golden and invariant tests from a hand-built company and from the demo business;
- one e2e test, docs, and the owner steps.

**Not in this plan (non-goals):**
- **No `.qbo` bank file made by Maslow Books** (spec §5, "Not proposed"). It would need a real bank's `INTU.BID`,
  would pretend to be that bank, and would carry no categories.
- **No import from QuickBooks.** The OFX import is `feature/ofx-import`'s; don't touch `CORE/import/**`.
- **No local AI** (spec §3, the other build).
- **No live QuickBooks connection.** No Intuit API, no OAuth; the files are downloaded and the accountant imports
  them himself.
- **No opening-balance entry for a range that starts after the books start** (R6). That is backlog.
- **No per-line Name (customer or vendor), Class or Location columns** (R9).
- **No hosted wiring.** `books-cloud` is not on this branch. On H2a it mounts books-local's routes, so the new route
  reaches hosted once this branch rebases; Task 10 Step 5 notes the check.
- **No custom date range in the UI.** The fold picks a tax year; the route takes any `from`/`to`. Custom dates in the
  UI are backlog.

## Owner decisions (already made)

- **2026-12-19, spec §6 Q1: "Both, import first."** This export is the third build, after the OFX import and local
  models.
- **2026-12-19, spec §6 Q2, owner: "assume that you have all the approvals".** Spec §5 is approved as written. Build
  **both** formats:
  - IIF for QuickBooks Desktop;
  - the QuickBooks Online journal-entry CSV, matching Intuit's US columns, under 1,000 rows per file and split by
    month, plus a chart-of-accounts CSV, with sub-accounts written `Parent:Child`.
- **Use the accounting account names** (`ledgers.name`), not the plain-word labels.
- **The default range is the tax year.**
- **Where it is offered:** Money › For your accountant, "Files for QuickBooks", and the CPA package zip's `quickbooks/`
  folder.
- **Tax IDs stay masked.** No tax ID is written at all (R12).
- **No `.qbo` bank file.**
- **Golden tests from the demo business:** every entry balances, and per-account totals equal the trial balance for
  the same dates (R3).
- **Merge order:** H2a first, then the OFX import, then this branch.
- **Standing:**
  - plain words for owners, with the accounting term underneath (CLAUDE.md, "Words and design rules");
  - the owner walks through every change on a copy before "merge";
  - merging into `main` needs the owner's OK.

## Owner questions (defaults in force; the build goes ahead on them)

1. **Balances before the range** (R6). Default: none. The README says so: books that span several years need one
   download per tax year, imported oldest first. (A single "from your books start" download is not offered; the fold
   picks tax years only, and a custom range is backlog, R11.)
   - The alternative is a "Balances on {day before}" entry. It would double the balances in a QuickBooks company that
     already holds the earlier years, so it would have to be an explicit choice.
2. **Account numbers** (R5). Default:
   - the IIF carries each ledger's code in `ACCNUM`;
   - the Online CSVs carry names only, because Intuit says to turn account numbers off for the journal import.

   The alternative is an Account Number column in the chart CSV.
3. **QuickBooks Online "Detail Type" words** (R7). The table below is the best reading of Intuit's US list. The owner
   step (the accountant's import into a test company) confirms it. A wrong detail type fails the chart import with a
   message naming the row, and the fix is one table entry.

## Global Constraints

- **Money:** `bigint` cents end to end; formatted only at the very end, by `centsToDecimal` (`CORE/tax/csv.ts:10`).
  Never floats. Debit-positive, like `journal_lines.amount_cents` (`CORE/db/schema.ts:209-210`).
- **Hard rules:**
  - never touch any `.data/` or `.env*` path;
  - never use port 5180 (walkthrough copies 5191+, this build's e2e 5220–5229);
  - no real Mercury API and no real AI providers;
  - don't edit `UI/theme/maslow/`;
  - stop processes only by a PID you started;
  - never point rsync at a worktree as its destination;
  - never push, merge or switch branches.
- **No migration.** The export reads existing tables only. Task 5 Step 4 confirms `drizzle/` is unchanged.
- **No new dependency.** `fflate` is already in `books-core`.
- **Fixtures are made up.** The demo business (`CORE/demo/seed.ts`) and hand-built test companies only. No real
  QuickBooks file and no real account names are committed.
- **Deterministic bytes.** The same books and range give the same bytes:
  - entries are ordered by content (R4), never by UUID alone;
  - zip times are fixed, as in `CORE/tax/package.ts:331-336`;
  - every date printed in a file comes from the caller's `today` seam, never the wall clock when `today` is given
    (the CPA package passes its own `today` through, Task 5).
- **Internal helpers stay internal.** `ledgerActivity`, `loadLedgers` and `LedgerRecord` are imported from
  `CORE/reports/activity.ts` (in tests too). Never add them to `CORE/index.ts`: `CORE-T/api.test.ts:9-11` pins them
  as not exported.
- **Types:**
  - no `any`;
  - every switch over a QuickBooks type union ends in an exhaustive `never` check;
  - functions under about 50 lines where practical.
- **Words:**
  - owner-facing text uses plain words: never "journal entry", "ledger", "debit"/"credit" (other than "credit card"),
    "chart of accounts" or "IIF" on their own;
  - "QuickBooks" is a product name and is fine;
  - the accounting term goes in the fold's `term` (the `?` badge) and in the glossary's `cpaWord`;
  - the files themselves are the accountant's and keep accounting words, as the CPA package's README does
    (`CORE-T/cpa-package.test.ts:114`);
  - `/for-your-accountant` is in neither the guard's `OWNER_PAGES` (`UI-T/fixtures/owner-pages.ts`) nor its
    `ACCOUNTANT` list (`UI-T/plain-words.test.tsx:86-92`), so nothing scans the new fold. Task 7 adds an explicit
    `findRetiredWords` check on its strings.
- **Shared files** (also edited by `feature/ofx-import` and the local-AI build):
  - `UI-T/plain-words.test.tsx`;
  - `UI/help/glossary.ts`;
  - `README.md`;
  - `docs/project-history.md`.

  Append your own entries only. Never reorder or reformat existing ones; the later rebases must stay easy.
- **Commits:**
  - Conventional Commits;
  - explicit `git add <paths>`, never `-A`;
  - run lint before each commit (`--write` on your own files only);
  - every message ends with a blank line, then `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- **One implementer and one reviewer per task;** a final whole-branch review; then the outcome doc (Task 10).
- **Machine load is high.** A timeout failure counts only if it also fails when re-run alone.

## Review Focus

1. **Every entry balances, and the totals tie out.**
   - Each IIF `TRNS…ENDTRNS` block sums to zero.
   - Each Online journal number's Debits equal its Credits.
   - Per-account sums over all files equal `ledgerActivity(…, "activity")` for the range.
   - For a range starting at or before the first entry, they also equal `trialBalance({asOf: to})`.
   - Tested on the demo **and** on a range that starts mid-books, where the two differ (Task 2).
2. **A colon is not a parent.** `41250 "Services Revenue: Refunds"` (`CORE/chart/starter.ts:90`) must not import as
   a sub-account of "Services Revenue". Pinned in Task 1.
3. **Parent and child types agree.** QuickBooks requires a sub-account to have its parent's type. Bank ledgers sit
   under `10000 Cash and Cash Equivalents`, cards under `21000 Credit Cards Payable`, and loans under `27050`
   (`CORE/accounts/source-accounts.ts:32-60`, `:187-199`). Pinned in Task 1.
4. **Desktop's 31-character name limit, and one name per account.** Every IIF name segment is ≤ 31 characters.
   "Owner, Partner, or Member Contributions" (39) and "Opening Balance Retained Earnings" (33) are among the
   starter names that overflow. Every exported `fullName` is unique **case-insensitively across the whole list**
   (QuickBooks matches names case-insensitively and would merge two ledgers silently; Maslow Books only keeps sort
   codes unique, `CORE/ledger/chart-edit.ts:25-26`). Tie-outs are done by `ledgerId` through a one-to-one
   `fullName → ledgerId` map, never by summing per name. Pinned in Task 1.
5. **One entry is never split across files,** and no Online file has 1,000 or more data rows. Pinned in Task 4 with a
   small `maxRows`.
6. **Stable bytes.** Entries with the same date are ordered by content, so two runs give identical files. Pinned in
   Task 2 (two orders of insertion, same bytes).
7. **Text safety.**
   - IIF fields carry no tab, CR, LF or `"`.
   - Every file is ASCII after cleaning (`—` → `-`, `é` → `e`): account names through `cleanSegment`, memos and
     descriptions through `cleanText` (R5).
   - **No spreadsheet formulas.** Accountants open these files in Excel before importing, and descriptions and names
     can come from bank data an outsider controls. Account names lose any leading `=`, `+`, `-`, `@` in cleaning
     (R5), so the same name stays matchable in every file with no leading `'`. Memos and descriptions go through
     `formulaSafe` in the IIF, the Online CSVs and `entry-numbers.csv`. No field in any file starts with `=`, `+`,
     `-` or `@`, except a negative IIF `AMOUNT`.

   Pinned in Tasks 1, 3, 4 and 5.
8. **No tax ID leaks.** The demo with a fictional EIN and a contractor TIN: no file in `quickbooks/` holds either
   (Task 5; the e2e leak scan in `E2E/taxes.spec.ts:282-302` covers the CPA package's new folder for free).
9. **No A/R or A/P type is ever written,** so the Online import never demands a Name (R9). Pinned in Task 1.

## Rulings made in this plan (copy them into the outcome doc's Rulings section)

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

---

### Task 1: QuickBooks names and types for the chart

**Files:**
- Create: `QB/names.ts`, `QB/types.ts`, `CORE-T/quickbooks-names.test.ts`.
- Modify: none.

**Interfaces:**
- `QB/types.ts`:
  - `type QbType = "BANK" | "CCARD" | "OCASSET" | "FIXASSET" | "OASSET" | "OCLIAB" | "LTLIAB" | "EQUITY" | "INC" |
    "EXINC" | "COGS" | "EXP" | "EXEXP"`;
  - `interface QbAccount { ledgerId: string; sortCode: string; fullName: string; segments: string[]; qbType: QbType;
    onlineType: string; onlineDetail: string; shortenedFrom: string | null; flat: boolean }`;
  - `class QuickBooksExportError extends Error { code: "ENTRY_TOO_LONG" | "BAD_RANGE" }`, with the plain-word messages
    of R9.
- `QB/names.ts`:
  - `cleanSegment(name: string, sortCode: string): string` (R5, steps 1–8);
  - `cleanText(s: string | null): string` (R5, steps 1–4 and 6; used by Tasks 3–5 for memos and descriptions);
  - `qbTypeOf(l: Pick<LedgerRecord, "sortCode" | "type" | "subType" | "financialAccountType">): QbType` (R7, steps
    1–4). `LedgerRecord` comes from `CORE/reports/activity.ts:8` (imported from there, never from `CORE/index.ts`).
  - `onlineTypeOf(t: QbType, l: Pick<LedgerRecord, "sortCode" | "requiredPurpose">): { type: string; detail: string }`
    (the R7 table, with an exhaustive `never` check);
  - `quickBooksAccounts(all: LedgerRecord[], usedIds: Set<string>): QbAccount[]` (R5, R7 parent rule, R10). Ordered
    so parents come before children, then by sort code.

- [ ] **Step 1: Write the failing tests** in `CORE-T/quickbooks-names.test.ts`. They are pure: build `LedgerRecord`s
  from `STARTER_CHART` (`CORE/chart/starter.ts:52`) with made-up ids, plus bank and card ledgers shaped like
  `LEDGER_PLACEMENT` (`CORE/accounts/source-accounts.ts:32-60`).
  - `it("a colon in a name is not a parent")`: `cleanSegment("Services Revenue: Refunds", "41250")` is
    `"Services Revenue - Refunds"`. That ledger's `fullName` has no `:`.
  - `it("cleans text QuickBooks can't take")`: `"Café — “Main” \tSt…"` becomes `"Cafe - 'Main' St..."`;
    `"   "` becomes `"Account 55500"`; `cleanText(null)` is `""` and `cleanText("a: b")` keeps its colon.
  - `it("a name can't start like a formula")`: `"- Misc"` → `"Misc"`, `"=SUM(A1) Fees"` → `"SUM(A1) Fees"`,
    `"@home"` → `"home"`, `"+ - x"` → `"x"`, `"="` → `"Account 55500"`.
  - `it("every IIF segment is at most 31 characters and every full name is unique")`: over the whole starter chart
    plus two banks and a card. Pin `"Owner, Partner, or Member Contributions"` → `"Owner, Partner, or Member Contr"`,
    and check `shortenedFrom` is set for it. Assert
    `new Set(accounts.map((a) => a.fullName.toLowerCase())).size === accounts.length`.
  - `it("two names that collide after cutting get (2)")`: two siblings whose first 31 characters match.
  - `it("identical names and names that differ only in case get (2)")`: two sibling ledgers both named `Meals`, and
    two named `Software` and `SOFTWARE`; the later sort code gets ` (2)` in each pair.
  - `it("a flattened child that matches a root name gets (2)")`: a mixed-type child of `10000` named
    `Other Current Assets`, next to the root `15000 Other Current Assets`; after flattening, the later sort code gets
    ` (2)`.
  - `it("banks sit under a Bank parent, cards under a Credit Card parent")`: `10000` and a bank child (`1101`) are both
    `BANK`, with fullName `"Cash and Cash Equivalents:Everyday Checking"`; `21000` and a card are both `CCARD`.
  - `it("children of mixed types are exported flat")`: give `10000` a bank child and an `OCASSET` child. Both come
    out with `flat: true` and no parent prefix.
  - `it("maps every starter sub-type, and never writes A/R or A/P")`: every starter ledger's `qbType` is in the
    table; no `onlineType` is `"Accounts receivable (A/R)"` or `"Accounts payable (A/P)"`. Pin `16900` → `OASSET`,
    `80200` → Detail Type `"Retained Earnings"`, `16645` → Detail Type `"Accumulated Depreciation"`.
  - `it("mirror-shaped ledgers fall back safely")`: a `treasury` ledger is `BANK`; a ledger with an unknown
    `financialAccountType` and an unknown `subType` (say `"somethingNew"`) takes its type from `type` for each of the
    five types (asset → `OCASSET`, …); none of them is ever an A/R or A/P type.
  - `it("lists only used ledgers and their parents")`: `usedIds` = one bank child; the list is `10000` then the
    child.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/quickbooks-names.test.ts`.
  Expected: FAIL (the modules don't exist).
- [ ] **Step 3: Implement.**
  - `cleanSegment` is a pure string pipeline: `normalize("NFKD")`, strip `\p{M}`, a small map for punctuation, then
    `/[^\x20-\x7E]/g` → space.
  - Cut at 31 with `slice(0, 31).replace(/[\s,.;:-]+$/, "")`.
  - Resolve collisions after flattening, per final parent, case-insensitively, in sort-code order (R5).
  - Build the tree from `parentId`, as `ledgerTree` does (`CORE/ledger/chart.ts:51-60`), restricted to used ledgers
    and their ancestors.
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-core -- test/quickbooks-names.test.ts && npm run typecheck`.
  Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/export/quickbooks/names.ts packages/books-core/src/export/quickbooks/types.ts packages/books-core/test/quickbooks-names.test.ts`

  ```
  feat(core): name and type each account the way QuickBooks imports it

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 2: The entries in a date range, in a stable order, with journal numbers

**Files:**
- Create: `QB/entries.ts`, `CORE-T/quickbooks-entries.test.ts`.
- Modify: `QB/types.ts`. Add `interface QbLine { ledgerId: string; amountCents: Cents; memo: string | null }` and
  `interface QbEntry { entryId: string; date: string; description: string; journalNo: string; reviewed: boolean;
  lines: QbLine[] }`.

**Interfaces:**
- `loadQuickBooksEntries(db: BooksDb, companyId: string, range: { from: string; to: string }): Promise<QbEntry[]>`.
  - One SQL read of entries and lines, shaped like `ledgerLines` (`CORE/tax/package-csv.ts:69-90`); it also selects
    `e.entry_at` and `e.review_status`. Then it groups by entry, sorts per R4 in TypeScript, and numbers the entries.
  - Validates the range with `assertIsoDate` (`CORE/reports/periods.ts`). `from > to` throws
    `QuickBooksExportError("BAD_RANGE")`.
- `accountTotals(entries: QbEntry[]): Map<string, Cents>`: per-ledger debit-positive sums, used by tests and the
  README.

- [ ] **Step 1: Write the failing tests.**
  - `beforeAll`: `newTestDb()` (`CORE-T/helpers.ts:35`) and
    `createDemoBusiness(db, store, { today: "2027-01-15" }, "t")` (as `CORE-T/cpa-package.test.ts` does), so the demo
    months fall in 2026.
  - `it("every demo entry balances")`: for each entry, the line cents sum to `0n`, and there are at least 2 lines.
  - Import `ledgerActivity` and `loadLedgers` from `../src/reports/activity.ts`, not from `../src/index.ts`.
  - `it("totals per account equal the year's activity and the trial balance")`: with range `2026-01-01..2026-12-31`,
    - `accountTotals` equals `ledgerActivity(db, demo, [{startDate, endDate}], "activity")` mapped to the first
      column (`CORE/reports/activity.ts:38-54`), exactly, zeros included;
    - with `tb` = ledgerId → `debitCents − creditCents` of `trialBalance({asOf: "2026-12-31"})`: for every key of
      `accountTotals`, `(tb.get(id) ?? 0n) === total`, and every `tb` key is a key of `accountTotals` (R3);
    - `19300 Credit Card Payments in Transit` (where the demo's matched card payments meet,
      `CORE/demo/statements.ts:105-110`, `CORE/import/transfers.ts:53-63`) is present in `accountTotals` with a total
      of `0n` and absent from `tb`, so the zero rule is exercised. If the demo's 19300 doesn't net to zero for the
      year, pin any ledger that does, found by query, and say which in the test.
  - `it("a range that starts mid-books ties to activity, not to the balance from inception")`: from the first day of
    the demo's second month to the year end. `accountTotals` equals `ledgerActivity(…"activity")`, and
    `trialBalance(to) − trialBalance(from − 1)` per ledger, reading a missing row as `0n` on either side. Assert that for at least one ledger it is **not** equal to
    `trialBalance(to)`, so the test can tell the two apart.
  - `it("journal numbers are MBYYMM-NNNN, unique and in order")`: every `journalNo` matches `/^MB\d{4}-\d{4}$/` and
    is unique, and the sequence restarts at `0001` each month.
  - `it("the same books give the same order whatever the insertion order")`:
    - two fresh companies (`createCompany(db, {…, chart: "starter"})`, `CORE/ledger/company.ts:69`) get the same three
      same-day entries through `postEntry` (`CORE/ledger/post.ts:26`), inserted in opposite orders;
    - each company's `QbEntry[]` is mapped to a comparable shape: drop `entryId`, and replace each line's `ledgerId`
      with that company's ledger `sortCode` (ledger ids are random per company, so the raw arrays can never be
      equal);
    - the mapped arrays are deep-equal, and the journal numbers match position by position.
  - `it("unreviewed and opening entries are included")`: one entry posted with `reviewStatus: "unreviewed"` and one
    with `isOpeningBalance: true`, both inside the range, are both present.
  - `it("refuses from after to, in plain words")`: expect `QuickBooksExportError` with code `BAD_RANGE` and the R9
    message; `findRetiredWords(message)` (imported from `../../books-ui/src/help/retired.ts`, as
    `CORE-T/plain-words-core.test.ts:7` does) is `[]`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/quickbooks-entries.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** per R2 and R4. The canonical line text for ordering is
  `lines.map(l => \`${sortCode}:${cents}\`).join("|")`, using the ledger's sort code, which is joined in the same
  query. Keep functions small: the query, `groupEntries`, `compareEntries` and `numberEntries`.
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-core -- test/quickbooks-entries.test.ts && npm run
  typecheck`. Expected: PASS. Also run `npm run test:pg -w @maslow/books-core -- test/quickbooks-entries.test.ts` if
  the hosted driver is available locally (skip with a note if it needs a server that isn't running).
- [ ] **Step 5: Commit.** `git add packages/books-core/src/export/quickbooks/entries.ts packages/books-core/src/export/quickbooks/types.ts packages/books-core/test/quickbooks-entries.test.ts`

  ```
  feat(core): read a date range's entries in a stable, numbered order for QuickBooks

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 3: The QuickBooks Desktop file (IIF)

**Files:**
- Create: `QB/iif.ts`, `CORE-T/quickbooks-iif.test.ts`.

**Interfaces:**
- `iifFile(accounts: QbAccount[], entries: QbEntry[]): string`, per R8.
- `iifField(s: string): string` replaces tab, CR, LF and `"`. It is a last guard: names arrive cleaned by
  `cleanSegment`, and `MEMO` text is built as `formulaSafe(cleanText(memo ?? description))` (R8), so it is ASCII.
- `usDate("2026-01-05")` → `"01/05/2026"` (shared with Task 4; put it in `QB/types.ts` or a small `QB/format.ts`).

- [ ] **Step 1: Write the failing tests.** They are pure: build `QbAccount[]` with `quickBooksAccounts` (Task 1) and
  hand-written `QbEntry[]`.
  - `it("writes the exact bytes for a small company")` is the **golden test**. Use three accounts:
    - a bank under `10000`;
    - `55500 Meals`;
    - `41250 Services Revenue: Refunds`.

    Use two entries:
    - a coffee: Dr Meals 4.50, Cr bank 4.50, memo `Tab\there "quoted"`;
    - a refund across three lines, one line with memo `Café — “Main”` and one with memo `=HYPERLINK("x")`.

    Compare against an inline expected string, built with `\t` and `\r\n`. It contains:
    - `!ACCNT…` headers;
    - `ACCNT\tCash and Cash Equivalents\tBANK\t\t10000`;
    - `ACCNT\tCash and Cash Equivalents:Everyday Checking\tBANK\t\t1101`;
    - `TRNS\t\tGENERAL JOURNAL\t01/05/2026\tMeals\t\t4.50\tMB2601-0001\tCoffee`;
    - `SPL\t\tGENERAL JOURNAL\t01/05/2026\tCash and Cash Equivalents:Everyday Checking\t\t-4.50\tMB2601-0001\tTab
      here 'quoted'`;
    - the refund's memos as `Cafe - 'Main'` and `'=HYPERLINK('x')`;
    - `ENDTRNS`;
    - a final CRLF.
  - `it("every TRNS block sums to zero")`: parse the output back (split on CRLF and tab) and sum `AMOUNT`
    (string-to-cents with the same rule `centsOf` uses in `E2E/taxes.spec.ts:24-30`) per block.
  - `it("is ASCII with no stray tabs inside fields")`: every line's field count equals its header's, and every byte
    is < 0x80.
  - `it("no field starts like a formula")`: over the golden output and the demo's file, no tab-separated field
    starts with `=`, `+`, `-` or `@`, except the `AMOUNT` field of a `TRNS`/`SPL` row matching `/^-\d+\.\d{2}$/`.
  - `it("the demo's year ties out in the file")`, using the Task 2 demo setup in `beforeAll`: build a
    `fullName → ledgerId` map from the `QbAccount[]` and assert it is one-to-one; the per-`ACCNT` sums of the parsed
    IIF, mapped to `ledgerId` through it, equal `accountTotals`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/quickbooks-iif.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** per R8. Amounts use `centsToDecimal` (`CORE/tax/csv.ts:10`), which keeps the sign and
  writes no thousands separators.
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-core -- test/quickbooks-iif.test.ts && npm run typecheck`.
  Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/export/quickbooks/iif.ts packages/books-core/src/export/quickbooks/types.ts packages/books-core/test/quickbooks-iif.test.ts` (and `QB/format.ts` if created)

  ```
  feat(core): write the books' entries as a QuickBooks Desktop IIF file

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 4: The QuickBooks Online files (journal-entry CSVs and the chart of accounts)

**Files:**
- Create: `QB/qbo-csv.ts`, `CORE-T/quickbooks-online.test.ts`.

**Interfaces:**
- `onlineChartCsv(accounts: QbAccount[]): string`: `Account Name,Type,Detail Type`, then one row per account (R9).
- `onlineJournalFiles(accounts: QbAccount[], entries: QbEntry[], opts?: { maxRows?: number }): { path: string;
  text: string; rows: number }[]`. Paths are relative to the `quickbooks/` folder: `online/journal-entries-2026-01.csv`
  or `online/journal-entries-2026-01-part-2.csv` (R9).
- Reuses `csvLine` and `formulaSafe` from `CORE/tax/csv.ts:22-25`, `usDate` from Task 3 and `cleanText` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - `it("writes Intuit's US columns, one row per line")`: the golden test for the Task 3 company. The exact text,
    starting `Journal No.,Journal Date,Account Name,Debits,Credits,Description,Name\r\n`, then
    `MB2601-0001,01/05/2026,Meals,4.50,,Coffee,\r\n`, and so on. Debits and Credits are positive, and one of the two
    is empty.
  - `it("one file per month")`: entries in January and March give exactly `online/journal-entries-2026-01.csv` and
    `online/journal-entries-2026-03.csv`; there is no empty February file.
  - `it("splits a month at entry boundaries under maxRows")`: with `maxRows: 5` and four 2-line entries in one month,
    the files are `-part-1` (2 entries, 4 rows) and `-part-2` (2 entries, 4 rows). No journal number appears in two
    files.
  - `it("refuses an entry longer than maxRows, in plain words")`: one 6-line entry with `maxRows: 5` throws
    `QuickBooksExportError` `ENTRY_TOO_LONG` with the R9 message (its date as `Jan 5, 2026` and its description);
    `findRetiredWords(message)` is `[]` (imported as in Task 2).
  - `it("the default stays under 1,000 rows")`: 1,200 two-line entries in one month give files of at most 999 data
    rows each, and the row count over all files is 2,400.
  - `it("no cell starts like a formula")`: description `=SUM(A1)` becomes `'=SUM(A1)`; a ledger named `- Misc`
    appears as `Misc` in both the chart CSV and the journal CSV, with no leading `'`. Over the golden output and the
    demo's files, no cell of any row starts with `=`, `+`, `-` or `@`.
  - `it("non-ASCII text is cleaned")`: a memo `Café — “Main”` is written `Cafe - 'Main'`, and every byte of every
    file is < 0x80.
  - `it("debits equal credits per journal number, and the demo ties out")`: parse all of the demo year's files. Per
    `Journal No.` the debits equal the credits; per account, mapped to `ledgerId` through the one-to-one
    `fullName → ledgerId` map (as in Task 3), the totals equal `accountTotals` (Task 2).
  - `it("the chart lists parents first, with Type and Detail Type from the table")`: the Task 1 list's rows, with
    `Cash and Cash Equivalents` before `Cash and Cash Equivalents:Everyday Checking`, both `Bank,Checking`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/quickbooks-online.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** per R9. Group by `date.slice(0, 7)`, then pack entries greedily up to `maxRows`. Name the
  files with `-part-n` only when a month has more than one.
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-core -- test/quickbooks-online.test.ts && npm run
  typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/export/quickbooks/qbo-csv.ts packages/books-core/test/quickbooks-online.test.ts`

  ```
  feat(core): write QuickBooks Online journal-entry and chart-of-accounts CSVs

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 5: The bundle, its README, and the CPA package's `quickbooks/` folder

**Files:**
- Create:
  - `QB/files.ts`, `QB/index.ts` (re-exports), `CORE-T/quickbooks-files.test.ts`;
  - `CORE/tax/package-files.ts`: a small shared module holding `PackageFile` (`CORE/tax/package.ts:31-35`, now
    exported), `text`, `slugOf` (`:40-48`), `loadBusiness` with its `Business` type (`:50-67`) and `zip`
    (`:332-336`), moved there unchanged. Both `CORE/tax/package.ts` and `QB/files.ts` import from it, so the two
    never import each other (no import cycle). `package.ts` re-exports `slugOf` so existing importers keep working.
- Modify:
  - `CORE/index.ts`: export `quickBooksFiles`, `buildQuickBooksZip`, `QuickBooksExportError` and the
    `QuickBooksRange` type, next to `buildCpaPackage` (`:268`). **Do not** export `ledgerActivity`, `loadLedgers` or
    `LedgerRecord` (`CORE-T/api.test.ts:9-11`).
  - `CORE/tax/package.ts`:
    - move the helpers above into `package-files.ts` and import them from there;
    - in `buildCpaPackage` (`:349-383`), add
      `quickBooksFiles(db, companyId, { from: \`${taxYear}-01-01\`, to: \`${taxYear}-12-31\` }, { today })`, passing
      the package's own `today` (`:356`) so the folder's README carries the package's date and the bytes don't
      depend on the wall clock. Each path is prefixed with `quickbooks/`, after `detailFiles` and before the
      receipts;
    - each file's `about` is set, so the package README lists it (`readme`, `:296-317`).
  - `CORE-T/cpa-package.test.ts`:
    - `:88-99`: add the new paths to the pinned file list, in order;
    - `:253-261` ("…the file list is unchanged"): the count `toHaveLength(9)` becomes 9 plus the number of
      `quickbooks/` files for that company's year. Prefer filtering: `filter((p) => !p.startsWith("receipts/") &&
      !p.startsWith("quickbooks/"))` keeps `toHaveLength(9)`, and a separate assertion checks that
      `quickbooks/README.txt` is present. Keep the test's title;
    - add an assertion that the demo package's `quickbooks/README.txt` contains "Jan 15, 2027" (the package's
      `TODAY`).

**Interfaces:**
- `QuickBooksRange = { from: string; to: string }`.
- `quickBooksFiles(db, companyId, range, opts?: { today?: string; maxRows?: number }): Promise<PackageFile[]>`.
  Paths are relative to the folder, in this order:
  1. `README.txt`;
  2. `desktop/{slug}-{from}-to-{to}.iif`;
  3. `online/chart-of-accounts.csv`;
  4. `online/journal-entries-*.csv`;
  5. `entry-numbers.csv`.

  `slug` is `slugOf` of the business name from `loadBusiness`, both from `CORE/tax/package-files.ts`.
  - `today` defaults to `localToday()` only when the caller gives none; the CPA package always gives its own.
  - The README's opening-balance note reads `openingBalanceCents` from the loaded `LedgerRecord`s (R6).
  - `entry-numbers.csv`'s Description goes through `cleanText` and `formulaSafe`.
- `buildQuickBooksZip(db, companyId, range, actor, opts?): Promise<{ fileName: string; bytes: Uint8Array }>`.
  - Zips the files under a `quickbooks/` folder, with fixed times through `zip` from `CORE/tax/package-files.ts`.
  - Writes the R13 audit row.
  - The file name is `{slug}-{from}-to-{to}-quickbooks.zip`.

- [ ] **Step 1: Write the failing tests** (`CORE-T/quickbooks-files.test.ts`; demo with `today: "2027-01-15"`).
  - `it("the folder holds the README, the IIF, the chart and one CSV per month")`: the exact path list for the demo's
    year.
  - `it("the README gives the import order, the counts and the notes")`: it contains:
    - "Turn off account numbers";
    - "chart-of-accounts.csv";
    - "MM/DD/YYYY";
    - the R6 balances line with the dates;
    - "entries are not reviewed yet" with the demo's unreviewed count (the demo leaves its last month unreviewed,
      `E2E/taxes.spec.ts:11-12`);
    - the "Names that differ from the books" section listing `Owner, Partner, or Member Contributions` when that ledger is used. If
      the demo doesn't use it, assert on a hand-built company that does.
  - `it("entry-numbers.csv maps every journal number to its entry")`: one row per entry,
    `Journal No.,Date,Description,Entry ID`.
  - `it("no tax ID in any file")`:
    - set a fictional EIN `00-0001234` with `updateBusinessProfile`;
    - add a payee with TIN `000-00-4321` (`savePayee`, as `CORE-T/cpa-package.test.ts` does);
    - no file contains `00-0001234`, `000001234`, `000-00-4321` or `000004321`.
  - `it("the zip is audited without values")`: one `quickbooks_files.download` row whose `after` is
    `{from, to, entryCount, fileCount}`.
  - `it("the same books give the same zip bytes")`: two calls with the same `today` are byte-equal.
  - `it("no field in any file starts like a formula")`: a hand-built company with a ledger named `=Fees` and an entry
    whose description is `@Vendor` and memo `+1 refund`; across the IIF, the chart CSV, every journal CSV and
    `entry-numbers.csv`, no field starts with `=`, `+`, `-` or `@` (negative IIF amounts excepted, as in Task 3).
  - `it("works on an empty range")`: a year with no entries gives the README (saying "No entries in this range"), an
    IIF with only the `!` headers, and a chart CSV with only its header. There are no journal-entry CSVs.
  - In `CORE-T/cpa-package.test.ts`: the pinned list gains, after `corrections/prior-period-corrections.csv`:
    - `quickbooks/README.txt`;
    - `quickbooks/desktop/riverbend-studio-2026-01-01-to-2026-12-31.iif`;
    - `quickbooks/online/chart-of-accounts.csv`;
    - the month files;
    - `quickbooks/entry-numbers.csv`.

    Its existing tax-ID scan then covers them.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/quickbooks-files.test.ts
  test/cpa-package.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** per R13 and R14. Keep `readme` text building in its own function, under 50 lines,
  reusing `formatLongDate` (`CORE/dates.ts:20`).
- [ ] **Step 4: Confirm no migration.** Run: `git status --porcelain packages/books-core/drizzle`. Expected: nothing.
  Then run: `npm test -w @maslow/books-core && npm run typecheck`. Expected: PASS, at the baseline core count plus
  this branch's new tests. Take the baseline by running the core suite once before Task 1 and recording it in the
  progress ledger. The repo CLAUDE.md's figure (1381 +1 skipped, 2026-11-30) predates later merges, so don't use it
  as the baseline.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/export/quickbooks/files.ts packages/books-core/src/export/quickbooks/index.ts packages/books-core/src/index.ts packages/books-core/src/tax/package.ts packages/books-core/src/tax/package-files.ts packages/books-core/test/quickbooks-files.test.ts packages/books-core/test/cpa-package.test.ts`

  ```
  feat(core): bundle the QuickBooks files with a README and add them to the CPA package

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 6: Server: `GET /quickbooks-files`

**Files:**
- Create: `SRV/routes/quickbooks-files.ts`, `SRV-T/quickbooks-files.test.ts`.
- Modify:
  - `SRV/schemas.ts`: `quickBooksFilesQuery = z.object({ from: isoDate, to: isoDate })` with a `.superRefine` for
    `from ≤ to` and at most 5 years apart (R11). `isoDate` is at `:24`.
  - `SRV/app.ts`: import and mount `quickBooksFilesRoutes(db)` next to `cpaPackageRoutes` (`:33`, `:167`).
  - `apps/books-local/contract/api-contract.ts`:
    - add `QuickBooksFilesQuery` to the type imports (`:164`) and `quickBooksFilesQuery` to the schema imports
      (`:291`);
    - add an `Expect<Same<keyof z.input<typeof quickBooksFilesQuery>, keyof QuickBooksFilesQuery>>` line next to the
      CPA one (`:599`).
  - `UI/api/types.ts`: `export interface QuickBooksFilesQuery { from: IsoDate; to: IsoDate }`, next to
    `CpaPackageQuery` (`:1991-1995`). The contract imports it from there.

**Interfaces:**
- The route mirrors `SRV/routes/cpa-package.ts`:
  - `refuseTaxIds(req)`;
  - `parse(quickBooksFilesQuery, req.query)`;
  - `buildQuickBooksZip(db, companyOf(res).id, range, ACTOR)`;
  - `Content-Type: application/zip`, `Content-Disposition: attachment; filename="…"`,
    `Cache-Control: private, no-store`.
- `QuickBooksExportError` maps to:
  - 400 `BAD_RANGE`;
  - 422 `ENTRY_TOO_LONG`, with its message.

  Map it where the app maps other core errors (`SRV/errors.ts`).

- [ ] **Step 1: Write the failing tests**, using `startHarness` (`SRV-T/helpers.ts`) as `SRV-T/cpa-package.test.ts`
  does.
  - `it("serves a zip named for the business and range")`: headers as above. The file name is
    `working-books-2025-01-01-to-2025-12-31-quickbooks.zip`, and the zip holds `quickbooks/README.txt` and
    `quickbooks/online/chart-of-accounts.csv`.
  - `it("the mirror gets its files too, and the download is audited")`: 200 on `m(...)`, plus one
    `quickbooks_files.download` audit row.
  - `it("refuses a bad range")`:
    - `from` after `to` gives 400 naming `to`;
    - a missing `from` gives 400;
    - `2026-02-30` gives 400;
    - a range of more than 5 years gives 400.
  - `it("refuses a tax-ID option")`: `?includeTaxIds=true` gets the same refusal as the CPA package
    (`refuseTaxIds`).
  - `it("the route is behind the loopback guard")`: with the raw `request` helper from `SRV-T/host-guard.test.ts`,
    `GET` the route's path with `Host: evil.example:5180` gives 403 `FORBIDDEN_HOST`, and with
    `Origin: http://evil.example` gives 403 `FORBIDDEN_ORIGIN` (`SRV/host-guard.ts:33-40`, mounted at
    `SRV/app.ts:191`). This pins the guard on this route, so a later remount can't drop it unnoticed.
  - `it("refuses a bad range in plain words")`: each 400 message from the route's schema (from after to; more than
    5 years) passes `findRetiredWords` with `[]`, imported by relative path as `CORE-T/plain-words-core.test.ts:7`
    does (`../../../../packages/books-ui/src/help/retired.ts` from `SRV-T`; adjust to the real depth).
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-local -- server/test/quickbooks-files.test.ts`.
  Expected: FAIL (404).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-local && npm run typecheck`. Expected: PASS (about 431 plus
  the new tests).
- [ ] **Step 5: Commit.** `git add apps/books-local/server/routes/quickbooks-files.ts apps/books-local/server/schemas.ts apps/books-local/server/app.ts apps/books-local/server/errors.ts apps/books-local/contract/api-contract.ts apps/books-local/server/test/quickbooks-files.test.ts packages/books-ui/src/api/types.ts`

  ```
  feat(local): download the QuickBooks files for a date range

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 7: UI: "Files for QuickBooks" under For your accountant

**Files:**
- Create: `UI/screens/accountant/QuickBooksFiles.tsx`, `UI-T/quickbooks-files.test.tsx`.
- Modify:
  - `UI/api/client.ts`: in the same group as `cpaPackage` (`:573-574`), add `quickBooksFiles: (c, q) =>
    download(co(c, \`/quickbooks-files?from=${q.from}&to=${q.to}\`))`.
  - `UI/api/hooks.ts`: `useQuickBooksFiles()`, a copy of `useCpaPackage`'s shape (`:1254-1261`).
  - `UI/screens/accountant/ForYourAccountant.tsx`: after the four link folds, render one more
    `<Fold title="Files for QuickBooks" term="IIF and journal-entry CSV">` holding `<QuickBooksFiles />`.
  - `UI/help/glossary.ts`: **append** one entry at the end of `GLOSSARY` (after `send-to-my-cpa`, `:220-226`); don't
    touch the others:
    ```ts
    {
      id: "files-for-quickbooks",
      term: "Files for QuickBooks",
      meaning: "Your categorized transactions as files your accountant can bring into QuickBooks",
      cpaWord: "IIF and journal-entry CSV",
      seeAlso: ["package-for-your-cpa"],
    },
    ```
  - `UI-T/money-overview.test.tsx:375-420`: the two For your accountant tests still pass. Add one test that the fifth
    fold is there and holds the year picker.

**What the fold says** (plain words; the guard words are checked in Step 1):
- "Your categorized transactions for the year, as files your accountant can bring into QuickBooks. For QuickBooks
  Online and QuickBooks Desktop."
- the "Tax year" picker (`TaxYearPicker` with `useTaxYear`, `UI/screens/taxes/TaxYearPicker.tsx:24-68`);
- the button "Download files for QuickBooks";
- under the button: "Send the whole file to your accountant. The note inside says how to bring it in.";
- while preparing, an `aria-live` status: "Preparing the files for QuickBooks, {year}…"; then "Downloaded {file
  name}";
- on error: "Could not download the files: {message}" through `ErrorAlert`.

- [ ] **Step 1: Write the failing tests** in `UI-T/quickbooks-files.test.tsx`, with the `mockFetch` and
  `TestProviders` helpers that `UI-T/money-overview.test.tsx` uses.
  - **Pinning the clock and the books start.** `QuickBooksFiles` takes an optional `today?: IsoDate` prop and passes
    it to `useTaxYear(today)` (`UI/screens/taxes/TaxYearPicker.tsx:24`), as `YearEndScreen` takes `today`
    (`UI-T/package-dialog.test.tsx:24`). `ForYourAccountant` renders it without the prop. The tests render it with
    `today="2026-12-19"`. The helpers' `WORKING` company has `booksStartDate: "2025-01-01"` (`UI-T/helpers.tsx:14`),
    so each test overrides `GET /api/companies` in `mockFetch` with a copy of `WORKING` whose `booksStartDate` is
    the one the test names.
  - `it("downloads the default tax year")`: with today `2026-12-19` and books start `2026-09-01`, a click requests
    `/quickbooks-files?from=2026-01-01&to=2026-12-31` and saves the server's file name. Stub the save as
    `UI-T/package-dialog.test.tsx:31-36` does: `URL.createObjectURL` and a spy on `HTMLAnchorElement.prototype.click`
    that records `this.download`.
  - `it("a chosen year changes the range")`: pick 2025 (books start `2025-03-01`); the request is
    `from=2025-01-01&to=2025-12-31`.
  - `it("shows the error in plain words")`: a 422 whose message is the R9 `ENTRY_TOO_LONG` text gives "Could not
    download the files: The transaction on …", and `findRetiredWords` over the alert's text is `[]`.
  - In `UI-T/money-overview.test.tsx`'s new fifth-fold test, the fold renders through `ForYourAccountant` with no
    `today`; assert only that the picker and the button are there, not which year is chosen, so the test doesn't
    depend on the run date.
  - `it("speaks plainly")`: render the fold. `findRetiredWords` (`UI/help/retired.ts`) over every visible text node
    except the `Term` badge returns `[]`, and the text contains neither "IIF" nor "journal". This is the explicit
    check, because the page is outside `OWNER_PAGES`.
  - In `UI-T/plain-words.test.tsx`'s `GLOSSARY` describe, the existing "every glossary id is unique" test covers the
    new entry, and no new test is needed there. Don't edit that file unless a test fails.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-ui -- test/quickbooks-files.test.tsx
  test/money-overview.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `QuickBooksFiles` under 50 lines, and put the status and download logic in a small
  hook in the same file. Use the existing `Button`, `ErrorAlert` and `mb-accountant__text` classes; add no new CSS
  unless the fold needs spacing (then in the accountant area's CSS, never `UI/theme/maslow/`).
- [ ] **Step 4: Verify.** Run: `npm test -w @maslow/books-ui && npm run typecheck`. Expected: PASS (about 1101 plus
  the new tests). The plain-words guard and the glossary tests stay green.
- [ ] **Step 5: Commit.** `git add packages/books-ui/src/screens/accountant/QuickBooksFiles.tsx packages/books-ui/src/screens/accountant/ForYourAccountant.tsx packages/books-ui/src/api/client.ts packages/books-ui/src/api/hooks.ts packages/books-ui/src/help/glossary.ts packages/books-ui/test/quickbooks-files.test.tsx packages/books-ui/test/money-overview.test.tsx`

  ```
  feat(ui): offer Files for QuickBooks under For your accountant

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 8: e2e: download the files for QuickBooks from the demo business

**Files:**
- Modify: `E2E/fixtures.ts:15`. Change it to `const BASE_PORT = Number(process.env.BOOKS_E2E_BASE_PORT ?? 5199);`
  (R16); `SHARED_BASE_PORT` (`:167`) follows it.
- Create: `E2E/quickbooks-files.spec.ts`. Copy the small `openDemo` and `demoYears` helpers from
  `E2E/taxes.spec.ts:62-86` (they aren't exported there; don't edit `taxes.spec.ts`).

- [ ] **Step 1: Write the test** `"12. files for QuickBooks: one zip with the Desktop file and the Online files"`:
  1. `test.use({ seedWith: "empty" })`; `openDemo(page)`; `demoYears(page)` gives `lastYear`.
  2. `openPage(page, "Money", "For your accountant")` (`E2E/setup.ts:64`). Open the fold "Files for QuickBooks" by
     its `summary`, as `accountantLink` does (`E2E/setup.ts:82-87`).
  3. Pick `lastYear` in "Tax year"; click "Download files for QuickBooks"; `page.waitForEvent("download")`. The
     suggested name matches `/-${lastYear}-01-01-to-${lastYear}-12-31-quickbooks\.zip$/`.
  4. Unzip with `fflate` (`unzipSync`, as `E2E/taxes.spec.ts:278-280` does):
     - `quickbooks/README.txt` contains "Turn off account numbers";
     - the `.iif` starts with `!ACCNT\tNAME\tACCNTTYPE\tDESC\tACCNUM`, and every `TRNS…ENDTRNS` block sums to zero;
     - every `online/journal-entries-*.csv` starts with the R9 header and has under 1,000 data rows;
     - per journal number, debits equal credits.
  5. The status line says "Downloaded".
- [ ] **Step 2: Run from a copy** (e2e fails from a worktree path with a dot-folder; copy anyway, as the recipe
  says). With the Bash sandbox off:

  ```sh
  rsync -a --delete --exclude .data --exclude .env --exclude '.env.*' /Users/kesh/Documents/maslow-books-wt/qb-export/ $HOME/qb-export-e2e/
  cd $HOME/qb-export-e2e && (test -d node_modules || npm ci) && BOOKS_E2E_BASE_PORT=5220 npm run e2e -- quickbooks-files.spec.ts
  ```

  - Expected: 1 passed, on ports 5220+.
  - Then run the whole suite there: `BOOKS_E2E_BASE_PORT=5220 npm run e2e`. Expected: about 127 + 1. The CPA package
    test (11) now unzips a `quickbooks/` folder, and its leak scan covers it.
  - A timeout counts only if it also fails when re-run alone.
  - Delete `$HOME/qb-export-e2e` afterwards. Never point rsync at a worktree as its destination.
- [ ] **Step 3: Commit** (from the worktree). `git add apps/books-local/e2e/fixtures.ts apps/books-local/e2e/quickbooks-files.spec.ts`

  ```
  test(e2e): download the demo's files for QuickBooks and check they balance

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 9: Docs

**Files:**
- Modify:
  - `README.md`, "Tax-ready books" (`:160-213`):
    - **append** a bullet after the CPA package bullet: "**Files for QuickBooks** (Money › For your accountant, and
      `quickbooks/` in the CPA package): the year's entries as a QuickBooks Desktop IIF file and QuickBooks Online
      journal-entry CSVs (one per month, under 1,000 rows each), with a chart-of-accounts CSV and a README that gives
      the import order. Every entry balances and the totals match the trial balance for the same dates. Account names
      are the accounting names; a colon becomes ` - ` and Desktop names are cut to 31 characters (listed in the
      README). No tax IDs are written. Balances from before the range are not included.";
    - in the CPA package bullet, add `quickbooks/` to the list of files, without rewording the rest.
  - `docs/project-history.md`: **append** a Timeline line, a "What each milestone gave the owner" line, and a "Test
    suite growth" row `| QuickBooks files | core | ui | local | e2e |` at the end of each list or table (`:105-117`).
    Task 10 fills in the counts.
  - `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`: one line under the §5 heading
    (`:166`): "Planned in `docs/superpowers/plans/2026-12-19-quickbooks-export.md`. Its rulings R4–R7 add the
    account-name, type and journal-number rules this section leaves open; the plan wins where they differ."
- Create: `docs/superpowers/specs/2026-12-19-quickbooks-export-outcome.md` as a placeholder with the headings:
  - `## What shipped`;
  - `## Rulings` (R1–R16 copied from this plan, plus any added during the build as R17+);
  - `## Owner steps`;
  - `## How to walk through it on a copy`;
  - `## Backlog`;
  - `## Test counts`.

  The backlog is seeded with:
  - an opt-in "Start with balances on {day}" entry (R6);
  - custom dates in the fold (R11);
  - Name, Class and Location columns (R9);
  - an Account Number column in the Online chart CSV (owner question 2);
  - confirming the Online Detail Type words and Desktop's entry-number and name limits against the accountant's
    import (R5, R7, R4);
  - Online's other regional column sets (the spec's "columns vary by region");
  - a QuickBooks Online API connection instead of files.

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** Run `npx biome check packages apps scripts biome.json package.json` (docs aren't linted, but the
  task must leave it green).
- [ ] **Step 3: Commit.** `git add README.md docs/project-history.md docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md docs/superpowers/specs/2026-12-19-quickbooks-export-outcome.md`

  ```
  docs: record the files for QuickBooks

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 10: Close: full checks, walkthrough on a copy, outcome doc, owner steps

- [ ] **Step 1: Full checks.** Run: `npm test && npm run typecheck && npx biome check packages apps scripts biome.json
  package.json && npm run test:pg -w @maslow/books-core`.
  - Record the counts per suite (core, ui, local) against the baseline taken before Task 1 on this branch's base
    (Task 5 Step 4), not the older figures in the repo CLAUDE.md (core 1381 +1 skipped, ui 1101, local 431,
    2026-11-30). Re-take the baseline from `main` if H2a or the OFX import landed first.
  - Run e2e from a copy as in Task 8 and record its count.
- [ ] **Step 2: Final whole-branch review.** A reviewer subagent goes over
  `git diff docs/local-ai-and-quickbooks...feature/quickbooks-export`, focused on the Review Focus list. Fix its
  findings with tests.
- [ ] **Step 3: Owner step: walkthrough on a copy.** Agents never copy `.data`.
  - The owner copies the books and starts the branch build on port **5191** (or 5192 if the OFX walkthrough holds
    5191), never 5180.
  - Use the guarded recipe in `docs/superpowers/plans/2026-12-19-bank-file-import-ofx.md`, Task 15 Step 3, with
    `qb-` in place of `ofx-` in every path, and `BOOKS_AI_PROVIDERS=fake`.
  - The owner then:
    1. opens Money › For your accountant › Files for QuickBooks;
    2. downloads last year's and this year's files;
    3. opens the README;
    4. downloads the CPA package and checks the `quickbooks/` folder.
  - The owner stops the server by its PID.
- [ ] **Step 4: Owner step: the accountant imports into a TEST QuickBooks company** (spec §7). This needs the owner's
  and the accountant's consent. Agents never log in to QuickBooks.
  1. From the copy (or the demo business), the owner sends the accountant one month's files.
  2. The accountant imports into a test company:
     - **Online:** turn off account numbers; import `chart-of-accounts.csv`, then one `journal-entries-*.csv`;
     - **Desktop:** import the `.iif`.
  3. The accountant reports what broke, row by row:
     - any Type or Detail Type refused (R7);
     - any name refused or cut (R5);
     - entry numbers cut (R4);
     - the date format;
     - whether the trial balance in QuickBooks matches Maslow Books' for that month.
  4. The agent records the result in the outcome doc and fixes table entries with tests.
- [ ] **Step 5: Outcome doc.**
  - Fill in `docs/superpowers/specs/2026-12-19-quickbooks-export-outcome.md`:
    - what shipped;
    - every ruling with why (R1–R16, plus R17+);
    - the owner-step results;
    - the walkthrough recipe;
    - the backlog;
    - the test counts.
  - Fill in the project-history row with Step 1's counts.
  - `git add docs/superpowers/specs/2026-12-19-quickbooks-export-outcome.md docs/project-history.md`

    ```
    docs: outcome of the files for QuickBooks

    Authored-By: Rakesh David <rakesh@maslow.ai>
    ```

  - **Rebase note for the PR body**, written now. This branch lands third.
    - After H2a and the OFX import merge, rebase onto `main` and expect small conflicts only in:
      - `CORE/index.ts` (export lines);
      - `SRV/app.ts` (route mounts);
      - `UI/api/client.ts`, `UI/api/hooks.ts`, `UI/api/types.ts`, `apps/books-local/contract/api-contract.ts`;
      - `UI/help/glossary.ts` (appended entries at the end);
      - `README.md`, `docs/project-history.md`, `CLAUDE.md`'s counts line.
    - Keep both sides' appended entries.
    - On H2a, check that `books-cloud` mounts the new route in its read-only group and that the per-business access
      check covers it (the CPA package's route is the model).
    - Re-take the count baselines from `main` before writing counts anywhere.
  - **Pushing and the PR wait for the owner's OK**, after the walkthrough. Agents never merge.

## Review notes (2026-12-19)

Each finding of the plan review was checked against the code on this branch. Accepted findings are folded into the
rulings and tasks above; the rest are noted here with why.

**Accepted:**
1. The trial balance drops zero rows (`CORE/reports/trial-balance.ts:26-27`), while `ledgerActivity` keeps lines that
   net to zero. R3 now reads a missing row as `0n`, R10 lists zero-net ledgers, and Task 2 pins `19300` (raised
   twice).
2. The insertion-order test compared each company's random ledger ids. Task 2 now compares by sort code.
3. `CORE-T/cpa-package.test.ts:261` (`toHaveLength(9)`) is added to Task 5's changes.
4. The CPA package passes its `today` to `quickBooksFiles`, with a "Jan 15, 2027" assertion (raised twice).
5. `ledgerActivity`, `loadLedgers` and `LedgerRecord` stay out of `CORE/index.ts` (`CORE-T/api.test.ts:9-11`). The
   Global Constraints and Tasks 1, 2 and 5 say so.
6. Import cycle: the shared helpers move to `CORE/tax/package-files.ts` (Task 5).
7. Error messages reach the owner's screen. R9 gives plain wording, and Tasks 2, 4, 6 and 7 run `findRetiredWords`
   (raised twice).
8. The UI default-year test depended on the real clock and on `WORKING`'s books start. `QuickBooksFiles` takes a
   `today` prop, and the tests override the company (raised twice). The prop was chosen over fake timers because
   `YearEndScreen` already works that way.
9. R6 now names both writers of `opening_balance_cents`, and `files.ts` reads it from the `LedgerRecord`s.
10. Mirror ledgers: `treasury` → `BANK`, and unknown sub-types fall back by `type`. Task 1 pins both.
11. Formula injection: account names lose a leading `=`, `+`, `-` or `@` (R5 step 7), and memos and descriptions go
    through `formulaSafe` in every file. Tasks 3–5 scan every field. The Task 4 `- Misc` pin now expects `Misc`.
12. Name collisions are resolved after flattening and case-insensitively, so every `fullName` is unique. Tie-outs go
    through a one-to-one `fullName → ledgerId` map.
13. Memos and descriptions had no ASCII cleaner. `cleanText` is added (R5), with non-ASCII golden cases.
14. Owner question 1 promised a "from your books start" download that the fold doesn't offer. It is reworded.
15. A Task 6 test pins the route's loopback guard (`Host` and `Origin`).
16. `41250` is at `CORE/chart/starter.ts:90`; corrected. The core baseline is re-taken from the branch base instead
    of either older figure.

**Rejected:**
- "`BASE_PORT` is at `E2E/fixtures.ts:14`, not :15": on this branch `const BASE_PORT = 5199;` is line 15, so the
  plan's reference stands.
