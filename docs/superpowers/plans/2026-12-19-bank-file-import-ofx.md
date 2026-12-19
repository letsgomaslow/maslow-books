# Bank File Import (OFX, QFX, QBO) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the owner can bring the bank's QuickBooks or Quicken download (`.qbo`, `.qfx`, `.ofx`) into a bank or
card account through the existing Import screen. It goes through the same review, tie-out and Add steps as a CSV.
Bringing the same file in again, or an overlapping download, adds nothing twice.

**Architecture:**
- **One reader in `books-core`**, `CORE/import/ofx/`, with four pure parts and one database-aware part:
  - `sniff.ts`: is it OFX 1.x, OFX 2.x, an HTML page, or none of these?
  - `decode.ts`: the 1.x header and character set, the BOM and line endings, giving a string.
  - `tokenize.ts`: one tolerant tokenizer for SGML (unclosed leaves) and XML, giving a small element tree.
  - `fields.ts` and `read.ts`: dates, amounts, statement blocks, rows and balances, giving `OfxFile`.
  - `extract.ts` and `accounts.ts`: the `Extract` factory `ofxExtractor(db, companyId, sourceAccountId)`. It picks
    the block for the chosen account, says which account the file belongs to (`createBatch` stores it, inside its
    transaction), and takes the beginning balance from the books.

  This is the same shape as `csvExtractor` (`CORE/import/csv/profiles.ts:121-135`).
- **No new dependency.** The parser is hand-written (ruling R1).
- **No migration.** `"ofx"` is added to TypeScript-only text enums (`CORE/db/schema.ts:499-500`; the SQL is plain
  `text NOT NULL` in `packages/books-core/drizzle/0011_import_batches.sql:16-17`). The account memory reuses
  `import_profiles` with an `ofx:`-prefixed signature, and the batch's existing `profile_id` (rulings R6, R7). This
  also avoids a clash with H2a's `0033_members.sql` on `origin/feature/hosted-h2a-identity`.
- **One batch per upload, for the account the owner chose.** The route, the chooser and `earlierBatchOf`
  (`CORE/import/stage.ts:279-300`) are all built around one account per upload. A file holding several accounts is
  brought in once per account (ruling R5).
- **Dedupe:** a new FITID path in `CORE/import/dedupe.ts`, scoped to the same account's earlier `ofx` batches. The
  existing fingerprint matcher stays as the fallback. Nothing is ever written to `bank_transactions.ext_bank_id`
  (ruling R8).
- **Balances:** the ending balance comes from `LEDGERBAL`, used only when its date fits the statement. The beginning
  balance is the books' balance the day before the period starts (`ledgerBalanceBefore`,
  `CORE/import/gate.ts:85-93`). The tie-out then checks the books plus the file against the bank's own figure
  (ruling R4).
- **Server and UI:** the server sniffs OFX before the text/CSV fallback (`SRV/upload.ts:58-65`) and picks the reader
  inside one helper next to `statementFile` (`SRV/routes/imports.ts:55-66`), which keeps the H2a merge small. The UI
  accepts the three extensions and the words name the bank's QuickBooks file.

**Tech Stack:** TypeScript (Node ≥ 24.2, ESM, `.ts` imports), PGlite + Drizzle (Postgres through the hosted driver
in `test:pg`), Express 5, React 19 + React Router 7 + TanStack Query, Vitest + Testing Library, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`. Read §4 (the importer), §6
(owner questions), §7 (owner steps) and §8 (order). This plan corrects five of §4's claims against the code: FITID
dedupe, "LEDGERBAL for free", "suggest the account" (it becomes "check the account"), the card sign and the separate
chooser entry. The corrections are rulings R4, R5, R8, R10 and R17 below; the plan wins where they differ.

**Where work happens:** a new worktree of the `letsgomaslow/maslow-books` clone, on branch `feature/ofx-import`, for
example `$HOME/Documents/maslow-books-wt/ofx-import`. Keep worktrees outside the clone. The clone's main checkout
stays on `main`.

**Before Step 0: confirm the merge order with the owner (Q4).** The spec's recorded default for Q4 was "keeping off
H2a's files" (`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md:14`), and this plan can't
(Owner questions, Q4). Ask the owner one line: "OFX first, H2a rebases onto it" or "H2a first, OFX rebases onto it".
Record the answer under "Owner decisions" before Step 0; it decides which branch absorbs the `createBatch` conflict.
Don't start Task 1 on an unrecorded answer.

**Step 0 (before Task 1): put the spec and this plan where the build can read them.** Neither is on `main`: the spec
commit `ae53bbb` is only on `docs/local-ai-and-quickbooks`, and this plan is not committed yet. So:
1. On `docs/local-ai-and-quickbooks`, commit the spec and this plan (explicit paths:
   `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`
   `docs/superpowers/plans/2026-12-19-bank-file-import-ofx.md`).
2. Cut `feature/ofx-import` **from `docs/local-ai-and-quickbooks`**, not from `main`. Then implementers and reviewers
   can open the plan and spec, Task 14's edit of the spec has a file to edit, and the outcome doc can copy the
   rulings from this plan.
3. The docs commits ride with the feature PR. If the docs PR merges into `main` first (with the owner's OK), rebase
   `feature/ofx-import` onto `main` before opening its PR. Either way the docs land before or with the feature, never
   after.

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

**Commands:** run them from the repo root, in the foreground.

| What | Command |
|---|---|
| Core, one file | `npm test -w @maslow/books-core -- test/<file>.test.ts` |
| Core on the hosted driver | `npm run test:pg -w @maslow/books-core` |
| Server, one file | `npm test -w @maslow/books-local -- server/test/<file>.test.ts` |
| Screens, one file | `npm test -w @maslow/books-ui -- test/<file>.test.tsx` |
| Typecheck | `npm run typecheck` |
| Lint | `npx biome check packages apps scripts biome.json package.json` |
| Everything | `npm test && npm run typecheck && npx biome check packages apps scripts biome.json package.json` |
| e2e | from a copy only (Task 13 gives the recipe) |

**Size:** 15 tasks (Task 7 is split into 7a and 7b, so 16 commits of task work), against the spec's estimate of
5–6. The code survey found that FITID dedupe, the account memory,
the beginning balance and the sniff all need real work that §4 assumed was already there.

## Scope

**In:**
- reading OFX 1.x (SGML) and 2.x (XML), whatever the extension;
- bank statements (`STMTRS`) and card statements (`CCSTMTRS`);
- files holding several accounts;
- FITID dedupe and safe re-imports;
- the ending balance and statement period;
- checking and remembering which account a file belongs to;
- server and UI wiring, words, glossary and guards;
- one e2e test;
- docs, and the owner's check on a copy.

**Not in this plan (non-goals):**
- **No export** of any kind: QuickBooks IIF, journal-entry CSV and a Maslow-made `.qbo` are spec §5, the third
  build.
- **No local AI** (spec §3, the second build). The "Read with AI" offer stays PDF-only (`CORE/import/review.ts:470`).
- **No hosted wiring.** `books-cloud` already mounts books-local's import routes. On the H2a branch they sit in the
  `"files"` group behind `noFiles` (503), so OFX reaches hosted for free once H5 gives it a file store. The only hosted
  change here is words in two planning docs (Task 14):
  - H1 plan `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md:31`: in the H5 row, "OFX/QFX importer"
    becomes "OFX importer: already built in `books-core`; H5 only checks it on the hosted upload path";
  - hosted design `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md:26` and `:208`.
- **Ignored:**
  - investment statements (`INVSTMTRS`; refused with a message);
  - loan statements;
  - pending rows (`BANKTRANLISTP`);
  - `AVAILBAL`;
  - Intuit extension tags other than `INTU.BID`.
- **Foreign currency is refused or held, never converted:** a block whose `CURDEF` is present and isn't `USD` is
  refused (R15), and a row carrying a `CURRENCY` aggregate is held for the owner (R13). `ORIGCURRENCY` rows read
  normally (their amount is already in the statement's currency).
- **Not built:**
  - a pre-upload "peek" that suggests the account before the owner picks it;
  - a "forget this file's account" button.

  Both are backlog items (ruling R5).
- **Unchanged:** `ext_bank_id`, `post.ts:87`, the reconciliation feed (`CORE/reconcile/statements.ts:65-95`; posted
  non-Mercury batches already feed it), receipts.

## Owner decisions (already made)

- **2026-12-19, spec §6 Q1: "Both, import first."** This plan is the first of three builds: (1) OFX import, (2) local
  models, (3) the QuickBooks export.
- **Spec §4.4:** build once in `books-core`, so hosted H5 points at it.
- **Q4, merge order (2026-12-19): "H2a first".** `feature/hosted-h2a-identity` merges into `main` first;
  `feature/ofx-import` rebases onto `main` after that and takes the `createBatch` conflict (Task 15 Step 6).
- **Standing:**
  - Plain words for owners, with the accounting term underneath (CLAUDE.md, "Words and design rules").
  - The owner walks through every change on a copy before "merge".
  - Merging into `main` needs the owner's OK.

## Owner questions (defaults in force; the build goes ahead on them)

1. **Where the beginning balance comes from.** The default (R4) is the books' balance the day before the statement
   starts.
   - On a first import into an account with no starting balance, the review shows "Off by …" and the owner types the
     beginning balance, as for any file without balances today.
   - Typing it changes only that statement. Posting never creates a starting balance (`CORE/import/edits.ts:91-117`,
     `CORE/import/post.ts:75-95`), so the owner must also apply the starting-balance fix the review then offers
     (`startingBalanceFix`, `CORE/import/review.ts:385-398`), or set the account's starting balance. Otherwise every
     later file for that account comes out "Off by" that amount.
   - The alternative is to always ask the owner. That is simpler, but it means one extra step on every file.
2. **Where the account memory lives.** The default (R6) needs no migration: a reserved row in the saved-layouts table
   (`import_profiles`).
   - The alternative is a dedicated table. That is cleaner, but it is an additive migration numbered after whatever is
     on `main` at build time. It must be renumbered if H2a's `0033_members.sql` lands first, and checked on a copy.
3. **A file whose account was already confirmed for a different account.** The default (R5) is to refuse it with the
   account's name, so it can't land in the wrong place. Undoing the earlier import frees it. The alternative is a
   warning the owner can acknowledge.
4. **This plan cannot keep off H2a's files** (spec Q4's default was "keeping off H2a's files"). It edits files that
   `feature/hosted-h2a-identity` also changes:
   - `CORE/import/stage.ts` (including `createBatch`, which on H2a runs inside H2a's new transaction);
   - `CORE/db/schema.ts`, `CORE/index.ts`, `CORE/import/csv/profiles.ts`;
   - `SRV/routes/imports.ts`;
   - `SRV-T/imports.test.ts`, `CORE-T/import-batch.test.ts`, `CORE-T/dedupe.test.ts`.

   This reverses the spec's recorded Q4 default, so it is **not** taken as a default: the owner confirms the order
   before Step 0 ("OFX first, H2a rebases" or "H2a first, OFX rebases"), and the answer is recorded under "Owner
   decisions". Whichever merges second rebases (Task 15 Step 6 has the rebase note).

---

## Global Constraints

- **Money:** `bigint` cents end to end; never floats. OFX amounts are parsed from strings (Task 4).
- **Hard rules:**
  - never touch `.data/` or `.env*`;
  - never use port 5180 (walkthrough copies 5191+, e2e 5199+);
  - no real Mercury API and no real AI providers;
  - don't edit `UI/theme/maslow/`;
  - stop processes by PID only;
  - never point rsync at a worktree as its destination.
- **Fixtures are made up, every one of them.**
  - No real bank file, account number, routing number or name is committed.
  - Account ids look like `000012345678`.
  - Routing numbers use `999999999`.
- **Fixtures are built in code** (ruling R12):
  - whole statements come from `CORE/synth/ofx.ts`;
  - quirk cases are string builders in `CORE-T/ofx-fixtures.ts`.
  - No `.qbo` files are checked in.
- **Dates:** a posting date is the first 8 digits of `DTPOSTED`, read literally; never convert time zones (R9). Core
  and local tests have no TZ pin, so a date test must not depend on the machine's zone.
- **Untrusted input stays cheap:**
  - the file is limited by the 20 MB upload cap (`SRV/upload.ts:24`);
  - the tokenizer caps nesting depth (32) and element count (200,000);
  - a leaf's text is capped at 4,096 characters. This is the tokenizer's own constant, following the same idea as
    `MAX_CELL_LENGTH` (64, `CORE/import/csv/amounts.ts:9-10`) but not that constant: don't reuse it.
- **Types:**
  - no `any`;
  - every new switch over `ImportFormat` or `Extractor` ends in an exhaustive `never` check;
  - functions under about 50 lines where practical.
- **Words:**
  - New owner-facing text uses plain words: never "ledger", "posted", "credit"/"debit" (other than "credit card"),
    "reconcile" or "OFX" on their own.
  - Plain words come first; "OFX" may appear only in the glossary's accountant word or in brackets after the plain
    words.
  - The retired-word guards (UI `UI-T/plain-words.test.tsx`; core `CORE-T/plain-words-core.test.ts`) must pass.
  - Those guards do not catch a bare "OFX": `findRetiredWords` flags only glossary `retired` words plus
    `RETIRED_WITHOUT_ENTRY` (`UI/help/retired.ts:9-26`). Task 11 adds an explicit check for it.
- **Commits:**
  - Conventional Commits;
  - explicit `git add <paths>`, never `-A`;
  - run lint before each commit;
  - every message ends with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- **One implementer and one reviewer per task;** a final whole-branch review; then the outcome doc (Task 15).

## Review Focus

1. **Time-zone drift.**
   - `20240105000000[-5:EST]` and `20240105233000[-8:PST]` must both stay 2024-01-05.
   - `DTEND` at midnight is exclusive.

   Pinned in Task 4.
2. **Unclosed empty leaves in SGML.** `<MEMO>` followed directly by `<FITID>` must not swallow the rest of the
   transaction or the file. Pinned in Task 3.
3. **FITID that lies.**
   - A bank that repeats one FITID in one statement block, or renumbers per download (Citi-style), must not lose or double rows.
   - A FITID hit needs the same date and the same amount (R8). Renumbered ids on recurring same-amount charges on
     consecutive days must never skip the new charge.
   - A FITID match with a different amount is not a duplicate, and shifted ids never raise the "different amount"
     warning on every row.

   Pinned in Tasks 5 and 8.
4. **The beginning balance must not make the gate pass by construction.** It is never `ending − Σ rows`. A file
   missing a row must come out "Off by". Pinned in Task 7b.
5. **LEDGERBAL dated after the statement.** January downloaded in March must not set January's ending balance. Pinned
   in Task 5.
6. **The wrong account.**
   - A two-account file must never mix accounts.
   - A card block uploaded as bank, or the reverse, is refused.
   - A file confirmed for another account is refused.

   Pinned in Task 7a.
7. **OFX taken for CSV.** Every place that tests `format === "csv"` (`stage.ts:269-270`, `:339`; `ReviewScreen.tsx:305`
   "Change columns") must see `"ofx"`. A `.qbo` that is really a CSV or an HTML page gets a plain 415. Pinned in Tasks
   1 and 9.
8. **Card signs.**
   - OFX card rows are already in account terms (`CORE/import/types.ts:15`), so they are not flipped.
   - A negative card `LEDGERBAL` becomes the positive amount owed.
   - A file that looks reversed raises a warning that says to discard it and use the CSV; it is never flipped
     silently.

   Pinned in Task 5.

## Rulings made in this plan (copy them into the outcome doc's Rulings section)

- **R1: Hand-written parser, no package.**
  - `ofx-js` (the only maintained candidate) fails on unclosed empty leaves and strips the dots from `INTU.BID`.
  - Its header parsing is case-sensitive and breaks on a one-line header.
  - It handles no charsets, numeric entities, dates, amounts or `STATUS`.
  - We would still write about 70% of the work and also patch around its bugs.
- **R2: Content decides, not the extension.**
  - OFX bytes named `.csv` are read as OFX.
  - A `.qbo`, `.qfx` or `.ofx` whose bytes sniff as `text/csv` gets a 415 that names the problem. This name check
    applies **only when the sniffed type is `text/csv`**, the same scope as today's `.pdf` check
    (`SRV/routes/imports.ts:62`). HTML gets its own 415 (below), and `application/pdf` goes through as a PDF.
  - HTML (a bank's login or error page saved under the bank file's name) gets its own 415: "This is a web page, not
    your bank's file. Download it again from your bank."
  - **The batch's format follows the sniffed type first** (`formatOf`, Task 1): `application/pdf` gives `pdf`,
    `application/x-ofx` gives `ofx`. The name is used only when the type is generic (`text/csv` or none), so OFX bytes
    named `statement.pdf` are `ofx` (no AI offer), and a real PDF named `.qbo` stays `pdf`.
- **R3: The statement period.**
  - `periodStart` is the date part of `DTSTART`, or the first row's date if that is earlier.
  - `periodEnd` is the date part of `DTEND`, less one day when `DTEND` has no time or is exactly midnight (it is
    exclusive). If the last row is later, the last row's date wins.
  - With no `BANKTRANLIST` dates, use the rows' minimum and maximum dates, as the CSV reader does
    (`CORE/import/csv/parse.ts:98-110`).
  - With no rows, the period is `DTSTART`..`DTEND` as above. With no rows and no dates, the period is null and both
    balances are null (R4).
  - `startsMidDay` is true when `DTSTART` has a time that isn't midnight (for example `20261219103000`). R4 then
    leaves the balances to the owner, because rows earlier that day may already be in the books.
  - **Except a date-only convention:** when every date in the block (`DTSTART`, `DTEND`, each `DTPOSTED`, `DTASOF`)
    carries the same time of day, and there is at least one date besides `DTSTART`, the time is a convention, not a
    mid-day start, and `startsMidDay` is false. Some
    banks (Chase, by community reports) write every date as `YYYYMMDD120000[0:GMT]` so the date reads the same in
    every zone. Don't hard-code `120000`: a genuine local noon start among rows at other times must still count as
    mid-day.
  - **A date-only `DTEND` is read as exclusive** (the day before), as OFX says. A bank that means it as the inclusive
    last day, with no row on that day, gets a `periodEnd` one day early; see R18.
- **R4: Balances.**
  - **Ending:** `endingCents` is `LEDGERBAL/BALAMT` only when `DTASOF` fits the statement:
    - **Lower bound:** its date (the first 8 digits) is no earlier than the last row's date (with no rows, no earlier
      than `periodStart`).
    - **Upper bound, compared as date and time, not date alone:** compare the literal `YYYYMMDDHHMMSS` digits (missing
      time parts are zero; zones are ignored, as in R9). Accept `DTASOF ≤ DTEND`, where a `DTASOF` at exactly
      midnight (or date-only) on `DTEND`'s day counts as the end of the previous day. With an exclusive (midnight or
      date-only) `DTEND`, a `DTASOF` later on `DTEND`'s day is **after** the window: with `DTEND=20260201` and
      `DTASOF=20260201083000`, the balance can include Feb 1 postings the file leaves out. With no `DTEND`, the
      upper bound is `periodEnd`'s date.

    Then the bank had no posting between the two, or it would be in the file. Otherwise the ending is null, with one
    of two warnings:
    - `DTASOF` after the window: "Your bank's file gives its balance on {day}, after this statement ends. Type the
      ending balance from your statement."
    - `DTASOF` before the last row (a bank that snapshots the balance at the prior day's close): "Your bank's file
      gives its balance on {day}, before its last transaction. Type the ending balance from your statement."
  - **A mid-day start:** when `startsMidDay` (R3), both balances are null with the warning "Your bank's file starts
    part-way through {day}, so its balances can't be checked against your books. Type the beginning and ending
    balances from your statement." Rows from earlier that day may already be in the books but are not in the file, so
    a books-based beginning would show a false "Off by".
  - **No period:** with no rows and no dates, both balances are null.
  - **Beginning:** when the ending is set, the beginning is the books' balance in statement terms the day before
    `periodStart` (`ledgerBalanceBefore`, `CORE/import/gate.ts:85-93`). The tie-out then checks the books plus the
    file against the bank's own ending. A missing row, or a gap in the books, shows "Off by".
  - **Never** derive the beginning as `ending ∓ Σ rows`.
  - **Source label:** `balanceSource` is `"file"`, because the gate-relevant figure is the bank's. A warning always
    says so: "The bank's file gives only the ending balance. The beginning balance is your books' balance on {day}."
  - **No usable ending:** with no usable ending, both balances are null (`NEEDS_BALANCES`, `CORE/import/review.ts:282`)
    and the owner types them in the existing tie-out panel.
  - **When it is computed:** at upload. If an earlier statement is added afterwards, the review's continuity line shows
    the gap and the owner can retype the balance.
  - **The first import into an account with no starting balance:** after the owner types the beginning, the review
    offers the starting-balance fix (`startingBalanceFix`, `CORE/import/review.ts:385-398`). It must be applied (or the
    account's starting balance set), because typing a beginning changes only that statement
    (`CORE/import/edits.ts:91-117`) and posting never creates an opening (`CORE/import/post.ts:75-95`). Otherwise the
    next file's books-based beginning lacks it and comes out "Off by".
- **R5: Which block, and the first-time confirmation.** The owner still picks the account before upload. The key of a
  block is `sha256(kind | ACCTID)` (R7). A key is "confirmed" for an account when a *posted* batch of that account
  carries its profile. The reader filters, then picks:
  - **Error blocks first (R14):** a `STMTTRNRS`/`CCSTMTTRNRS` whose `STATUS` is an error usually has no
    `STMTRS`/`CCSTMTRS`, so no `ACCTID`. Its kind comes from the message set it sits in (`BANKMSGSRSV1` gives bank,
    `CREDITCARDMSGSRSV1` gives card). Error blocks with no `ACCTID` are dropped before every step below, and the
    steps count only usable blocks. Only when no usable block of the chosen kind is left, and an error block of that
    kind exists, is the file refused with the bank's message (R14). An error block never appears in a "holds {n}
    accounts" list and is never "the only block left".
  0. **The same account twice:** if two blocks of the chosen kind share a key (a bank that splits a long range into
     two `STMTTRNRS`), refuse (`unrecognized`): "This file holds the account ending {last4} twice. Download one date
     range at a time." The last 4 is never listed twice as if it were two accounts.
  1. **Filter:** drop blocks of the other kind, and drop blocks whose key is confirmed for a *different* account in
     this company.
  2. **If no blocks were left before filtering of the chosen kind** (only the other kind exists): refuse like
     `ACCOUNT_KIND_MISMATCH` (words below).
  3. **If every same-kind block was dropped as confirmed elsewhere:** refuse (`unrecognized`): "This file is for
     {account name} ••{last4}. Discard this try, then choose that account, or undo its earlier import first."
  4. **Pick from what remains**, in order:
     - a block whose key is confirmed for this account;
     - exactly one block whose `ACCTID` ends in the account's `last4`;
     - the only block left.
  5. **Otherwise** (several remain, none matching): refuse, listing them: "This file holds {n} accounts: ••1234
     (checking), ••5678 (savings). Discard this try, add the last 4 digits to each account, then bring the file in
     once for each."

  **A refusal stays in the queue.** A refused file is staged as a parse failure, and `earlierBatchOf`
  (`CORE/import/stage.ts:279-300`) counts staged batches, so the same bytes uploaded again into the same account
  return that refused batch (`sameFile: "waiting"`) without reading the file again (`stage.ts:320-323`). That is why
  each refusal says "Discard this try" first. `earlierBatchOf` is not changed: a CSV waiting for its columns
  (`needsMapping`) or a PDF waiting for "Read with AI" is fixed in place, and must keep returning its batch.

  So a two-account file whose first block was added to account A can still be brought in under account B, which gets
  the second block.

  Whenever the picked key is not yet confirmed for this account, the batch gets a `mustAcknowledge` line:
  "This file is for the account ending {last4}. Check it is {account name} before adding." Acknowledging it is the
  owner's first-time confirmation, and adding (posting) makes it stick. Undoing every batch that carries the profile
  un-confirms it on its own. The review shows these lines under "Check this file", not "Skipped lines" (Task 10).

  A file whose only blocks are the other kind is refused like `ACCOUNT_KIND_MISMATCH`: "This is a credit card file.
  Choose Credit card statement and the card." (or the reverse).

  **Why one batch per upload:** staging several batches from one upload would mean a new route result, new chooser
  steps and a different `earlierBatchOf` (`stage.ts:279-300`). `earlierBatchOf` is per account, so the same file
  brought in for a second account is allowed and reads that account's block. The spec's "suggest the account" becomes
  "check the account"; a pre-upload peek is backlog.
- **R6: The account memory reuses `import_profiles`.**
  - `header_signature = "ofx:" + acctKey`. A CSV signature is bare hex, so `findProfile`'s exact match
    (`CORE/import/csv/profiles.ts:59`) can't return it, and Task 7a pins that.
  - `mapping = { kind: "ofx", last4, acctType }`.
  - `source_account_id` is the chosen account.
  - The full account number is never stored, only the hash and the last 4.
  - Written at stage time, **inside `createBatch`'s transaction** (after its `loadWritableCompany`), never by the
    extractor. The extractor only returns the block's `{key, last4, acctType}` as `ofxAccount` on its rows result. So
    a file that fails to stage (a bad date, a read-only company, or H2a's in-transaction "same file again" re-check)
    leaves no orphan profile or audit row.
  - Confirmed by a posted batch with that `profile_id`.
- **R7: The key is the statement kind and the account id, not the institution.** `ACCTID` is trimmed and upper-cased.
  The same card downloaded as `.qbo` (with `INTU.BID`) and as `.ofx` (with only `FI/ORG`, or a different one) must
  give the same key, or the second download escapes both the confirmation and the "confirmed for a different account"
  refusal. `institution` (`BANKID` for bank blocks; else `INTU.BID`, then `FI/FID`, then `FI/ORG`, then `""`) is kept
  on the block for display only. Cost: two accounts of the same kind at two banks with the same `ACCTID` in one
  company would share a key; the R5 refusal then names the other account and the owner can undo.
- **R8: FITID.**
  - `bankRef = "ofx:" + FITID`. The prefix keeps it away from any Mercury-id reader, such as `linkedByMercury`
    (`CORE/import/transfers.ts:325-327`).
  - Dedupe compares `bank_ref` only with earlier `format = 'ofx'` batches of the same `source_account_id`: "earlier"
    means `created_at` before this batch's own `created_at`, so a posted batch's review never warns about a later
    batch that reuses its ids. Several earlier batches can hold the same `bank_ref` (per-file numbering), so the
    same-date and same-amount rule below is applied to each hit before the hits are keyed by this batch's row id.
  - A match counts as `duplicate` only when the amount is equal **and the date is the same**. A 3-day window is not
    enough: banks that number FITIDs per file (Citi-style; Task 5 keeps those ids, Task 6 renders them as
    `perFileSequence`) reuse "FITID 2" for a different transaction in the next download. With recurring $5 charges on
    Jan 28, 29 and 30, file 2's FITID 2 (Jan 30) would match file 1's FITID 2 (Jan 29) inside 3 days; FITID hits win
    the greedy `assign` at score 3 ahead of fingerprint pairs (`CORE/import/dedupe.ts:247-260`), duplicates still
    count in the tie-out (`CORE/import/review.ts:140-149`), so the file would tie out and the Jan 30 charge would
    never reach the books. With the same-date rule, a same-id row on another date falls through to the fingerprint
    matcher (±3 days, by fingerprint and occurrence), which is the existing safe path. Cost: a bank that changes a
    transaction's date between downloads is matched by fingerprint, not by id.
  - If the amount differs on the same date, it isn't a duplicate: the row falls back to fingerprint matching, with a
    warning. A same-id row on a different date never raises it, so shifted ids don't warn on every row. The
    warning is **computed live in `getBatchReview`** (`CORE/import/review.ts:445`, beside `newlyHeldWarnings`), never
    stored: dedupe only writes row fields (`CORE/import/dedupe.ts:282-291`) and `import_batches.warnings` is written
    once, by `createBatch` (`CORE/import/stage.ts:184-215`), while analyses re-run on every change. Words: "Your
    bank's file has a transaction on {day} with the same id as one brought in earlier, but a different amount. Check
    which is right."
  - A missing or blank (trimmed) `FITID` gives `bankRef` null for that row only, and the row is left out of the repeat
    check below.
  - If FITIDs repeat **inside one statement block** (one `STMTRS`/`CCSTMTRS`), every row's `bankRef` in that block is
    null and a warning says "Your bank reuses its transaction ids, so matching uses date, amount and description."
    FITIDs are unique per account (OFX 1.0 §3.2.1), so the same FITID in two different blocks of one file is not a
    repeat.
  - `post.ts:87` is unchanged, so `ext_bank_id` stays Mercury-only.
- **R9: Dates.** The first 8 digits, literally, checked as a real calendar date. The time, zone and milliseconds are
  ignored. `00000000`, or anything shorter than 8 digits, makes the row unreadable (the whole file is `unreadable`,
  naming the row).
  - **Chosen knowingly:** a bank that writes real GMT times, such as `20260201033000[0:GMT]` for a charge on the
    evening of Jan 31 in the US, gets that row on Feb 1. The same transaction from the account's CSV (Jan 31) then
    has a different fingerprint (the fingerprint includes the date, `CORE/import/dedupe.ts:107`), so CSV↔OFX overlap
    can come out as `probableDuplicate` (same amount, 1 day apart) rather than `duplicate`, and the row can cross a
    statement boundary. Converting zones would break the far more common date-only and noon-GMT files. Pinned in
    Tasks 4 and 8.
  - **`DTPOSTED`, never `DTUSER`, also chosen knowingly.** `DTUSER` (the day the customer made the transaction) is
    ignored. A card's CSV often carries that day (a "Transaction Date" column), so the same charge from the card's
    CSV and from its OFX file can be a day or two apart, and CSV↔OFX overlap then comes out as `probableDuplicate`,
    not `duplicate`: the same cost as the GMT case above. `DTPOSTED` is required by OFX and is what the bank's
    balance follows. Pinned in Task 8.
- **R10: Card signs.**
  - Rows are not flipped: OFX signs from the customer's side, which is `NormalizedRow`'s convention.
  - A negative card `BALAMT` is negated into the amount owed. A positive one is kept, and the tie-out judges it. In
    OFX a positive card balance means the card is in credit, but some issuers write the amount owed as positive
    while their rows follow OFX; nothing in the file tells the two apart. So a positive card `LEDGERBAL` also raises
    a warning: "Your card's file gives its balance as a positive number. Check the ending balance against your
    statement." Pinned in Task 5 for both cases (an issuer writing the amount owed as positive: ties out, with the
    warning; a card in credit: "Off by", with the warning).
  - **"Most"** in both sign checks below means: at least 3 rows counted, and strictly more than half of them. With
    fewer than 3, no sign warning is raised.
  - **Unsigned files:** some files write every `TRNAMT` unsigned and use `TRNTYPE` for direction. If most rows
    whose `TRNTYPE` is in the money-out set are positive, `read.ts` warns (never flips): "The signs in your bank's
    file look wrong: money out shows as money in. Discard this file and bring in your bank's CSV instead." The
    money-out set depends on the block's kind:
    - **bank:** `DEBIT`, `PAYMENT`, `CHECK`, `ATM`, `FEE`, `SRVCHG`;
    - **card:** `DEBIT`, `FEE`, `SRVCHG` only. On a card, `PAYMENT` (and `CREDIT`) is the owner paying the card,
      which is money in (`CORE/import/types.ts:15`; the CSV card heuristic agrees, `CORE/import/csv/detect.ts:226-237`),
      so a correct card file of mostly payments must never be told to discard itself.
  - If most rows are positive and the rows that look like payments (`TRNTYPE` `PAYMENT`, or a name containing
    "PAYMENT" or "THANK YOU") are negative, a warning says "The signs in this card file look reversed: charges show as
    money in. Discard this file and bring in your card's CSV instead." The tie-out will normally fail too, and
    "Change columns" is CSV-only, so discarding is the owner's way out. An owner-confirmed "flip the signs" action is a
    backlog item (Task 14).
- **R11: Descriptions.**
  - Start with `EXTDNAME`; otherwise `NAME`, or `PAYEE/NAME`.
  - Then add ` · {MEMO}` unless MEMO is empty, equals the name, or is contained in it (case-insensitive, spaces
    collapsed).
  - `CHECKNUM` (and `REFNUM` when there is no CHECKNUM) is put first as `Check {n} · `, or as `Check {n}` alone when
    there is no name.
  - `normalizeDescription` (`CORE/import/dedupe.ts:17-26`) strips runs of 4 or more digits, so most check numbers
    don't upset fingerprints. A 1–3 digit check number stays in the fingerprint, which is correct: it is the same
    check in both files.
  - With no name, memo or number, use the `TRNTYPE` in words: `CHECK` gives "Check", `INT` "Interest", `FEE` and
    `SRVCHG` "Bank fee", `DEP` and `DIRECTDEP` "Deposit", `ATM` "Cash machine", `XFER` "Transfer"; otherwise "Bank
    transaction".
- **R12: Fixtures are made in code.** That matches every other reader here: `CORE/synth/` and inline builders in the
  tests. The repo has no checked-in statement files (`CORE-T/fixtures/` holds only `ai/` and `mercury-export-mini/`).
- **R13: Rows that never become rows.**
  - **Pending** (`STMTTRNP`): skipped without a note.
  - **Zero or `null` amounts:** skipped, and named in `warnings`.
  - **`CORRECTFITID`/`CORRECTACTION` rows:** skipped and listed in `mustAcknowledge` ("The bank's file corrects an
    earlier transaction ({action}, {date}, {amount}). Check it by hand."). Posting waits until they are acknowledged.
  - **Rows in another currency:** a `STMTTRN` carrying a `CURRENCY` aggregate has its `TRNAMT` in that currency (it
    must be multiplied by `CURRATE`). It is skipped and listed in `mustAcknowledge` ("Your bank's file has a
    transaction on {day} in another currency ({code}). Add it by hand in dollars."). It is never converted. A row
    carrying `ORIGCURRENCY` reads normally: its amount is already in the statement's currency.
- **R14: `STATUS`.**
  - If the sign-on `STATUS` has `SEVERITY` `ERROR` (or has no `SEVERITY` and a `CODE` other than 0), the file is
    `unreadable`: "Your bank's file says: {MESSAGE}". With no message: "Your bank's file reports an error (code
    {CODE}). Download it again." A non-zero `CODE` with `SEVERITY` `INFO` or `WARN` (for example 1, "client is
    up-to-date", or 15000, "must change password") still reads. This is the same `SEVERITY` rule as for blocks.
  - If the chosen kind has no usable block and its `STMTTRNRS` has `SEVERITY` `ERROR`, the result is the same (R5).
  - Other blocks' errors are ignored. A non-numeric `CODE` must not crash.
- **R15: `CREDITLINE` inside `BANKACCTFROM`** is a bank block (the aggregate decides, as ofxparse does). Investment
  only: `unrecognized`, "This file is from an investment account. Only bank and credit card files can be brought in."
  **A statement in another currency:** a block whose `CURDEF` is present and isn't `USD` (trimmed, case-insensitive)
  is refused the same way as a wrong-kind block when it is the chosen block: `unrecognized`, "This statement is in
  {code}, not US dollars. Only dollar statements can be brought in." A missing `CURDEF` means USD.
- **R16 (plan review, ruled out): `CORRECTACTION=REPLACE` rows stay skipped and acknowledged, not read as normal
  rows.** The owner is not stuck: the acknowledge line says to check it by hand, and the review can add a row
  (`addRow`, `CORE/import/edits.ts:170`). Reading REPLACE as a row would double-count when the replaced transaction
  was added from an earlier file. Cost if wrong: one hand-added row per correction, on a rare file.
- **R17 (corrects spec §4.2): no separate chooser entry.** The spec asks the import chooser to list "Bank's
  QuickBooks or Quicken file (.qbo, .qfx, .ofx)" on its own
  (`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md:147`). The owner must still choose the
  account kind (bank or card) before upload, and the reader refuses the other kind (R5), so the file type is named in
  both existing choices instead (Task 10). Cost if wrong: an owner who looks for a "QuickBooks file" button finds it
  as words inside the two choices.
- **R18 (plan review, partly ruled out): a date-only `DTEND` meant as inclusive.** The review asked to handle banks
  that write `DTEND=20260131` for January. The instant rule in R4 already keeps the balance right: `DTASOF=20260131`
  counts as the end of Jan 30, no posting lies between, and the tie-out is correct. The only residue is `periodEnd`
  landing on Jan 30 when no row falls on Jan 31. Telling the two meanings apart is not possible from the file, so the
  plan keeps OFX's exclusive reading and pins the residue with a test (Task 5). Cost if wrong: that statement's entry
  in reconciliation ends one day early.
- **R19 (plan review, partly ruled out): UTF-16 bank files are not decoded.** A UTF-16 file sniffs as `text/csv` on
  the server (`SRV/upload.ts:48-64`), and `sniffStatementText` (latin-1 view) gives `null` for it. That is not
  silent for a bank-file name: Task 9's rule 3 sends a `text/csv` `.qbo`/`.qfx`/`.ofx` to the bank-file-name 415.
  Only UTF-16 OFX bytes named `.csv` reach the CSV mapping step, where they fail to map. Task 2 pins `null` for a
  UTF-16 BOM, and Task 9 pins the 415. Decoding UTF-16 OFX is backlog. Cost if wrong: an owner with a UTF-16 bank
  file is told to download it again or use the CSV.
- **R20 (plan review, partly ruled out): no time-zone math to judge midnight.** The review offered computing the
  time of day in the stated zone to judge midnight and mid-day. A `[0:GMT]` stamp such as `20260101050000[0:GMT]`
  (local midnight in New York, written in GMT) carries no local zone, so that math can't find local midnight either.
  The behaviour is pinned instead (Tasks 4 and 5): such bounds, and bounds stamped with the download time, give
  `startsMidDay: true` (both balances typed by the owner), and a GMT-written exclusive `DTEND` gives a `periodEnd`
  one day late. Which real banks hit this is backlog (Task 14). Cost if wrong: owners of those banks type both
  balances on every file, and reconciliation shows that statement's period one day longer.

---

### Task 1: `"ofx"` as a format and extractor, everywhere one is checked

**Files:**
- Modify:
  - `CORE/import/types.ts:7-8` (add `"ofx"` to `ImportFormat` and `Extractor`) and `:65` (the `rows` result's
    `extractor` union gains `"ofx"`; add an optional `ofxAccount?: { key: string; last4: string | null; acctType:
    string | null }`, the block's account for R6).
  - `CORE/db/schema.ts:499-500` (enum arrays).
  - `CORE/import/stage.ts`:
    - `formatOf` (`:269-270`), in this order (R2): `mediaType === "application/pdf"` gives `"pdf"`;
      `mediaType === "application/x-ofx"` gives `"ofx"`; only for a generic type (`text/csv` or anything else) the
      name decides: `.pdf` gives `"pdf"`, `.qbo`/`.qfx`/`.ofx` gives `"ofx"`, else `"csv"`.
    - `formatOf`'s return type becomes `"csv" | "pdf" | "ofx"` (today `"csv" | "pdf"`, `:269`), **not**
      `ImportFormat`: `mercuryApi` never comes through an upload;
    - the failure fallback (`:337-342`): becomes a `switch` on that format with exactly three cases (`pdf` →
      `pdfLocal`, `csv` → `csv`, `ofx` → `ofx`) and a `never` check;
    - carry `result.ofxAccount` into the staged input (`StageRowsInput`, add `ofxAccount?`). Writing it is Task
      7a's (inside `createBatch`, R6); Task 1 only carries the field.
  - `UI/api/importTypes.ts:7-8` (the UI copies). The type contract `apps/books-local/contract/api-contract.ts` fails
    typecheck on drift.
  - `CORE-T/import-helpers.ts:66-71`, `:97-106`: widen `stage`'s `format` union, and add a `balances?:
    StatementBalances` option that, when given, replaces `tiedOut`'s balances (so a test can stage a batch with null
    balances; `beginningCents ?? 0n` always ties out today).
- Test:
  - `CORE-T/import-batch.test.ts`, new `describe("ofx batches")`;
  - `CORE-T/import-gate.test.ts`.

**Interfaces:**
- Produces: `type ImportFormat = "csv" | "pdf" | "mercuryApi" | "ofx"`;
  `type Extractor = "csv" | "pdfLocal" | "ai" | "mercuryApi" | "ofx"`.

- [ ] **Step 1: Write the failing tests.**
  - `it("records an OFX upload as format ofx")`: `stageStatement` with `mediaType: "application/x-ofx"` and a stub
    `Extract` returning `{kind:"rows", extractor:"ofx", rows:[row("2026-01-05","Coffee",-450n)], balances, warnings:[]}`.
    Expect `batch.format === "ofx"` and `batch.extractor === "ofx"`.
  - `it("the sniffed type decides the format before the name")`: `application/x-ofx` named `statement.pdf` gives
    `"ofx"`; `application/pdf` named `jan.qbo` gives `"pdf"`; `text/csv` named `jan.qbo` gives `"ofx"`; `text/csv`
    named `jan.csv` gives `"csv"`.
  - `it("a failed OFX read keeps extractor ofx")`: a stub returning `{kind:"unreadable", reason:"x"}`. Expect
    `extractor === "ofx"` and `parseReason === "unreadable"`.
  - In `import-gate.test.ts`: `it("an OFX batch without balances needs balances, not notVerifiable")`. Use
    `books.stage(id, rows, {format:"ofx", balances:{periodStart:null, periodEnd:null, beginningCents:null,
    endingCents:null, source:"file"}})` and expect a `NEEDS_BALANCES` blocker. That confirms `review.ts:140-149, 282`
    treat ofx as a file.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/import-batch.test.ts`. Expected:
  FAIL; the format is `"csv"`, and typecheck errors on `"ofx"`.
- [ ] **Step 3: Implement** the edits above. Then grep for every `=== "csv"`, `=== "pdf"`, `=== "pdfLocal"` and
  `=== "mercuryApi"` over format and extractor in `packages/` and `apps/` (non-test), and check each against the
  findings list:
  - **The file branch must stay correct for `"ofx"`:**
    - `dedupe.ts:100, 136, 164, 171`
    - `post.ts:87`
    - `review.ts:147, 282, 369, 388`
    - `undo-mercury.ts:16, 50`
    - `undo-deps.ts:17`
    - `reconcile/statements.ts:87`
    - `accounts/starting-balance.ts:215`
    - `needs-you/needs-you.ts:245`
    - the `mercury/*` lines
    - `ReviewScreen.tsx:181, 258, 306`
    - `ImportHistory.tsx:34, 78`
  - **Must exclude `"ofx"`:**
    - `review.ts:470` (the AI offer)
    - `ai/statement.ts:178`
    - `csv/profiles.ts:141`
    - `ReviewScreen.tsx:305`

  List any hit not in those lists in the task report.
- [ ] **Step 4: Confirm no migration.**
  - First read `packages/books-core/drizzle.config.ts`. Today it is `dialect: "postgresql"`, `driver: "pglite"`, schema
    and out only, with no dotenv. If it now loads dotenv or a `.env`, skip `generate`; the evidence is the plain `text`
    columns in `0011_import_batches.sql:16-17` and `drizzle/meta/0032_snapshot.json`.
  - Otherwise run: `cd packages/books-core && npx drizzle-kit generate --name ofx_check`. Expected: "No schema changes,
    nothing to migrate".
  - Then `git status --porcelain packages/books-core/drizzle` must print nothing. If it prints anything (a SQL file,
    `meta/_journal.json`, a snapshot), restore that folder with `git checkout -- packages/books-core/drizzle`, remove
    the new untracked files it lists, and stop and report.

  Then run: `npm test -w @maslow/books-core -- test/import-batch.test.ts test/import-gate.test.ts && npm run
  typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**
  `git add packages/books-core/src/import/types.ts packages/books-core/src/db/schema.ts packages/books-core/src/import/stage.ts packages/books-ui/src/api/importTypes.ts packages/books-core/test/import-helpers.ts packages/books-core/test/import-batch.test.ts packages/books-core/test/import-gate.test.ts`

  ```
  feat(core): record bank QuickBooks files as their own import format

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 2: Sniff and decode

**Files:**
- Create: `CORE/import/ofx/sniff.ts`, `CORE/import/ofx/decode.ts`, `CORE-T/ofx-fixtures.ts` (string builders, all
  made up), `CORE-T/ofx-sniff.test.ts`
- Modify: `CORE/index.ts`, to export `sniffStatementText`. Confirm the server already imports from `@maslow/books-core`
  (`SRV/upload.ts:1-2` imports only express and `./errors.ts` today; `SRV/routes/imports.ts` does import core).

**Interfaces:**
```ts
export type TextSniff = "ofx1" | "ofx2" | "html" | null;
/** Looks at the first 4 KB only. Strips a UTF-8 BOM, blank lines and leading whitespace first. */
export function sniffStatementText(bytes: Uint8Array): TextSniff;
export interface OfxHeader { version: string | null; charset: string | null; encoding: string | null }
/** The header (1.x `KEY:VALUE` lines, or 2.x `<?OFX ...?>` attributes) and the body as a string from `<OFX>` on. */
export function decodeOfx(bytes: Uint8Array): { header: OfxHeader; body: string } | { error: string };
```

- [ ] **Step 1: Write the failing tests** (`ofx-sniff.test.ts`). The fixtures come from `ofx-fixtures.ts` builders:
  `sgml1x(opts)`, `xml2x(opts)` and `withBom`, `crlf`, `cr`.
  - Recognized as `"ofx1"`:
    - a 1.x file;
    - the same file with a BOM;
    - with CRLF;
    - with bare CR;
    - with three blank lines before `OFXHEADER`;
    - with a lower-case `ofxheader:`.
  - Recognized as `"ofx2"`:
    - a 2.x file;
    - with a BOM;
    - with `<?OFX` on the same line as `<?xml`;
    - starting with `<?OFX OFXHEADER="200" ...?>` and no `<?xml` declaration;
    - an XML prologue followed directly by `<OFX>`, with no `<?OFX`.
  - `"ofx1"` for a headerless file that starts at `<OFX>` (the fallback).
  - `"html"`:
    - `<!DOCTYPE html>`;
    - `<html>` after a BOM;
    - an XML-prologue XHTML page with no `<?OFX`;
    - a page that starts with a comment (`<!-- login --><head>…`);
    - a page that starts with `<head>` (also `<meta …>`, `<script>`, `<body>` variants).
  - `null`:
    - a bank CSV (the `bankCsv` shape from `SRV-T/imports.test.ts:10-72`, copied);
    - an empty file;
    - a PDF signature;
    - a 1.x OFX file saved as UTF-16 LE with a BOM (`FF FE`), pinned on purpose (R19: not decoded).
  - `decodeOfx`:
    - **Headers:**
      - a one-line 1.x header with no line breaks between fields;
      - spaces after the colons;
      - no `COMPRESSION`;
      - no blank line before `<OFX>`.

      Each gives `version: "102"` and a body starting `<OFX>`.
    - **Character sets:**
      - `CHARSET:1252` with the bytes `0xE9` (é) and `0x92` (’) decodes to `"Café’s"`;
      - `CHARSET:ISO-8859-1` decodes `0xE9` as é;
      - a 2.x file declared UTF-8 with valid UTF-8 é;
      - a UTF-8-declared file with invalid UTF-8 falls back to windows-1252 with no U+FFFD;
      - a file declared `CHARSET:1252` whose bytes are UTF-8 `é` (`C3 A9`) decodes to `é`, not `Ã©`.
    - A 1.x header with no `<OFX>` anywhere gives `{ error }`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/ofx-sniff.test.ts`. Expected:
  FAIL (module not found).
- [ ] **Step 3: Implement.**
  - Sniff on a latin-1 view of the first 4 KB:
    - strip `EF BB BF`, then whitespace;
    - `/^OFXHEADER\s*:/i` gives `ofx1`;
    - `/^<\?OFX/i` gives `ofx2`;
    - `/^<\?xml/i` with `/<\?OFX/i` in the first 4 KB gives `ofx2`;
    - `/^<!DOCTYPE\s+html|^<html/i`, or `<?xml` with `<html` and no `<?OFX`, gives `html`;
    - `/^<\?xml/i` followed (after other `<?…?>` and whitespace) by `<OFX>`, with no `<html`, gives `ofx2`;
    - `/^<OFX>/i` gives `ofx1`;
    - last, any other text that starts with `<` (after the BOM and whitespace), has no OFX marker (`OFXHEADER`,
      `<?OFX`, `<OFX>`), and contains `<html`, `<head` or `<body` (case-insensitive) in the first 4 KB gives `html`.
      Bank login and timeout pages often start with a comment, `<head>`, `<meta>` or `<script>`.
  - Decode:
    - the 1.x header runs up to the first `<`. Parse `KEY:VALUE` pairs with `/([A-Z]+)\s*:\s*([^\s]*)/gi`, so the
      one-line form works.
    - The codec is chosen by charset: `1252`, or missing with `USASCII`, gives `windows-1252`; `ISO-8859-1` gives
      `latin1`; anything else gives `utf-8` with `{fatal:true}`, falling back to `windows-1252`. Use `TextDecoder`.
    - A declared `1252`, `USASCII` or `ISO-8859-1` is checked first: if the bytes hold any byte ≥ `0x80` and decode
      cleanly as UTF-8 with `{fatal:true}`, use UTF-8 (some banks declare 1252 but send UTF-8; mojibake would also
      stop fingerprints matching the same account's CSV).
    - 2.x: read `VERSION` from the `<?OFX` attributes and the encoding from `<?xml`.
    - Normalize `\r\n` and `\r` to `\n`.
- [ ] **Step 4: Run and see them pass,** then `npm run typecheck`.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/sniff.ts packages/books-core/src/import/ofx/decode.ts packages/books-core/src/index.ts packages/books-core/test/ofx-fixtures.ts packages/books-core/test/ofx-sniff.test.ts`

  ```
  feat(core): recognise and decode a bank's OFX file

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 3: Tokenizer for SGML and XML bodies

**Files:**
- Create: `CORE/import/ofx/tokenize.ts`, `CORE-T/ofx-tokenize.test.ts`
- Modify: `CORE-T/ofx-fixtures.ts` (add builders as needed)

**Interfaces:**
```ts
export interface OfxElement { name: string; text: string | null; children: OfxElement[] }
/** Tag names upper-cased. Leaves have `text` (possibly ""), aggregates have children. Throws OfxSyntaxError on caps. */
export function parseOfxBody(body: string): OfxElement;
export function child(el: OfxElement, name: string): OfxElement | undefined;
export function children(el: OfxElement, name: string): OfxElement[];
export function leaf(el: OfxElement, name: string): string | null;
export class OfxSyntaxError extends Error {}
```

- [ ] **Step 1: Write the failing tests.**
  - **SGML:**
    - SGML leaves with no end tag (`<TRNAMT>-12.50<FITID>1`) give two leaves.
    - Mixed: a 1.x file where some leaves do have `</NAME>` gives the same tree as the unclosed form.
    - **Empty unclosed leaf:** `<STMTTRN><MEMO><FITID>9<TRNAMT>1</STMTTRN>` gives `MEMO` with text `""`, and `FITID`
      and `TRNAMT` as siblings inside `STMTTRN` (Review Focus 2). `<MEMO></MEMO>` also gives `""`.
  - **XML and structure:**
    - XML 2.x with every element closed.
    - Comments, `<?…?>` and `<![CDATA[A&B]]>` give the text `A&B`: `<NAME><![CDATA[A&B]]></NAME>` gives the leaf
      `NAME` with text `A&B`, and `<NAME><![CDATA[A&amp;B]]>` keeps `A&amp;B` (CDATA is never entity-decoded).
    - `<NAME><!-- x --><FITID>1` gives an empty leaf `NAME` and a sibling `FITID` (a comment is skipped, not taken as
      text or as the next tag).
    - Dotted tags `INTU.BID` and `INTU.USERID` are kept by name. The reader ignores what it doesn't need.
    - A stray `</FOO>` that matches nothing open is ignored.
    - `</STMTTRN>` closes any open leaves inside it.
  - **Entities:**
    - `AT&amp;T` gives `AT&T`;
    - `B&H PHOTO` stays `B&H PHOTO`;
    - `&amp;amp;` gives `&amp;` (decoded once);
    - `&#39;` gives `'`;
    - `&#x2019;` gives `’`;
    - `&nbsp;` gives a space;
    - `&lt;` gives `<`;
    - `&gt;` gives `>`;
    - `&quot;` gives `"`;
    - `&apos;` gives `'`;
    - an unknown named entity, `&foo;`, stays `&foo;` unchanged.
  - **Caps:** nesting 33 deep throws `OfxSyntaxError`; a 5,000-character leaf is cut at 4,096 characters.
  - **Self-closing:** `<MEMO/>` (XML) gives an empty leaf named `MEMO`, not `MEMO/`.
  - **Linear time:** a body with 100,000 unknown empty tags (`<X1>`, `<X2>`, … with no text) inside one `STMTTRN`
    parses in under 2 seconds (Global Constraints: untrusted input stays cheap).
  - **An unknown aggregate:** `<INTU.XXX><STMTTRN>…</STMTTRN></INTU.XXX>` gives `INTU.XXX` with `STMTTRN` inside it.
  - Tag names are case-insensitive: `<stmttrn>` gives `STMTTRN`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/ofx-tokenize.test.ts`.
- [ ] **Step 3: Implement** the algorithm.
  - Scan `<NAME>`, `</NAME>` and text runs, keeping a stack of open aggregates.
  - `<NAME>` followed by non-blank text is a leaf: the text runs to the next `<`, is trimmed and decoded once, and an
    immediately following `</NAME>` is swallowed.
  - **CDATA, comments and processing instructions are not tags.** A `<![CDATA[…]]>` section right after `<NAME>`
    (whitespace allowed before it) is the leaf's text, or part of it: its content is taken verbatim, with no entity
    decoding, and the leaf rule above then applies (so `<NAME><![CDATA[A&B]]></NAME>` is the leaf `A&B`, not a
    tentative empty leaf). `<!--…-->` and `<?…?>` are skipped wherever they appear and never count as the next tag
    or as text.
  - `<NAME>` with no text:
    - **Aggregate** if `NAME` is in `AGGREGATES` (the set in the ofx-format findings §2: OFX, SIGNONMSGSRSV1, SONRS,
      STATUS, BANKMSGSRSV1, STMTTRNRS, STMTRS, CREDITCARDMSGSRSV1, CCSTMTTRNRS, CCSTMTRS, BANKACCTFROM, CCACCTFROM,
      BANKTRANLIST, BANKTRANLISTP, STMTTRN, STMTTRNP, PAYEE, LEDGERBAL, AVAILBAL, BALLIST, BAL, CURRENCY,
      ORIGCURRENCY, BANKACCTTO, CCACCTTO, FI, plus INVSTMTMSGSRSV1, INVSTMTTRNRS, INVSTMTRS).
    - Otherwise a **tentative empty leaf**: it is added to the current aggregate and remembered as tentative. No
      scan ahead (a scan per tag is O(n²) on hostile input).
  - `<NAME/>` is an empty leaf (strip the `/` before upper-casing).
  - `</NAME>`:
    - pops up to the matching open aggregate;
    - else, if the current aggregate holds a tentative empty leaf `NAME` (the latest one) with no sibling added after
      it, it stays an empty leaf with text `""` and the close tag is swallowed (`<MEMO></MEMO>`);
    - else, if it holds one with later siblings, that leaf becomes an aggregate and every sibling added after it moves
      inside it, in order. This covers unknown aggregates in 2.x
      files, such as `INTU.XXX` wrappers. Each element moves at most once per enclosing aggregate, and depth is capped
      at 32, so the work stays linear;
    - else it is ignored.
  - Keep, per open aggregate, a map from name to the index of its latest tentative leaf, so the lookup is O(1).
  - Count elements; past 200,000 throw.
- [ ] **Step 4: Run and see them pass;** `npm run typecheck`.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/tokenize.ts packages/books-core/test/ofx-tokenize.test.ts packages/books-core/test/ofx-fixtures.ts`

  ```
  feat(core): read OFX bodies with or without closing tags

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 4: Dates, amounts and the period

**Files:**
- Create: `CORE/import/ofx/fields.ts`, `CORE-T/ofx-fields.test.ts`
- Reuse: `parseAmount` (`CORE/import/csv/amounts.ts:43-52`)

**Interfaces:**
```ts
/** "YYYY-MM-DD" from the first 8 digits, literally; null if not a real date. Never converts zones (R9). */
export function ofxDate(raw: string): string | null;
/** True when there is no time part, or the time is 000000 (OFX DTEND is exclusive). */
export function isMidnight(raw: string): boolean;
/** Cents, or null for "null"/"-null"; throws OfxAmountError on anything else unreadable. */
export function ofxAmount(raw: string): Cents | null;
/** R3. Takes the raw OFX values (rowPosted: each DTPOSTED). `startsMidDay` is true when DTSTART carries a time that
 * isn't midnight, unless every date given (DTSTART, DTEND, each DTPOSTED, DTASOF; at least one besides DTSTART)
 * has the same time of day (R3). */
export function periodOf(dtStart: string | null, dtEnd: string | null, rowPosted: string[], dtAsOf: string | null): { periodStart: string | null; periodEnd: string | null; startsMidDay: boolean };
/** R4: does DTASOF fit the statement (date lower bound, date-and-time upper bound)? */
export function asOfFits(dtAsOf: string, dtEnd: string | null, period: { periodStart: string; periodEnd: string }, lastRowDate: string | null): "fits" | "after" | "before";
```

- [ ] **Step 1: Write the failing tests.**
  - **`ofxDate`:**
    - `20240105` → `2024-01-05`
    - `20240105000000[-5:EST]` → `2024-01-05`
    - `20240105233000[-8:PST]` → `2024-01-05`
    - `20240105120000.000[+5.30:IST]` → `2024-01-05`
    - `20240105120000[0:GMT]` → `2024-01-05`
    - `20240105120000[-7]` → `2024-01-05`
    - `202401051200` → `2024-01-05`
    - `20260201033000[0:GMT]` (a real GMT time for a Jan 31 evening charge in the US) → `2026-02-01`, literally (R9,
      chosen knowingly)
    - `00000000` → null
    - `20240230` → null
    - `2024` → null
    - Run the zone cases under two `process.env.TZ` values set inside the test (`"Pacific/Kiritimati"`,
      `"America/Los_Angeles"`) to prove there is no drift.
  - **`ofxAmount`:**
    - `.50` → 50n
    - `+12.00` → 1200n
    - `-10.0000` → -1000n
    - `12,34` → 1234n
    - `-12.340` → -1234n
    - `  -5.00 ` → -500n
    - `null` → null
    - `-null` → null
    - `1,234.56` throws (both separators)
    - `12.345` throws (a non-zero third decimal)
    - `abc` throws
  - **`periodOf`:**
    - `DTSTART=20260101`, `DTEND=20260201000000` → `2026-01-01` to `2026-01-31` (exclusive end).
    - `DTEND=20260131235959` → `2026-01-31`.
    - A row dated after the period end moves `periodEnd` to that row.
    - Both null → the rows' minimum and maximum.
    - No rows, `DTSTART=20260101`, `DTEND=20260201` → `2026-01-01` to `2026-01-31`; no rows and no dates → both null.
    - `DTSTART=20260115103000` → `startsMidDay: true`; `DTSTART=20260115000000[-5:EST]` and `20260115` → false.
    - **Chase-style noon GMT:** `DTSTART=20260101120000[0:GMT]`, `DTEND=20260131120000[0:GMT]`, every `DTPOSTED` and
      `DTASOF` at `120000[0:GMT]` → `startsMidDay: false`.
    - `DTSTART=20260115120000` with rows at other times (`20260115083000`, `20260116000000`) → `startsMidDay: true`
      (a genuine noon start).
    - **Local midnight written in GMT (R20, pinned on purpose):** `DTSTART=20260101050000[0:GMT]`,
      `DTEND=20260201050000[0:GMT]`, rows at `000000` → `periodEnd 2026-02-01` (not midnight, so not exclusive) and
      `startsMidDay: true`.
    - **Bounds stamped with the download time (R20):** `DTSTART=20260101143212`, `DTEND=20260131143212`, rows at
      `120000` → `startsMidDay: true`.
  - **`asOfFits` (R4):**
    - `DTEND=20260201`, `DTASOF=20260201` → `fits` (midnight on DTEND's day is the end of Jan 31).
    - `DTEND=20260201`, `DTASOF=20260201083000` → `after` (Feb 1 postings could be in the balance).
    - `DTEND=20260131235959`, `DTASOF=20260131120000` → `fits`.
    - `DTASOF` the day before the last row's date → `before`.
    - Date-only inclusive habit: `DTEND=20260131`, no row on Jan 31, `DTASOF=20260131` → `fits`, and `periodOf`
      gives `periodEnd 2026-01-30` (R18, pinned on purpose).
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/ofx-fields.test.ts`.
- [ ] **Step 3: Implement.**
  - Dates: regex `^(\d{4})(\d{2})(\d{2})`, then a UTC `Date` round-trip only to check the calendar.
  - Amounts:
    1. Trim.
    2. Reject a value with both `,` and `.`.
    3. Swap a lone `,` for `.`.
    4. Drop trailing zeros past 2 decimals.
    5. Reject a value that still has more than 2 decimals.
    6. Call `parseAmount(v, ".")`.

    Also reject anything with a grouping separator.
- [ ] **Step 4: Pass;** `npm run typecheck`.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/fields.ts packages/books-core/test/ofx-fields.test.ts`

  ```
  feat(core): read OFX dates and amounts without time-zone drift

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 5: The statement reader (blocks, rows, balances, warnings)

**Files:**
- Create: `CORE/import/ofx/read.ts`, `CORE/import/ofx/messages.ts` (every owner-facing string, as functions; Task 11
  scans them), `CORE-T/ofx-read.test.ts`

**Interfaces:**
```ts
export interface OfxBlock {
  kind: StatementKind;            // STMTRS → "bank", CCSTMTRS → "card" (R15); an error block: by its message set (R5)
  acctId: string | null; last4: string | null; acctType: string | null; institution: string;   // R7; null on an error block
  error: string | null;           // STATUS SEVERITY ERROR on this block (R14)
  rows: NormalizedRow[]; balances: StatementBalances;  // beginningCents always null here
  warnings: string[]; mustAcknowledge: string[];
  ledgerBalAsOf: string | null;   // for the R4 warning
  startsMidDay: boolean;          // R3/R4: the extractor leaves both balances null
  currency: string;               // CURDEF, trimmed and upper-cased; "USD" when missing (R15: the extractor refuses others)
}
export type OfxFile = { kind: "ok"; blocks: OfxBlock[] } | { kind: "unreadable" | "unrecognized"; reason: string };
export function readOfx(bytes: Uint8Array): OfxFile;
```

- [ ] **Step 1: Write the failing tests** (`ofx-read.test.ts`; each fixture is built in `ofx-fixtures.ts`).
  - **Basic files:**
    - A 1.x bank file with 3 rows gives one block `kind:"bank"`, `last4:"5678"` from `ACCTID 000012345678`, with
      rows in file order, `index` 0..2 and `runningBalanceCents: null`.
    - A 2.x bank file gives the same result.
  - **Rows:**
    - `bankRef === "ofx:" + FITID` (R8).
    - Descriptions (R11):
      - `NAME` + `MEMO` → `"NAME · MEMO"`;
      - a MEMO equal to the NAME is dropped;
      - `EXTDNAME` beats a 32-character `NAME`;
      - a `PAYEE/NAME` aggregate;
      - `CHECKNUM 1042` with no NAME → `"Check 1042"`;
      - `CHECKNUM 1042` with NAME `RENT` → `"Check 1042 · RENT"`;
      - an empty row with `TRNTYPE FEE` → `"Bank fee"`.
  - **Rows that are skipped:**
    - `BANKTRANLISTP` pending rows are ignored (R13).
    - A zero amount and a `null` amount are skipped, with a warning naming them.
    - A `CORRECTFITID` + `CORRECTACTION DELETE` row is skipped and listed in `mustAcknowledge`.
  - **FITIDs:**
    - the same FITID on two rows in one block sets every `bankRef` in that block to null, with the "reuses its
      transaction ids" warning;
    - a two-account file whose blocks both number FITIDs 1..n keeps every `bankRef` (the check is per block, R8);
    - a row with no `FITID`, or a blank one, gets `bankRef` null; the other rows keep theirs, and no reuse warning.
  - **Other currencies (R13, R15):**
    - A row with a `CURRENCY` aggregate (`CURSYM EUR`, `CURRATE 1.08`) is skipped and listed in `mustAcknowledge`;
      the other rows read.
    - A row with an `ORIGCURRENCY` aggregate reads normally, with its `TRNAMT` as written.
    - A block with `CURDEF EUR` gives `currency "EUR"` (Task 7a refuses it); a block with no `CURDEF` gives `"USD"`.
  - **Card files:**
    - A card file with a purchase of −25.00 and a payment of +100.00 gives rows −2500n and +10000n, unflipped, and
      **no** sign warning of either kind (fewer than 3 typed rows, and the payment is money in).
    - **A correct card file of mostly payments (R10):** 4 rows with `TRNTYPE PAYMENT` at +100.00 and 1 `DEBIT` at
      −25.00 → no "signs … look wrong" warning and no "look reversed" warning.
    - A correct card file with `TRNTYPE CREDIT` refunds (positive) and `DEBIT` charges (negative) → no sign warning.
    - `LEDGERBAL −512.34` → `endingCents 51234n`.
    - A reversed-sign card file (at least 3 charges positive, the payment negative) keeps its rows as written, with the "signs look
      reversed" warning, which tells the owner to discard the file and use the CSV (R10).
    - **Positive card `LEDGERBAL` (R10):** an issuer that writes the amount owed as `+512.34` gives `endingCents
      51234n` with the "balance as a positive number" warning; a card in credit (`LEDGERBAL +50.00`, rows per OFX)
      gives `endingCents 5000n` with the same warning. Task 7b pins the review state of each (ties out; "Off by").
  - **Unsigned bank file (R10):** every `TRNAMT` positive, with `TRNTYPE DEBIT` on at least 3 money-out rows (most
    of the typed rows) → rows kept as written, with the "signs in your bank's file look wrong" warning. The same
    file with only 2 typed rows → no warning (the minimum is 3).
  - **Balances (R4):**
    - `LEDGERBAL DTASOF` on the last row's date → `endingCents` set, `source "file"`.
    - `DTASOF` 40 days after `DTEND` → `endingCents null`, with the "balance on {day}, after this statement ends"
      warning.
    - `DTASOF` one day before the last row's date → `endingCents null`, with the "before its last transaction"
      warning (not the "after" one).
    - A zero-row file with `DTSTART`/`DTEND` and `LEDGERBAL DTASOF` inside them → `endingCents` set.
    - `DTSTART=20260115103000` → `startsMidDay: true`, and the "starts part-way through" warning.
    - **Chase-style noon GMT:** every date at `120000[0:GMT]` and `LEDGERBAL DTASOF` on the last row's date →
      `startsMidDay: false` and `endingCents` set.
    - `DTEND=20260201` and `DTASOF=20260201083000` → `endingCents null` with the "after this statement ends" warning
      (R4).
    - `DTEND=20260131` (date-only, meant inclusive), no row on Jan 31, `DTASOF=20260131` → `endingCents` set and
      `periodEnd 2026-01-30` (R18).
    - **Local midnight written in GMT (R20):** `DTSTART=20260101050000[0:GMT]`, `DTEND=20260201050000[0:GMT]`, rows
      at `000000`, a fitting `LEDGERBAL` → `startsMidDay: true`, the "starts part-way through" warning, and
      `periodEnd 2026-02-01` (pinned on purpose).
    - **Bounds stamped with the download time (R20):** `DTSTART`/`DTEND` at `143212`, rows at `120000` →
      `startsMidDay: true` and the "starts part-way through" warning.
    - The period follows R3.
  - **Several blocks:**
    - A two-account bank file (two `STMTTRNRS`) gives two blocks in file order.
    - A bank + card file (both message sets) gives two blocks, one of each kind.
    - `ACCTTYPE CREDITLINE` in `BANKACCTFROM` → `kind:"bank"`.
  - **`STATUS` (R14):**
    - `STMTTRNRS` with `STATUS 2000 ERROR` and no `STMTRS` → a block with `error` set, no rows, no `acctId`, and
      `kind` taken from its message set (R5).
    - A two-account bank file whose second `STMTTRNRS` is an error → one usable block and one error block.
    - SONRS `CODE 15500` with `SEVERITY ERROR` → `{kind:"unreadable"}`, with the bank's MESSAGE in the reason.
    - SONRS `CODE 1` (or `15000`) with `SEVERITY INFO` → reads normally (R14).
    - A non-numeric `CODE` doesn't throw.
  - **Not readable:**
    - An `INVSTMTRS`-only file → `unrecognized` (R15).
    - A zero-row file (empty `BANKTRANLIST`) → one block, no rows, no throw.
    - A `STMTRS` with **no `BANKTRANLIST` at all**, with `LEDGERBAL` → one block, no rows, period null (no
      `DTSTART`/`DTEND`), both balances null (Task 7b: `NEEDS_BALANCES`), no throw.
    - The same with no `LEDGERBAL` either → the same result.
    - A bad date (`00000000`) → `unreadable`, naming the row number.
    - Garbage after a valid header → `unreadable`.
  - **Extras:**
    - `INTU.BID 12345` in SONRS, with no BANKID (card), → `institution "12345"`.
    - A masked `ACCTID XXXXXX1234` → `last4 "1234"`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/ofx-read.test.ts`.
- [ ] **Step 3: Implement** `readOfx`: `decodeOfx`, then `parseOfxBody`, then walk
  `BANKMSGSRSV1/STMTTRNRS/STMTRS` and `CREDITCARDMSGSRSV1/CCSTMTTRNRS/CCSTMTRS`.
  - Catch `OfxSyntaxError` and `OfxAmountError` into `unreadable`.
  - For the card sign check (R10), reuse the idea of the CSV card heuristic (`CORE/import/csv/detect.ts:228-281`), but
    only to warn. The positive card `LEDGERBAL` and unsigned-`TRNAMT` checks (R10) also only warn. The unsigned check
    uses the money-out `TRNTYPE` set for the block's kind (R10: card blocks leave out `PAYMENT` and `CREDIT`), and
    both sign checks use R10's "most" (at least 3 rows, strictly more than half).
  - Read `CURDEF` into `currency` and hold `CURRENCY` rows (R13, R15).
  - The period and ending use `periodOf` and `asOfFits` (Task 4), given the raw `DTSTART`, `DTEND`, `DTPOSTED` and
    `DTASOF` values.
  - Every string comes from `messages.ts`. Words: "your bank's file", "ending balance", "added"; never "ledger",
    "posted", "debit"/"credit" (other than "credit card") or "reconcile".
- [ ] **Step 4: Pass;** `npm run typecheck`; lint.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/read.ts packages/books-core/src/import/ofx/messages.ts packages/books-core/test/ofx-read.test.ts packages/books-core/test/ofx-fixtures.ts`

  ```
  feat(core): turn a bank's OFX file into statement rows and balances

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 6: A synthetic OFX writer (for round-trip tests and e2e)

**Files:**
- Create: `CORE/synth/ofx.ts`, `CORE-T/ofx-synth.test.ts`
- No export from `CORE/index.ts`: there is no synth barrel. E2E imports each pure synth module by relative path
  (`E2E/synth-files.ts:6-12`), so Task 13 imports `../../../packages/books-core/src/synth/ofx.ts` directly. Keeping it
  out of `index.ts` keeps core's public surface the same.

**Interfaces:**
```ts
export interface OfxRenderOptions {
  version: "1" | "2"; bom?: boolean; crlf?: boolean;
  acctId?: string;                // made up; "000012345678" by default
  bankId?: string;                // "999999999" by default for bank blocks
  ledgerBalAsOf?: "periodEnd" | "later";
  fitidStyle?: "stable" | "perFileSequence" | "repeated";
  /** Rewrites each row's description as written to the file (Task 12: the same rows under other names). */
  describe?: (description: string) => string;
}
/** One or more SynthStatements (one block each, in order) as an OFX file. Pure: no database code. */
export function renderOfx(statements: SynthStatement | SynthStatement[], opts: OfxRenderOptions | OfxRenderOptions[]): Uint8Array;
```
A single statement is the same as `[statement]`.
`SynthStatement` is `{kind, periodStart, periodEnd, beginningCents, endingCents, rows}` (`CORE/synth/ledger.ts:16-23`).
Its rows are already in account terms. The card `LEDGERBAL` is written negative, as banks do.

- [ ] **Step 1: Write the failing tests.**
  - For seeds 1–5, `generateActivity({seed, start:"2026-01-01", months:2, accounts:[checking, creditCard]})`, then
    `renderOfx(jan, {version})` for both versions, then `readOfx`. The rows equal the truth by date, amount and
    description: compare `canonical(block.rows)` with `canonical(truth.rows)` (`CORE-T/pdf-helpers.ts:8-20`). Don't use
    `verdict`: it takes an `ExtractResult` and runs the tie-out, and a block's `beginningCents` is always null, so it
    would always say `needsBalances`.
  - `block.balances.endingCents === truth.endingCents`, checked directly (card: the amount owed).
  - The period equals the truth.
  - `fitidStyle:"repeated"` raises the reuse warning.
  - `bom` and `crlf` still read.
  - **Stable ids belong to the transaction, not the file:** render January, and a statement that overlaps January's
    last 5 days, both `stable`, the second with `describe` changing every description. The overlapping rows carry the
    same FITIDs in both files.
- [ ] **Step 2: Fail** (module not found). **Step 3: Implement.** For `stable`, the FITID is a hash, cut to 12 digits,
  of the transaction itself: `acctId`, date, amount and its occurrence among same-date, same-amount rows. It never
  uses the file's `periodStart`, the row's index in the file or the description, so the same transaction in two
  overlapping downloads (or under a `describe` rename) gets the same FITID. `perFileSequence` numbers rows from 1 for
  each file. **Step 4: Pass.**
- [ ] **Step 5: Commit.** `git add packages/books-core/src/synth/ofx.ts packages/books-core/test/ofx-synth.test.ts`

  ```
  test(core): generate made-up OFX statements from synthetic activity

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 7a: The OFX extractor: pick the block and remember the account

Task 7 is split in two, each with its own implementer, reviewer and commit: **7a** picks the block, refuses the wrong
ones and remembers the account (R5, R6, R7, R14, R15); **7b** fills the beginning balance and pins the tie-out (R4,
R10). In 7a the extractor returns the block's balances with `beginningCents` null.

**Files:**
- Create: `CORE/import/ofx/accounts.ts`, `CORE/import/ofx/extract.ts`, `CORE-T/ofx-extract.test.ts`
- Modify:
  - `CORE/import/csv/profiles.ts`, only if needed so that `findProfile` can never return an `ofx:` signature. Add a test
    either way.
  - `CORE/import/stage.ts`, `createBatch` (`:184-215`): inside its transaction, after `loadWritableCompany`, when
    `input.ofxAccount` is set, call `rememberOfxAccount(tx, …)` and write the returned id to `profile_id` (R6). The
    extractor never writes.
  - `CORE/index.ts` (export `ofxExtractor`).

**Interfaces:**
- Consumes:
  - `loadImportAccount` (`CORE/import/batch-data.ts:52-65`, which gives `last4` and `ledgerId`);
  - `ledgerBalanceBefore(db, companyId, ledgerId, date, kind)` (`CORE/import/gate.ts:85-93`), in Task 7b only;
  - `importProfiles` (`CORE/db/schema.ts:533-547`);
  - `importBatches.profileId` (`:512`).
- Produces:
```ts
export function ofxAcctKey(kind: StatementKind, acctId: string): string;            // sha256 hex (R7)
/** Upserts the "ofx:<key>" profile for (company, account); audited "importProfile.ofxAccount". Returns its id.
 * Called only from createBatch, inside its transaction (R6). */
export async function rememberOfxAccount(tx: Tx, companyId: string, sourceAccountId: string, account: { key: string; last4: string | null; acctType: string | null }, actor: string): Promise<string>;
/** The account a key is confirmed for (a posted batch carries one of its profiles), or null. */
export async function confirmedAccountOf(db: DbOrTx, companyId: string, key: string): Promise<string | null>;
/** Same shape as csvExtractor(db, companyId, sourceAccountId) (CORE/import/csv/profiles.ts:121): no actor, it writes
 * nothing; createBatch writes the profile and its audit row with its own actor (R6). */
export function ofxExtractor(db: BooksDb, companyId: string, sourceAccountId: string): Extract;
```

- [ ] **Step 1: Write the failing tests** (`starterBooks`, `CORE-T/import-helpers.ts:126-129`). The helper
  `books.account(name, kind)` (`CORE-T/import-helpers.ts:65`, `:96-99`) can't set `last4` today: extend it with an
  optional third argument `opts?: { last4?: string }`, passed to `createSourceAccount` (which accepts `last4`,
  `CORE/accounts/source-accounts.ts:83`). Then `books.account("Checking", "checking", { last4: "5678" })`. To set or
  clear `last4` later in a test, call `updateSourceAccount` (as Task 12 does for the opening balance).
  - **Single block (R5 pick, no confirmed key yet):**
    - A one-block file for an account whose `last4` matches gives `kind:"rows"` and `extractor:"ofx"`, with an
      `ofxAccount` and one `mustAcknowledge` line naming the last 4 and the account. Staged through `stageStatement`,
      the batch's `profile_id` names an `ofx:` profile and one `importProfile.ofxAccount` audit row exists.
    - The same file with no last4 on the account gives the same result.
    - **The same account id from two institutions (R7):** a card file with `INTU.BID` and the same card's file with
      only a different `FI/ORG` give the same key: after the first is posted, the second has no acknowledge line, and
      under another card account it is refused.
  - **Confirmed accounts (R5 filter and refusal):**
    - After that batch is posted, a second, different-bytes download for the same account has no `mustAcknowledge`
      line (confirmed).
    - Uploading it under a *different* checking account gives `unrecognized`, naming the first account.
    - After `undo` of the posted batch, the second account accepts it (with the acknowledge line).
  - **Two-account file:**
    - With account A `last4 5678` and account B `last4 9012`, each upload reads only its own block. Two batches share
      one `fileId`, and no row of B's block appears in A's batch.
    - With neither last4 set: `unrecognized`, listing "••5678 (checking), ••9012 (savings)".
    - **A posted first, then B:** post A's batch (block 1 confirmed for A). Uploading the same file under B, whose
      last4 matches block 2, gives block 2 with the acknowledge line, not a refusal.
    - **Both blocks confirmed elsewhere:** after A and B both posted, uploading the file under a third checking
      account gives the "This file is for …" refusal.
    - **The same account twice:** a file with two `STMTTRNRS` for `ACCTID 000012345678` is refused with "holds the
      account ending 5678 twice", never "holds 2 accounts: ••5678, ••5678".
    - **One block is an error (R5, R14):** a two-account bank file whose second `STMTTRNRS` is a `SEVERITY ERROR`
      with no `STMTRS`, under an account with no last4: the good block is read (it is the only usable block), never
      a "holds 2 accounts: ••5678, ••" refusal. A file whose only bank block is an error, under a bank account, is
      `unreadable` with the bank's message.
  - **Re-upload after a refusal** (through `stageStatement`): the two-account file under an account with no last4 is
    refused and staged as a parse failure. Set the account's last4, upload the same bytes again: the answer is
    `sameFile: "waiting"` with the refused batch (the file isn't read again). Discard that batch, upload again: the
    right block is read, with the acknowledge line. The refusal words start with "Discard this try" (R5).
  - **Wrong kind:**
    - A card-only file under a bank account gives `unrecognized` with the "credit card file" words.
    - A bank-only file under a card account gives the reverse.
  - **Another currency (R15):** a one-block file with `CURDEF EUR` under a bank account gives `unrecognized` with
    the "not US dollars" words; nothing is written to `import_profiles`.
  - **The CSV path:** `findProfile` with a CSV header signature never returns an `ofx:` row. Use a company with both
    kinds of profile.
  - **Failures:** a parse failure (SONRS error) returns `unreadable` with the bank's message, and nothing is written to
    `import_profiles`. A rows result whose `createBatch` throws, through `stageStatement` with a stub returning a row
    dated `2026-02-30` and an `ofxAccount`, leaves no `ofx:` profile and no `importProfile.ofxAccount` audit row
    (the in-transaction rollback). A read-only company can't be tested through `stageStatement`: its pre-check
    (`CORE/import/stage.ts:316-319`) refuses before the extractor or `createBatch` runs. So call `stageRows` directly
    with an `ofxAccount` on a read-only company, and expect the refusal with no profile and no audit row.
- [ ] **Step 2: Fail.** Run: `npm test -w @maslow/books-core -- test/ofx-extract.test.ts`.
- [ ] **Step 3: Implement** `ofxExtractor`:
  1. `readOfx`.
  2. Load the account (`loadImportAccount`).
  3. Drop error blocks with no `ACCTID` (R5), then choose the block per R5. `confirmedAccountOf` joins
     `import_profiles` to `import_batches` on `profile_id`, with `status = 'posted'`, `format = 'ofx'` and the same
     company, most recent first.
  4. If no usable block of the chosen kind is left and an error block of that kind exists, the result is
     `unreadable` with the bank's message (R14).
  5. If the chosen block's `currency` isn't `USD`, the result is `unrecognized` with the "not US dollars" words (R15).
  6. Build `ofxAccount = {key: ofxAcctKey(block.kind, block.acctId), last4, acctType}`. Write nothing.
  7. Return `{kind:"rows", extractor:"ofx", ofxAccount, rows, balances, warnings, mustAcknowledge}`, with the block's
     balances as read (`beginningCents` null; Task 7b fills it).
  8. In `createBatch`, upsert the profile through `rememberOfxAccount(tx, …)` and set `profile_id` (R6).

  The review shows `mustAcknowledge` under the "Skipped lines" panel today (`UI/screens/imports/ReviewScreen.tsx:72-97`,
  blocker text `:37`). Task 10 gives OFX batches their own title, intro and blocker sentence; no change here.
- [ ] **Step 4: Pass,** then `npm test -w @maslow/books-core && npm run test:pg -w @maslow/books-core && npm run
  typecheck`. Expected: core at about 1400 + the new tests, 2 skipped; `test:pg` the same. (1400 is `main`'s count
  today; if H2a merged first, take the baseline from `main` again, Task 15 Step 6.)
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/accounts.ts packages/books-core/src/import/ofx/extract.ts packages/books-core/src/import/stage.ts packages/books-core/src/index.ts packages/books-core/test/import-helpers.ts packages/books-core/test/ofx-extract.test.ts` (plus `csv/profiles.ts` if it changed)

  ```
  feat(core): match a bank's file to the chosen account and remember it

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 7b: The OFX extractor: the beginning balance and the tie-out

**Files:**
- Modify: `CORE/import/ofx/extract.ts` (Task 7a).
- Test: `CORE-T/ofx-extract.test.ts`, a new `describe("beginning balance")`.

**Interfaces:**
- Consumes: `ledgerBalanceBefore(db, companyId, ledgerId, date, kind)` (`CORE/import/gate.ts:85-93`) and the
  account's `ledgerId` from `loadImportAccount` (Task 7a).
- Produces: no new export; `ofxExtractor`'s rows result now carries `beginningCents` when R4 allows it.

- [ ] **Step 1: Write the failing tests** (the same helpers as Task 7a).
  - **Beginning balance (R4; Review Focus 4):**
    - With the books at 1,000.00 on the day before `periodStart` and a file whose rows sum to +209.75 with `LEDGERBAL`
      1,209.75: `beginningCents 100000n`, the tie-out `tiesOut`, and the "only the ending balance" warning.
    - The same file with one row removed gives tie-out status `difference` (Off by), never `tiesOut`.
    - A card account: the beginning is the amount owed; ties out.
    - **Positive card `LEDGERBAL` (R10):** an issuer writing the amount owed as positive ties out, with the
      "positive number" warning; a card in credit (`LEDGERBAL +50.00`, books showing 50.00 in credit) comes out
      "Off by", with the same warning.
    - **Chase-style noon GMT (R3):** every date at `120000[0:GMT]`, `LEDGERBAL` fitting → the ending is used, the
      beginning comes from the books, and it ties out (never the mid-day "type both balances" path).
    - A file whose `LEDGERBAL` is unusable: both balances null, so `NEEDS_BALANCES`.
    - **A mid-day start (R4):** `DTSTART=20260115103000`, the books holding a row on 2026-01-15 that is not in the
      file, and a `LEDGERBAL` that fits: both balances null (`NEEDS_BALANCES`), never a books-based "Off by".
    - **Local midnight written in GMT (R20):** the Task 5 fixture gives both balances null (`NEEDS_BALANCES`).
    - **No activity:** a zero-row file with `DTSTART`/`DTEND` and a `LEDGERBAL` equal to the books' balance ties out
      and can post; a zero-row file with no dates needs balances; a `STMTRS` with no `BANKTRANLIST` (with or without
      `LEDGERBAL`) needs balances.
- [ ] **Step 2: Fail.** Run: `npm test -w @maslow/books-core -- test/ofx-extract.test.ts -t "beginning balance"`.
- [ ] **Step 3: Implement.** Fill the beginning per R4 with `ledgerBalanceBefore(..., periodStart, kind)` when the
  ending is set and the block doesn't start mid-day; otherwise both balances are null. Add the "only the ending
  balance" warning when the beginning comes from the books. Never derive it from the ending and the rows.
- [ ] **Step 4: Pass,** then `npm test -w @maslow/books-core && npm run test:pg -w @maslow/books-core && npm run
  typecheck`.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/ofx/extract.ts packages/books-core/test/ofx-extract.test.ts`

  ```
  feat(core): take a bank file's beginning balance from the books

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 8: FITID dedupe for OFX batches

**Files:**
- Modify:
  - `CORE/import/dedupe.ts`. Add `fitidMatches` next to `bankIdMatches` (`:161-175`), and use it in the per-row
    assignment beside `byBankId` (`:247-260`). Add the exported `fitidAmountWarnings` (below).
  - `CORE/import/review.ts:445`: `warnings` becomes `[...(batch.warnings ?? []), ...newlyHeldWarnings(…),
    ...(await fitidAmountWarnings(db, batch, records))]`. Pass `records` (the `RowRecord` list, `review.ts:415`),
    not `rows` (the mapped `ReviewRow` list, `:425`). Computed live on every review, never stored (R8).
- Test: `CORE-T/dedupe.test.ts`, new `describe("bank file ids (OFX)")`; the warning in `CORE-T/import-batch.test.ts`
  through the review.

**Interfaces:**
```ts
/** For an "ofx" batch: this batch's row id → the earlier OFX row of the same account it repeats (staged rows that may
 * still post, or posted rows; "earlier" = its batch's created_at is before this batch's), only when the bankRef, the
 * amount and the date are all the same (R8). Keyed by row id, not bankRef: one bankRef can hit rows in several
 * earlier batches, and the same-date, same-amount filter is applied per row before keying. */
async function fitidMatches(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<Map<string, BankIdHit>>;
/** For an "ofx" batch: one R8 warning per live row whose bankRef matches an earlier OFX row of the same account
 * on the same date with a different amount. Empty for any other format. */
export async function fitidAmountWarnings(db: DbOrTx, batch: BatchRecord, rows: RowRecord[]): Promise<string[]>;
```
The hit's key mirrors `bankIdMatches` (`:161-182`) so that `assign` (`:196-210`) never lets one earlier transaction be
claimed twice:
- a **posted** hit selects `r.posted_bank_transaction_id` and gives `{key: "bt:" + id, bankTransactionId: id,
  importRowId: null}`, the same key `postedCandidates` uses (`:97-115`);
- a **staged** hit gives `{key: "row:" + r.id, bankTransactionId: null, importRowId: r.id}`.

- [ ] **Step 1: Write the failing tests.** Use `books.stage(id, rows, {format:"ofx"})` and
  `row(d, desc, c, {bankRef:"ofx:A1"})`.
  - **A real repeat:** stage and post batch 1 (FITIDs A1–A3). Then stage batch 2 with A2 and A3 on the *same dates and
    amounts* under *different descriptions* (`"AMZN MKTP"` against `"Amazon Marketplace"`). Both are `duplicate`,
    with decision skip, not `probableDuplicate`.
  - **Per-file numbering on recurring charges (R8):** batch 1 (posted) has $5.00 on Jan 28 (FITID 1) and Jan 29
    (FITID 2). Batch 2 (`perFileSequence`) has $5.00 on Jan 29 (FITID 1) and Jan 30 (FITID 2). Batch 2's Jan 29 row
    is `duplicate` (by fingerprint) and its Jan 30 row is **`new`**, never skipped as FITID 2's duplicate.
  - **Shifted ids, different amounts:** batch 2 with ids shifted by 1 against batch 1, and different amounts on each
    date, raises **no** R8 "different amount" warning.
  - **Same FITID, same date, different amount:** `new` (or `probableDuplicate` by fingerprint), never `duplicate`. The review's
    `warnings` holds the R8 line once; after the earlier batch is undone and the review is read again, it is gone.
    `import_batches.warnings` is unchanged.
  - **One posted transaction, two claimants:** batch 2 has row X matching a posted row by FITID, and row Y matching
    the same posted transaction by fingerprint. Only one of them is `duplicate` of that bank transaction; the other is
    not skipped as its duplicate.
  - **Same FITID, 10 days apart:** not a FITID duplicate. **Same FITID and amount, 1 day apart:** not a FITID
    duplicate either (it may still match by fingerprint).
  - **A real GMT time near a month end (R9):** a posted CSV batch row `2026-01-31 −42.00 "COFFEE"` and an OFX row
    with `DTPOSTED 20260201033000[0:GMT]`, the same amount and description, in the same account: the OFX row is dated
    2026-02-01 and is `probableDuplicate` (not `duplicate`, not `new`).
  - **`DTUSER` is ignored (R9):** a posted CSV card batch row `2026-01-14 −30.00 "BOOKSHOP"` (the CSV's transaction
    date) and an OFX card row with `DTUSER 20260114` and `DTPOSTED 20260115`, same amount and description: the OFX
    row is dated 2026-01-15 and is `probableDuplicate`.
  - **Several earlier batches share an id (per-file numbering):** posted batches 1 and 2 both have FITID 1, on
    different dates. Batch 3's FITID 1 on batch 2's date and amount is `duplicate` of batch 2's row, whatever order
    the query returns them in.
  - **A posted batch never warns about a later one:** after batch 2 reuses batch 1's FITID on the same date with a
    different amount, batch 2's review has the R8 warning and batch 1's review has none.
  - **Another account:** the same FITID in a different account is not matched.
  - **Another format:** a CSV batch with `bankRef "ofx:A1"` in the same account is not matched; only `format = 'ofx'`
    counts.
  - **A staged earlier batch:** an earlier batch that is staged (not posted) still matches, as rows that may still
    post (mirror `rowCandidates`, `:120-146`).
  - **Citi-style renumbering:** the same three transactions with FITIDs shifted by 1 (`perFileSequence`) and identical
    descriptions are caught by fingerprint as `duplicate`, so re-importing adds nothing.
  - **Undone batch:** after undo of batch 1, its rows no longer match.
  - **No regressions:** Mercury `bankIdMatches` is unchanged. The existing Mercury dedupe tests pass untouched.
- [ ] **Step 2: Fail.** Run: `npm test -w @maslow/books-core -- test/dedupe.test.ts -t "OFX"`.
- [ ] **Step 3: Implement** the query:

  ```sql
  select r.id, r.bank_ref, r.date::text as date, r.amount_cents::text as cents, b.status, r.posted_bank_transaction_id
  from import_rows r join import_batches b on b.id = r.batch_id
  where b.company_id = $c and b.source_account_id = $a and b.format = 'ofx' and b.id <> $self
    and b.created_at < (select created_at from import_batches where id = $self)
    and r.bank_ref in (<list>)
    and ((b.status = 'posted' and r.posted_bank_transaction_id is not null)
         or (b.status = 'staged' and <the same "may still post" condition rowCandidates uses>))
  ```

  Build `<list>` exactly as `bankIdMatches` does (`CORE/import/dedupe.ts:163-173`):
  ``const list = sql.join(refs.map((r) => sql`${r}`), sql`, `)`` and `r.bank_ref in (${list})`. Never pass a JS array into the
  `sql` template (`= any($refs)`): it is not reliably a Postgres array on both PGlite and the hosted driver
  (`test:pg`). Return early (an empty map, or no warnings) when the batch isn't `ofx` or `refs` is empty, as
  `bankIdMatches` does at `:164`.

  **Casts:** `date` and `amount_cents` come back as text and are converted with `BigInt(r.cents)` before any
  comparison, as `postedCandidates` does (`CORE/import/dedupe.ts:94-97`, `:105`; also `transfers.ts:272-273`,
  `undo-deps.ts:28-29`). Raw, a `date` can come back as a JS `Date` and an int8 as a number or a bigint depending on
  the driver (`CORE/db/postgres.ts:22-31` installs parsers on the pg driver only), so the comparisons would match on
  one driver and not the other.

  Then apply the amount and same-date rule in TypeScript, **per row of this batch, before keying**: for each row with
  a `bankRef`, keep the hits with the same `bank_ref`, the same `date` string and the same cents; if several remain
  (the same transaction in a posted and a staged earlier batch), prefer the posted one. Key the result by this
  batch's row id. Feed hits into the greedy one-to-one assignment ahead of the
  fuzzy pairs, the same way `byBankId` does, so one earlier row is never matched twice.
  - A duplicate records `duplicateOfBankTransactionId` for a posted hit and `duplicateOfImportRowId` for a staged hit,
    through the keys above (`:282-291`). A held row keeps `held` (`:288-291`).
  - `fitidAmountWarnings` runs the same query (same casts, same "earlier" bound) and, per row, keeps the hits with
    the same `bank_ref` and date but different cents; one warning per such row. It writes nothing.
  - `import_rows.bank_ref` has no index. Volumes per account are small; note it in the outcome doc's backlog rather
    than adding a migration.
- [ ] **Step 4: Pass;** run the whole core suite plus `test:pg`.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/dedupe.ts packages/books-core/src/import/review.ts packages/books-core/test/dedupe.test.ts packages/books-core/test/import-batch.test.ts`

  ```
  feat(core): skip transactions a bank's file already brought in

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 9: Server: sniff, accept and route OFX uploads

**Files:**
- Modify:
  - `SRV/upload.ts`:
    - `UPLOAD_TYPES` (`:5-15`) gains `"application/x-ofx"`, `"application/vnd.intu.qbo"` and
      `"application/vnd.intu.qfx"`. `rawUpload` parses only these types (`:24-25`), so without them a client sending a
      bank file under its own type gets no Buffer body and the "Send the file itself" 415 (`:108-111`). The books-ui
      client rewrites the type to `text/csv` (`UI/api/client.ts:242-254`), so only other callers (curl, a future
      hosted client) are affected;
    - `SniffedType` (`:37-44`) gains `"application/x-ofx"` and `"text/html"`;
    - `sniffMediaType` (`:58-65`) calls `sniffStatementText` before the text fallback at `:64`;
    - `EXTENSIONS` (`:68-76`): `ofx` and `html`;
    - the words at `:110`.
  - `SRV/routes/imports.ts`:
    - In the `statementFile` area (`:55-66`), add `statementReader(db, companyId, sourceAccountId, mediaType):
      Extract`, which returns `localPdfExtract`, `ofxExtractor(db, companyId, sourceAccountId)` or
      `csvExtractor(db, companyId, sourceAccountId)`. No `actor`: the extractors write nothing (R6). Line 73 then
      makes one call to it.
    - The checks inside `statementFile`, in this order:
      1. sniffed `text/html` → the web-page 415 (R2), whatever the name;
      2. anything other than `application/pdf`, `text/csv` or `application/x-ofx` → the generic 415 (`:58-59`, new
         words below);
      3. sniffed `text/csv` with a `.qbo`/`.qfx`/`.ofx` name → the bank-file-name 415 below. This name check applies
         **only to `text/csv`**, the same scope as today's `.pdf` check (`:62`): a real PDF named `jan.qbo` goes
         through as a PDF;
      4. sniffed `text/csv` named `.pdf` → the existing 415 (`:62-63`), unchanged.

      OFX bytes named `.pdf` or `.csv` are accepted as OFX (R2: content decides; `formatOf` records `ofx`).
    - Keep the edit to these lines; H2a changes the surrounding route lines.
- Test: `SRV-T/imports.test.ts`, next to the 415 cases (`:213-245`).

- [ ] **Step 1: Write the failing tests** (the harness's `upload` and `uploadTo`, `SRV-T/imports.test.ts:96-113`).
  - **Imports:** `renderOfx` is not exported from `@maslow/books-core` (Task 6), so import it by relative path, as
    the file already does for the other synth modules (`SRV-T/imports.test.ts:4-6`):
    `import { renderOfx } from "../../../../packages/books-core/src/synth/ofx.ts";`.
  - **A 1.x `.qbo` on a checking account:**
    - The bytes come from `renderOfx`, sent with `type: "text/csv"`, which is what the client sends.
    - Expect 201, then `GET …/imports/:id` gives `batch.format "ofx"`, `batch.extractor "ofx"`, rows as strings, and
      the period.
    - Re-upload gives 200 with `sameFile`.
  - **A 2.x `.qfx` with a BOM:** 201, `format "ofx"`.
  - **A bank file sent under its own type:** the same `.qbo` bytes with `type: "application/vnd.intu.qbo"` (and once
    with `"application/x-ofx"`): 201, `format "ofx"`, never "Send the file itself".
  - **An HTML page named `statement.qbo`:** 415, with the web-page message (not the bank-file-name message).
  - **A CSV named `jan.qfx`:** 415, "This file is named like your bank's QuickBooks file but isn't one. Download it
    again, or choose the CSV."
  - **A UTF-16 (BOM) OFX file named `jan.qbo`:** 415 with the same bank-file-name words, never the CSV mapping step
    (R19, pinned on purpose).
  - **OFX bytes named `jan.csv`:** accepted as OFX (R2).
  - **OFX bytes named `statement.pdf`:** accepted, `batch.format "ofx"`, and the review has no AI offer.
  - **A real PDF named `jan.qbo`:** accepted as a PDF (`format "pdf"`, extractor `pdfLocal`).
  - **A card file under the bank account:** the batch is staged as a parse failure (`unrecognized`) with the "credit
    card file" words, and `canPost` is false.
  - **Receipts:** an OFX upload to the receipts route is still 415 (`SRV/routes/receipts.ts:30-36`). An empty body on
    the receipts route gets "Send the file itself", with no mention of statements, CSV or QuickBooks
    (`uploadedBytes` is shared: `SRV/routes/receipts.ts:21`).
  - **Unchanged 415s:** the existing words for a PNG and for UTF-16 are the same as before, or updated in this task if
    they name "CSV or PDF".
- [ ] **Step 2: Fail.** Run: `npm test -w @maslow/books-local -- server/test/imports.test.ts`.
- [ ] **Step 3: Implement.** The new 415 words:
  - **`:59`:** "Statements are brought in from your bank's QuickBooks or Quicken file (.qbo, .qfx, .ofx), a CSV or a
    PDF".
  - **`upload.ts:110`:** "Send the file itself". It stays neutral because the receipts route shares `uploadedBytes`
    (`SRV/routes/receipts.ts:21`); today's "as a CSV or PDF" is already wrong there.
  - **A bank-file name on other bytes:** "This file is named like your bank's QuickBooks file but isn't one. Download
    it again, or choose the CSV."

  No new error class is needed (`ImportBatchError` already maps to 409, `SRV/errors.ts:285`). If one is added anyway,
  it gets an `on(...)` line there and a case in `SRV-T/errors.test.ts`.
- [ ] **Step 4: Pass;** run `npm test -w @maslow/books-local` (expect about 431 + new; take the baseline from `main`
  again if H2a merged first, Task 15 Step 6) and `npm run typecheck`.
- [ ] **Step 5: Commit.** `git add apps/books-local/server/upload.ts apps/books-local/server/routes/imports.ts apps/books-local/server/test/imports.test.ts apps/books-local/server/test/receipts.test.ts` (the receipts empty-body case goes in `receipts.test.ts`)

  ```
  feat(local): accept a bank's QuickBooks file on the import upload

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 10: UI: accept the files, the words, the glossary

**Files:**
- Modify:
  - `UI/screens/imports/useUpload.ts:16-18, 21, 36`: `ACCEPTED = ".qbo,.qfx,.ofx,.csv,.pdf"` (`:17`);
    `isStatement = /\.(qbo|qfx|ofx|csv|pdf)$/i` (`:18`); the error text (`:36`); and the two doc comments that still
    say "CSV and PDF" / "CSV or PDF" (`:16` and `:21`).
  - `UI/screens/imports/UploadStep.tsx:80` (the label) and `:84` (the hint), plus the new `HelpTerm`. The "Or drop
    them here…" hint at `:86` is unchanged.
  - `UI/screens/imports/ImportChooser.tsx:15-16`.
  - `UI/screens/onboarding/StepBringData.tsx:109, 116`.
  - `UI/screens/imports/ReviewScreen.tsx:58-63`: the `ReadProblem` words for `unrecognized` and `unreadable` get a
    format branch. For OFX, show `parse.message` (the reader's own plain message), never "this PDF".
  - `UI/screens/imports/ReviewScreen.tsx:72-97` (`SkippedLines`) and `:147` (where blocker texts are joined): for
    `review.batch.format === "ofx"` (available, as at `:181`), the `mustAcknowledge` panel gets its own title and
    intro, and `UNACKNOWLEDGED_SKIPS` its own sentence. `BLOCKER_TEXT` stays keyed by blocker; the OFX sentence is a
    branch at `:147`. The account check (R5) and correction lines (R13) are not "skipped lines".
  - `UI/help/glossary.ts`: a new entry.
  - `UI/api/client.ts:242-254`: **do not change** (the extensions fall back to `text/csv`, and the server sniffs). Add a
    comment only if the reviewer asks.
- Tests (same task, so nothing is left broken):
  - `UI-T/imports.test.tsx:148, 154, 174-175, 176-180` (the old hint, asserted word for word), `359`;
  - `UI-T/fixtures/owner-pages.ts` (a new OFX review page, below);
  - `E2E/setup.ts:101`;
  - `E2E/onboarding.spec.ts:55, 75`.

**Exact words (plain first, the accounting term underneath):**
- **Chooser:**
  - "**Bank account statement** — checking, savings or cash (your bank's QuickBooks file, CSV or PDF)"
  - "**Credit card statement** (your card's QuickBooks file, CSV or PDF)"
- **Upload label:** "Choose statement files (QuickBooks file, CSV or PDF)".
- **Upload hint:** "Your bank's QuickBooks or Quicken download (.qbo, .qfx, .ofx) works best: it carries the bank's
  own id for each transaction, so a second download is matched against the first. A CSV works too. PDF statements can
  be read, but check them more carefully."
- **Onboarding:**
  - "QuickBooks, CSV or PDF statements from checking, savings or cash accounts."
  - "QuickBooks, CSV or PDF statements from your business credit cards."
- **Client error:** "Only your bank's QuickBooks file (.qbo, .qfx, .ofx), CSV or PDF statements can be brought in here".
- **The acknowledge panel, for a bank's QuickBooks file only** (CSV and PDF keep "Skipped lines"):
  - title: "Check this file";
  - intro: "Your bank's file needs a look before it is added. Check each point below.";
  - blocker sentence: "Check the points about this file, then acknowledge them.";
  - the button stays "Acknowledge".
- **Glossary entry** (placed after `sync`, `glossary.ts:195`):
  `{ id: "bank-file", term: "Bank's QuickBooks file", meaning: "The download your bank offers for QuickBooks or Quicken (.qbo, .qfx or .ofx), with the bank's own id for each transaction", cpaWord: "OFX / Web Connect file" }`.
  One phrase with no final period, like every other meaning (`glossary.ts:192-196`). No `retired` list. Help renders
  the new entry.
- **The `?` popover on the upload hint:** in `UploadStep.tsx` (the hint at `:84`), put
  `<HelpTerm id="bank-file" />` (`UI/components/HelpTerm.tsx:13`, already used at `ReviewScreen.tsx:347`) right after
  the words "QuickBooks or Quicken download (.qbo, .qfx, .ofx)". Not `Term` (`UI/components/coach/Term.tsx:2`): that
  is a plain `<span>` for the accounting name, with no `id` and no popover.

- [ ] **Step 1: Update and write the failing tests.**
  - In `imports.test.tsx`:
    - the `accept` value;
    - the new label;
    - the new hint words (`:176-180` asserts the old hint text word for word);
    - the chooser button names;
    - a `.qbo` file passes `isStatement` and a `.txt` is refused with the new words;
    - a review of an `ofx` batch with `parse.reason "unrecognized"` shows the reader's message and not "PDF";
    - an `ofx` batch shows no "Change columns";
    - an `ofx` batch with a `mustAcknowledge` line shows the "Check this file" panel with that line, the new blocker
      sentence, and no "Skipped lines"; a `csv` batch with one still shows "Skipped lines";
    - the upload step's `?` button beside the bank-file words opens a popover showing "Bank's QuickBooks file".
  - Update `setup.ts:101` and `onboarding.spec.ts:55, 75` to the new label.
  - **The plain-words guard must see the new words.** `plain-words.test.tsx` renders the owner pages in
    `UI-T/fixtures/owner-pages.ts`; the import entries (`:578-581`, `importChooser` at `:583`) cover the chooser and
    a review whose batch is `format: "csv"` (`:619-625`). So:
    - add an owner-pages entry for the review of an `ofx` batch with one `mustAcknowledge` line, and one whose
      `parse.reason` is `"unrecognized"` with a reader message, so the "Check this file" title, intro and blocker
      sentence and the OFX `ReadProblem` branch are scanned;
    - the upload step is reached only by clicking a chooser button, and an owner page is a path plus its ready text,
      so it can't be an owner page. Scan it in `imports.test.tsx` instead: after opening the upload step, run
      `findRetiredWords` over the container's text and expect none;
    - in both places, also assert that the text has no bare `/\bOFX\b/i` once bracketed text (`(…)`) is removed
      (Task 11 Step 3b's rule). Scope this check to the import pages, never Help: the glossary's accountant word
      "OFX / Web Connect file" is meant to say "OFX".
- [ ] **Step 2: Fail.** Run: `npm test -w @maslow/books-ui -- test/imports.test.tsx`.
- [ ] **Step 3: Implement** the words exactly as above.
- [ ] **Step 4: Pass:** `npm test -w @maslow/books-ui` (expect about 1101 + new; TZ is pinned by the script) and
  `npm run typecheck`. Then make sure no old label is left anywhere:
  `grep -rnE "CSV or PDF|CSV and PDF|A CSV from your bank|Only CSV and PDF" apps/books-local/e2e packages/books-ui/test packages/books-ui/src apps/books-local/server`.
  Expected: no hit that is an old label or chooser name; the findings' line list may be incomplete. This task does not
  run e2e: **Task 13 is the first e2e run**, and it re-runs `onboarding.spec.ts`, which covers these label edits.
- [ ] **Step 5: Commit.** `git add packages/books-ui/src/screens/imports/useUpload.ts packages/books-ui/src/screens/imports/UploadStep.tsx packages/books-ui/src/screens/imports/ImportChooser.tsx packages/books-ui/src/screens/onboarding/StepBringData.tsx packages/books-ui/src/screens/imports/ReviewScreen.tsx packages/books-ui/src/help/glossary.ts packages/books-ui/test/imports.test.tsx packages/books-ui/test/fixtures/owner-pages.ts apps/books-local/e2e/setup.ts apps/books-local/e2e/onboarding.spec.ts`

  ```
  feat(ui): offer the bank's QuickBooks file on the import screen

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 11: Core plain-words guard covers the OFX reader's messages

**Files:**
- Modify: `CORE-T/plain-words-core.test.ts`. Add `"ofx"` to `Source` (`:33`); add a case that calls every builder
  exported from `CORE/import/ofx/messages.ts` with sample arguments, and runs `readOfx` over the quirk fixtures to
  collect each `reason`, `warnings` and `mustAcknowledge` string.

- [ ] **Step 1: Write the test.** `it("the bank-file reader's words are plain")` runs `expectPlain("ofx", texts)` with
  the empty allowlist (`CORE_STILL_TO_FIX`, `:39`; ruling R8 of Wave 2: never add entries).
- [ ] **Step 2: Run.** Run: `npm test -w @maslow/books-core -- test/plain-words-core.test.ts`. Expected: PASS if Tasks
  5, 7a and 7b kept to the words; otherwise fix the words in `messages.ts` (never the allowlist).
- [ ] **Step 3: Also guard the server's 415 words.** Add a check in `SRV-T/imports.test.ts` that runs
  `findRetiredWords` over the 415 messages from Task 9. Import it by relative path, as core's guard does
  (`CORE-T/plain-words-core.test.ts:7`; `UI/help/retired.ts:1-2` is plain TypeScript for that reason), not from
  `@maslow/books-ui`, whose index also pulls in React screens (`UI/index.ts:84`):
  `import { findRetiredWords } from "../../../../packages/books-ui/src/help/retired.ts";`.
- [ ] **Step 3b: A bare "OFX".** `findRetiredWords` can't catch it ("ofx" is neither a glossary `retired` word nor in
  `RETIRED_WITHOUT_ENTRY`, `UI/help/retired.ts:9-26`). In both tests above, also assert that no collected string
  matches `/\bOFX\b/i` once bracketed text (`(…)`) is removed. The file extensions `.ofx` sit in brackets in every
  message, so they pass. The UI's import pages get the same check in Task 10.
- [ ] **Step 4:** Run `npm test -w @maslow/books-core && npm test -w @maslow/books-local`.
- [ ] **Step 5: Commit.** `git add packages/books-core/test/plain-words-core.test.ts apps/books-local/server/test/imports.test.ts` (plus `messages.ts` if the words changed)

  ```
  test(core): keep the bank-file reader's words plain

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 12: Remembered accounts and undo: an end-to-end core scenario

**Files:**
- Test: `CORE-T/ofx-import.test.ts`, a scenario test through `stageStatement`, `review`, `post` and `undo` with a
  `FileStore` from the test helpers. Confirm which helper `CORE-T/import.test.ts` uses for the store.

- [ ] **Step 1: Write the scenario.**
  1. **January `.qbo` on Checking.**
     - Review: the acknowledge line, then a tie-out "Off by" because the books are empty.
     - Type the beginning with `setBalances` (`CORE/import/edits.ts:91-117`). Confirm that it keeps the file's ending
       and sets `balanceSource "user"`.
     - The tie-out passes. `setBalances` changes only the batch, and posting never creates an opening
       (`CORE/import/post.ts:75-95`), so apply the review's `startingBalanceFix` (`CORE/import/review.ts:385-398`):
       `updateSourceAccount(db, companyId, checkingId, {openingBalance: {date: fix.date, amountCents:
       fix.amountCents}}, actor)`. Assert only that the fix is offered, `fix.date < periodStart`, and
       `fix.amountCents` equals January's beginning (the exact date comes from `newStartDate`,
       `CORE/accounts/starting-balance.ts:177`, and may be earlier than the day before). Acknowledge, then post.
  2. **The same bytes again:** `sameFile: "posted"` and no new batch.
  3. **A Feb download that overlaps Jan's last 5 days:**
     - render it with `fitidStyle: "stable"` (as January) and a `describe` that changes every description (Task 6),
       so the 5 overlapping rows can only match January's by FITID, not by fingerprint;
     - the 5 rows are `duplicate`, each with `duplicateOfBankTransactionId` set (FITID dedupe ran; the `sameFile` path
       at `CORE/import/stage.ts:322-323` is not taken, because the bytes differ);
     - the beginning comes from the books (the starting balance plus January's rows before Feb's period start);
     - ties out (without the step-1 fix it would be "Off by" January's beginning);
     - no acknowledge line (confirmed);
     - post.
  4. **The Jan file under Savings:** `unrecognized`, naming Checking, staged as a parse failure. Discard that refused
     batch (R5: otherwise the same bytes return it as `sameFile: "waiting"`).
  5. **Undo Feb, then Jan:**
     - the Jan file under Savings is now accepted with the acknowledge line;
     - discard it.
  6. **Reconciliation:** the posted Jan batch appears in reconciliation's statement list as a `'file'` statement with
     Jan's period end and ending (`CORE/reconcile/statements.ts:65-95`).
- [ ] **Step 2: Run.** Run: `npm test -w @maslow/books-core -- test/ofx-import.test.ts`. Fix only scenario wiring here;
  a behaviour bug goes back to its task's owner and is fixed with a test in that task's file.
- [ ] **Step 3:** Run `npm test -w @maslow/books-core && npm run test:pg -w @maslow/books-core`.
- [ ] **Step 4: Commit.** `git add packages/books-core/test/ofx-import.test.ts`

  ```
  test(core): bring in, repeat and undo a bank's QuickBooks file

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 13: e2e: upload a `.qbo` through the import screen

**Files:**
- Modify: `E2E/synth-files.ts`. Import `renderOfx` from `../../../packages/books-core/src/synth/ofx.ts` (Task 6; no
  `index.ts` export). Add `checkingQbo: UploadFile` to `StatementFiles` (`:47-85`): January checking through
  `renderOfx(jan, {version:"1", crlf:true, acctId:"000012345678"})`, named `everyday-checking-2026-01.qbo`, with
  `mimeType` `"application/vnd.intu.qbo"`. The client resets the type by extension (`UI/api/client.ts:264`).
- Modify: `E2E/onboarding.spec.ts` (tests 1–4 are the statement imports; test 2, "dedupe", `:134-152`, is the model)
  **or** `E2E/workflows.spec.ts`. Confirm in this task which one already owns the upload-then-re-upload pattern, and
  put the test there.

- [ ] **Step 1: Write the test** `"5. a bank's QuickBooks file (.qbo) is brought in once"`:
  1. Set up with `createBooks(page.request, null)` (`E2E/setup.ts:26-43`): no starting balances and no January import.
     Not `booksWithChecking` (`E2E/onboarding.spec.ts:125-132`): it opens the account at the truth's beginning and
     posts January's CSV, so the beginning would already match and every row would be a fingerprint duplicate.
  2. Set the checking account's last 4 through the API: `PUT /api/companies/{companyId}/source-accounts/{checkingId}`
     with `{ last4: "5678" }` (`SRV/routes/source-accounts.ts:27-30`, `sourceAccountUpdateBody` in
     `SRV/schemas.ts:139-145`). `createBooks` can't set it.
  3. `page.goto("/")`, `chooseStatement` ("Bank account statement") → upload `checkingQbo`.
  4. The review shows the "Check this file" panel with the account line; acknowledge it.
  5. The tie-out shows "Off by" (no starting balance, so the books' beginning is 0.00). Type the beginning balance
     from `truth.checking.beginningCents` in the tie-out panel (`UI/screens/imports/TieOutPanel.tsx:66+`).
  6. The review shows "Matches your statement". `postImport`.
  7. Re-upload the same file → "Already added on …".
  8. Help shows "Bank's QuickBooks file".

  The CSV-then-`.qbo` overlap (every row a duplicate) is a different test. Add it only if wanted, as a separate test
  that expects duplicates.
- [ ] **Step 2: Run from a copy** (the e2e fails from a worktree path with a dot-folder; copy anyway, as the recipe
  says). With the Bash sandbox off:

  ```sh
  rsync -a --delete --exclude .data --exclude .env --exclude '.env.*' $HOME/Documents/maslow-books-wt/ofx-import/ $HOME/ofx-import-e2e/
  cd $HOME/ofx-import-e2e && npm run e2e -- onboarding.spec.ts
  ```

  Expected: all pass on ports 5199+. Then run the whole e2e suite there: `npm run e2e`. Expected: about 127 + 1. A
  timeout counts only if it also fails when re-run alone (R10/R11). Delete `$HOME/ofx-import-e2e` afterwards. Never
  point rsync at a worktree as its destination.
- [ ] **Step 3: Commit** (from the worktree). `git add apps/books-local/e2e/synth-files.ts apps/books-local/e2e/onboarding.spec.ts` (or `workflows.spec.ts`)

  ```
  test(e2e): bring in a bank's QuickBooks file through the import screen

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 14: Docs

**Files:**
- Modify:
  - `README.md`, "Import statements" (`:58-70`, the "OFX/QFX are not supported yet" line at about `:66`). Add: "Your
    bank's QuickBooks or Quicken file (.qbo, .qfx, .ofx), read on this Mac, with the bank's own ids so a second
    download is matched against the first. The file's ending balance is used when its date matches the statement's
    end, and the beginning balance then comes from your books; otherwise you type both, as for a CSV without
    balances." Also extend the Dedupe bullet.
  - `docs/project-history.md`: a Timeline line, a "What each milestone gave the owner" line, and a "Test suite growth"
    row (`:105-117`, `| OFX import | core | ui | local | e2e |`) for the OFX import. Task 15 Step 5 fills in the counts
    and the PR number. The merge commit and merge date don't exist until the owner says "merge", so they go in a small
    follow-up docs commit right after the merge (Task 15 Step 7).
  - `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md:31`: in the H5 row, "OFX/QFX importer" becomes
    "OFX importer: already in `books-core` (2026-12 local plan); H5 only checks it on the hosted upload path".
  - `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md:26` and `:208`: "a new OFX/QFX importer" becomes
    "the OFX importer (`.qbo`, `.qfx`, `.ofx`), built in `books-core` by the local plan".
  - `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`: one line under the §4 heading
    (`:119`): "Corrected by the plan `2026-12-19-bank-file-import-ofx.md`, rulings R4, R5, R8, R10 and R17; the plan
    wins where they differ."
  - `CLAUDE.md`: no change here; Task 15 Step 5 updates its typical-counts line.
- Create: `docs/superpowers/plans/2026-12-19-bank-file-import-ofx-outcome.md` as a placeholder. It has the headings
  `## What shipped`, `## Rulings` (R1–R20 copied from this plan, plus any added during the build as R21+),
  `## Owner steps`, `## How to walk through it on a copy`, `## Backlog` and `## Test counts`. The backlog is seeded
  with:
  - the pre-upload peek;
  - "Forget this file's account";
  - an index on `import_rows.bank_ref`;
  - whether a Mercury `.qbo` FITID equals the Mercury API id;
  - checking `DTASOF` habits of real banks;
  - which real banks hit `startsMidDay` (GMT-written local midnight, or bounds stamped with the download time; R20),
    so their owners type both balances on every file;
  - reading UTF-16 bank files (R19);
  - an owner-confirmed "The signs are reversed: flip them" action for card files (R10; today the owner discards the
    file and uses the CSV);
  - letting a refused bank file be read again without "Discard this try" (R5).

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** Run `npx biome check packages apps scripts biome.json package.json` (docs aren't linted, but the
  task must leave it green).
- [ ] **Step 3: Commit.** `git add README.md docs/project-history.md docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md docs/superpowers/plans/2026-12-19-bank-file-import-ofx-outcome.md`

  ```
  docs: record the bank-file importer and point hosted H5 at it

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 15: Close: full checks, walkthrough on a copy, outcome doc, owner steps, PR

- [ ] **Step 1: Full checks.** Run: `npm test && npm run typecheck && npx biome check packages apps scripts
  biome.json package.json && npm run test:pg -w @maslow/books-core`. Record the counts per suite (core, ui, local)
  against the baseline: core 1400 (+2 skipped), ui 1101, local 431 (`main` today; re-take it from `main` if H2a landed
  first, Step 6). Run e2e from a copy as in Task 13 and record its
  count.
- [ ] **Step 2: Final whole-branch review** (a reviewer subagent over `git diff main...feature/ofx-import`), focused on
  the Review Focus list. Fix its findings with tests.
- [ ] **Step 3: Owner step: walkthrough on a copy.** Agents never copy `.data`.
  1. The owner copies the books. Until the cutover, the owner's real books are in the CodeVault copy (CLAUDE.md), not
     in the clone or a worktree. A live data folder holds `books.db/.books.lock` with the running app's PID, and the
     copy would then refuse to open (`CORE/db/client.ts:29-40, 131-160`). So, as in the Coach 3 recipe
     (`docs/superpowers/plans/2026-11-28-coach-phase-3-outcome.md:166-168`):
     1. stop the app by its PID;
     2. `cp -R /Users/kesh/Documents/CodeVault/maslow-books/.data "$HOME/ofx-walkthrough-data"`;
     3. restart the owner's app.
  2. **The owner** starts the branch build against that copy on port **5191**, never 5180. `npm start` is "owner
     only" in `CLAUDE.md:70`, and the Coach 3 recipe cited below is written as owner steps, so the agent prepares the
     rsync copy and hands the owner the guarded command below; it does not run it. (If the owner, at that time, tells
     the agent to start it, that is a one-time OK for this walkthrough, not a standing rule.) Use the env-var recipe
     from the latest outcome doc's walkthrough section
     (`docs/superpowers/plans/2026-11-28-coach-phase-3-outcome.md:151-165`): run from an rsync copy of the branch
     (Task 13's recipe, destination `$HOME/ofx-walkthrough-copy`), with
     `BOOKS_DATA_DIR="$HOME/ofx-walkthrough-data/books.db"`, `BOOKS_FILES_DIR="$HOME/ofx-walkthrough-data/files"`,
     `BOOKS_PORT=5191`, `BOOKS_SECRET_STORE=memory`, `BOOKS_MERCURY_SCHEDULER=off`,
     `BOOKS_MERCURY_ENV_FILE="$HOME/ofx-walkthrough-data/no-env-file.env"`,
     `BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1`, `BOOKS_AI_PROVIDERS=fake`, then `npm start`. With these
     variables set it serves the copy, not the owner's `.data`. Unset, `main.ts` falls back to port 5180
     (`SRV/main.ts:25, 63`) and the default data folder (`:138`), so the command first refuses to start when either
     is unset. The Coach 3 recipe sets the variables inline as a prefix to `npm start`; a shell guard can't see
     those, so here they are **exported** first. The guard checks all three paths together: the port, the data folder
     and the files folder (`BOOKS_FILES_DIR` falls back to the copy's own `.data/files` when unset,
     `SRV/app.ts:72`, which is harmless in an rsync copy, but the guard makes it explicit). Run all of it as **one**
     command in one terminal, and note the server's PID to stop it later:

     ```sh
     cd "$HOME/ofx-walkthrough-copy"
     export BOOKS_PORT=5191 \
       BOOKS_DATA_DIR="$HOME/ofx-walkthrough-data/books.db" \
       BOOKS_FILES_DIR="$HOME/ofx-walkthrough-data/files" \
       BOOKS_SECRET_STORE=memory BOOKS_MERCURY_SCHEDULER=off \
       BOOKS_MERCURY_ENV_FILE="$HOME/ofx-walkthrough-data/no-env-file.env" \
       BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 BOOKS_AI_PROVIDERS=fake
     [ "$BOOKS_PORT" = 5191 ] && [ -n "$BOOKS_DATA_DIR" ] && [ "$BOOKS_DATA_DIR" != "${BOOKS_DATA_DIR#$HOME/ofx-walkthrough-data/}" ] && [ -n "$BOOKS_FILES_DIR" ] && [ "$BOOKS_FILES_DIR" != "${BOOKS_FILES_DIR#$HOME/ofx-walkthrough-data/}" ] || { echo "refusing: set BOOKS_PORT=5191, BOOKS_DATA_DIR and BOOKS_FILES_DIR to the copy"; exit 1; }
     npm start
     ```

     Never drop the guard to "fix" a refusal; fix the exports.
  3. The agent writes the made-up file, from the rsync copy:
     `mkdir -p "$HOME/ofx-walkthrough-files" && node -e 'import("./apps/books-local/e2e/synth-files.ts").then(async (m) => { const f = await m.statementFiles(); await require("node:fs/promises").writeFile(process.env.HOME + "/ofx-walkthrough-files/" + f.checkingQbo.name, f.checkingQbo.buffer); })'`
     (Node ≥ 24.2 runs `.ts` directly; `statementFiles()` takes no arguments, `E2E/synth-files.ts:60`).
     The owner brings in `$HOME/ofx-walkthrough-files/everyday-checking-2026-01.qbo` into a new test account on the
     copy.
  4. The owner checks the words, the "Check this file" panel, the tie-out, Add, the re-upload, Undo and Help. On this
     first import, after typing the beginning, the owner applies the starting-balance fix the review offers (R4);
     otherwise a later file for that account shows "Off by".
  5. The owner stops the server by its PID (or the agent does, if it started it with the owner's one-time OK).
- [ ] **Step 4: Owner step: a real Mercury `.qbo` on a COPY** (spec §7; needs the owner's consent). Agents never
  download it or see the account numbers.
  1. In Mercury, the owner downloads one closed month for one account as a QuickBooks (`.qbo`) file.
  2. On the **copy** from Step 3 (never `.data`), the owner brings it in under a **test account that does not sync
     from Mercury**, or one whose Mercury mapping is "Don't sync" on the copy. In a synced account, most rows would be
     duplicates or probable duplicates, and Mercury's own statement wins in reconciliation
     (`CORE/reconcile/statements.ts:66-67`).
  3. The owner compares the result with the same month from the sync: the row count, the money in and out, and the
     ending balance.
  4. The owner pastes back these summary lines: the period, the row count, the totals, whether `LEDGERBAL` was used,
     any warning shown, and whether a FITID looks like a Mercury transaction id. Never the file or the account numbers.
  5. The agent records the result in the outcome doc. A FITID equal to the Mercury id goes to the backlog as "match OFX
     rows to synced rows by id".
- [ ] **Step 5: Outcome doc.**
  - Fill in `2026-12-19-bank-file-import-ofx-outcome.md`:
    - what shipped;
    - every ruling (R1–R20 plus R21+ from the build, each with why);
    - the owner-step results;
    - the walkthrough recipe;
    - the backlog;
    - the test counts.
  - Fill in the project-history lines and the "Test suite growth" row with Step 1's counts, and the PR number once
    Step 6 opens it (the merge commit and date come in Step 7). In the same table (`docs/project-history.md:105-118`):
    - add the missing H1 row before the OFX row: `| Hosted H1 | 1400 | 1101 | 431 | 127 (11-30) |`, so the core count
      doesn't jump from 1381 unexplained;
    - change "The core count always has one skip" to two skips: the real-export parity test and the
      two-migrations-at-once test in `migrate.test.ts`, which needs a real Postgres server (CLAUDE.md's counts line).
  - Update `CLAUDE.md`'s "Typical green counts" line (`CLAUDE.md:89-92`) to Step 1's counts and today's date, keeping
    the two-skips sentence.
  - Update the hosted H5 line if the owner step changed anything.
  - `git add docs/superpowers/plans/2026-12-19-bank-file-import-ofx-outcome.md docs/project-history.md CLAUDE.md`

    ```
    docs: outcome of the bank-file importer

    Authored-By: Rakesh David <rakesh@maslow.ai>
    ```
- [ ] **Step 6: PR.**
  - Push `feature/ofx-import` and open a PR with `gh pr create`. The PR body ends with "Generated with Claude Code by
    Maslow AI".
  - **Merging waits for the owner's OK** after the walkthrough.
  - After merge, H2a (`feature/hosted-h2a-identity`) rebases. `git diff main feature/hosted-h2a-identity` touches
    these files this plan also edits, so expect conflicts in any of them:
    - `SRV/routes/imports.ts` (near `statementReader`'s call);
    - `CORE/import/stage.ts`: H2a turns the end of `stageStatement` (`:337-345`) into a transaction that calls
      `loadWritableCompany` and re-checks `earlierBatchOf`, and changes its return to `{batchId, sameFile}`. Keep
      H2a's shape; `createBatch`'s `rememberOfxAccount` call (Task 7a) then runs inside that transaction, after the
      re-check, so no orphan profile is written on the "same file again" path;
    - `CORE/db/schema.ts`, `CORE/index.ts`, `CORE/import/csv/profiles.ts`;
    - `SRV-T/imports.test.ts`, `CORE-T/import-batch.test.ts`, `CORE-T/dedupe.test.ts`;
    - `CLAUDE.md`: both branches rewrite the "Typical green counts" line (`CLAUDE.md:89-92`; Step 5 here, and H2a's
      own counts, core 1419 +22 skipped, local 435). H2a also adds CI, race-test and "Writing a business's rows" lock
      rules to the commands section;
    - heads-up only: `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md`. H2a adds a §14 there;
      Task 14's edits at `:26` and `:208` don't overlap it.

    **Whichever branch lands second re-takes the count baselines from `main`** (the "about 1400", "431", "1101" and
    "127" figures in Tasks 7a, 9, 10, 13 and 15 Step 1) before writing counts into `CLAUDE.md`, the outcome doc and
    project history.

    H2a adds `loadWritableCompany(tx, …)` to `saveProfile` for its per-business write lock. `rememberOfxAccount` runs
    inside `createBatch`, which already calls `loadWritableCompany` first (`stage.ts:191`), so it is under the same
    guard. If H2a lands first, check after the rebase that `rememberOfxAccount` still runs after the per-business
    lock that H2a's `test/write-lock.test.ts` enforces (the transaction's first statement takes the lock), and that
    `write-lock.test.ts` passes with the new write. Write this list into the PR body as a rebase note.
- [ ] **Step 7: After the owner merges.** Fill the merge commit and merge date into the project-history Timeline line
  and the outcome doc, in a small follow-up docs commit on a `docs/` branch:

  ```
  docs: record the bank-file importer's merge

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```
