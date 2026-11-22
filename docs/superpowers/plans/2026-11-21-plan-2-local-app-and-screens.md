# Plan 2: Local App & Core Screens

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web app the owner runs on their Mac (`npm run dev`, opened in the browser) to work their books with Mercury Books-level UX. Screens: Home dashboard, Transactions (grid + side panel, categorize, split, review), Cleanup tasks (incl. prior-period corrections), Reports (Balance Sheet, P&L, Cash Flow, General Ledger, Trial Balance) with drill-down, Chart of accounts, Journal entries, Settings with the month-close checklist.

**Architecture:**
- **`packages/books-core`** (exists) gains the read/edit services the screens need.
- **`apps/books-local/server`** is a thin Express JSON API over books-core. It runs with Node type stripping, binds to 127.0.0.1, and holds the database lock.
- **`packages/books-ui`** holds every screen, component and data hook as React, with no routing or app wiring, so Maslow-HQ or a hosted app can mount the same screens later.
- **`apps/books-local/src`** is the Vite client that routes URLs to books-ui screens.

**Tech Stack:**
- Node ≥ 24.2, TypeScript strict
- Express 5, zod
- React 19, React Router 7 (library mode)
- TanStack Query 5, TanStack Table 8 + TanStack Virtual 3
- Recharts for the three dashboard charts
- Vite
- Tests: Vitest + Testing Library (jsdom); Playwright for end-to-end; Biome for lint and format

**Spec:** `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md`. Binding sections: §7 architecture, §11 screens, §12.5 workflows.

Also read:
- `docs/superpowers/plans/2026-11-21-plan-1-outcome.md`: what exists, and the carry-overs this plan resolves.
- `docs/mercury-books/research/00-live-app-walkthrough.md`: Mercury's layouts and interaction patterns.

**Out of scope (later plans):**
- Plan 3: Mercury API sync, CSV/OFX upload, the Accounts screen (connections, balances, last sync), Reconciliation screen, import history/undo, invoice sync and invoice editing.
- Plan 4: Rules screen, "make this a rule", vendor memory, AI suggestions, ⌘K search.
- Hosting, auth, Neon.

## Global Constraints

**Runtime and code**
- Node ≥ 24.2.
- Strict TypeScript, no `any`. Functions under ~50 lines.
- Biome lint/format must pass for every workspace. Extend `biome.json` includes to `apps/**` and `packages/books-ui/**`.
- books-core and server code use explicit `.ts` relative imports and run without a build step. books-ui and the client are bundled by Vite.

**Money**
- Money is `bigint` cents inside TypeScript.
- **In JSON, every cent amount is a string of an integer** (e.g. `"-123450"`), field names ending in `Cents`.
- The client never converts cents to `number` for arithmetic. Display goes through `formatCents` (`-1,234.50`; negatives with a leading minus, never by colour alone).

**Dates**
- Every date is an ISO `YYYY-MM-DD` UTC calendar date string.
- The client formats dates by string parsing only. It never uses `new Date("YYYY-MM-DD")` (local-time shifts). Display is `Mar 1, 2026` / `03/01/2026` in grids.

**Server**
- Listens on `127.0.0.1` only, port `5180` (env `BOOKS_PORT`).
- Data dir: env `BOOKS_DATA_DIR`, default `<maslow-books>/.data/books.db`.
- On `DatabaseLockedError` it exits with code 1 and prints a one-line message telling the user which process holds the lock.

**Companies**
- The app opens on the company named `Working books`. A header switcher offers `Mercury mirror`.
- When the mirror is selected, a persistent banner reads "Mercury mirror — read-only copy for comparison", and every write control is hidden or disabled.

**Locked periods**
- Entries dated ≤ the close date are read-only in the UI (`locked: true` from the API).
- The only action offered on a locked entry is "Post correcting entry".

**Maslow design system**
- Vendor the token CSS from `/Users/kesh/Documents/CodeVault/Maslow Design System/tokens/{colors,typography,spacing,fonts}.css` and its fonts (`assets/fonts/`) into `packages/books-ui/src/theme/maslow/`. Keep the files byte-identical and add a `SOURCE.md` naming the origin.
- App density layer in `theme/app.css`:
  - body text: Manrope 14px/20px; grid rows 36px; numbers `font-variant-numeric: tabular-nums` and right-aligned;
  - structural surfaces (panels, cards, tables) have **square corners**; controls `border-radius: 2px`;
  - hairline borders use `--border-hairline`;
  - primary buttons use `--action-button` / `--action-button-ink`; links use `--action-link`;
  - pink (`--action-signal`) only as a small signal (the active-nav indicator bar), never a fill;
  - focus: `outline: 2px solid var(--focus-ring); outline-offset: 2px`;
  - status always has a text label.
- **Accessibility:** every control is keyboard-operable and labelled. Side panels and dialogs trap focus, close on Esc and return focus to the trigger. One `h1` per screen.
- **Commits:** Conventional Commits; each commit message ends with `Authored-By: Rakesh David <rakesh@maslow.ai>`. Stage only `maslow-books/` paths; never `.data/`.
- **Tests never touch `.data/`.** Server, UI and e2e tests use temp data dirs seeded from `packages/books-core/test/fixtures/mercury-export-mini`.

## Review Focus

1. **Locked entries.** Opening a 2025 entry in the working books must show it read-only, with "Post correcting entry" as the only action. Any edit API call must return HTTP 409 `CLOSED_PERIOD`.
   *Pinned in:* Task 6 `server rejects edits to locked entries`, Task 8 `locked entry panel offers only correction`.
2. **Mirror selected.** No write control is visible. Write API calls return 409 `READ_ONLY_COMPANY`.
   *Pinned in:* Task 6 `mirror writes are refused`, Task 7 `mirror banner and disabled writes`.
3. **Timezone date shift.** A date `2026-03-01` must render as Mar 1 in any machine timezone.
   *Pinned in:* Task 7 `formatDate is timezone-proof`, with the books-ui test script running under `TZ=America/Los_Angeles`.
4. **Large exact amounts.** `"1234567890123456"` cents must render `12,345,678,901,234.56`; split totals must be checked in bigint.
   *Pinned in:* Task 7 `formatCents exact beyond 2^53`, Task 8 `split editor balances in bigint`.
5. **Unsaved staged edits.** Leaving the Transactions screen, switching company or closing the tab with pending edits must ask before discarding.
   *Pinned in:* Task 8 `pending edits block navigation`.

---

## File Structure

```
maslow-books/
├─ package.json                      workspaces ["packages/*","apps/*"]; scripts dev, start, test, typecheck, lint, e2e
├─ packages/books-core/src/
│  ├─ db/client.ts                   (modify) lock race fix
│  ├─ ledger/company.ts              (modify) seed earnings ledgers; listCompanies
│  ├─ ledger/upsert.ts               (modify) map structure-lock error → LedgerEditError LEDGER_LOCKED
│  ├─ ledger/chart-edit.ts           archiveLedger
│  ├─ ledger/edit.ts                 recategorizeEntry, setReviewStatus, updateManualEntry, deleteManualEntry
│  ├─ queries/transactions.ts        listTransactions
│  ├─ queries/entry.ts               getEntryDetail
│  ├─ queries/lines.ts               listLineEntries
│  ├─ queries/journal.ts             listJournalEntries
│  ├─ cleanup/lifecycle.ts           listTasks, setTaskStatus; detectors.ts refresh/auto-resolve
│  ├─ close/checklist.ts             closeChecklist, closeBooks
│  └─ dashboard/metrics.ts           dashboardMetrics
├─ packages/books-ui/
│  ├─ src/theme/{maslow/,app.css}
│  ├─ src/api/{client.ts,hooks.ts,types.ts}   typed fetch client + TanStack Query hooks
│  ├─ src/format/{money.ts,date.ts}
│  ├─ src/components/                AppShell, Nav, CompanySwitcher, PeriodPicker, SidePanel, Dialog, Tabs, Button, Badge, LedgerPicker, DataGrid, EmptyState, Toast
│  └─ src/screens/                   HomeScreen, TransactionsScreen (+ EntryPanel), TasksScreen (+ CorrectionDialog), ReportScreen, GeneralLedgerScreen, TrialBalanceScreen, ChartOfAccountsScreen, JournalEntriesScreen, SettingsScreen
└─ apps/books-local/
   ├─ server/{main.ts,app.ts,json.ts,errors.ts,routes/*.ts,test/*.test.ts}
   ├─ src/{main.tsx,routes.tsx}  index.html  vite.config.ts
   └─ e2e/*.spec.ts  playwright.config.ts
```

---

### Task 1: Engine carry-overs (lock race, earnings ledgers, typed ledger lock, company list)

**Files:** Modify `packages/books-core/src/db/client.ts`, `src/ledger/company.ts`, `src/ledger/upsert.ts`, `src/ledger/errors.ts`, `src/index.ts`, `README.md`. Tests: `test/db.test.ts`, `test/ledger.test.ts`, `test/import.test.ts`.

**Interfaces:**
- Produces:
  - `listCompanies(db): Promise<{ id: string; name: string; kind: 'working'|'mirror'; closeDate: string|null; booksStartDate: string }[]>`, ordered working first.
  - **Merge rule:** when an imported ledger carries a `required_purpose` that the company already holds on a seeded ledger (no Mercury external id, no lines), the importer adopts the seeded ledger, setting its external id and Mercury's fields, instead of inserting a second one.
  - `createCompany` now also inserts `80200 Retained Earnings` (`equity/retainedEarnings`, credit, `required_purpose='retainedEarnings'`, `is_required`) and `80300 Current Year Earnings` (`currentYearEarnings`), unless ledgers with those purposes already exist.
  - `class LedgerEditError extends Error { code: 'LEDGER_LOCKED'|'LEDGER_REQUIRED'|'LEDGER_HAS_CHILDREN'|'LEDGER_HAS_BALANCE' }`. `upsertLedgers` rethrows the structure-lock trigger's error as `LEDGER_LOCKED`.
  - Lock behaviour: a lock file with an empty or unparseable pid is treated as **held** (never taken over). A stale lock is taken over atomically: rename the stale file to a unique name, then retry `wx` once, and whoever wins the `wx` owns it. ENOENT while reading the holder → retry the open once. The `DatabaseLockedError` message includes the pid and the hint `If no books process is running, delete <dir>/.books.lock`.

- [ ] **Step 1: Write failing tests:**
  - `lock with empty pid is treated as held`
  - `two concurrent stale takeovers yield exactly one owner`: `Promise.all` of two `openDatabase` calls on a dir with a dead-pid lock; exactly one resolves and one rejects with `DatabaseLockedError`
  - `locked error explains how to clear a stuck lock` (message contains `.books.lock`)
  - `createCompany seeds earnings ledgers`: `balanceSheet` on a fresh company with one posted entry does not throw
  - `earnings ledgers are never duplicated`: mirror and working imports of the mini fixture (whose ledgers include 80200/80300 with `requiredLedgerPurpose`) into `createCompany` companies leave exactly one ledger with sort code 80200, one with 80300, and one per purpose `retainedEarnings`/`currentYearEarnings`; `balanceSheet` still works and Plan 1's import ledger-count and parity assertions pass unchanged
  - `listCompanies returns both companies after both imports`
  - `structure lock surfaces LEDGER_LOCKED`: re-type a ledger with closed-period lines via `upsertLedgers` → `LedgerEditError` with `code === 'LEDGER_LOCKED'`
- [ ] **Step 2:** `npm test -w packages/books-core` → the new tests FAIL.
- [ ] **Step 3:** Implement. Update the README "Data" section with the stuck-lock hint.
- [ ] **Step 4:** All books-core tests, `npm run typecheck` and `npm run lint` pass.
- [ ] **Step 5:** Commit `fix(core): race-free database lock, seeded earnings ledgers, typed ledger lock`.

### Task 2: Read queries for the screens

**Files:** Create `packages/books-core/src/queries/{transactions,entry,lines,journal}.ts` and `queries/index.ts`; export from `src/index.ts`. Test: `test/queries.test.ts` (working-import of the mini fixture).

**Interfaces:**
- Fixture facts (mini export; amounts in cents; E1 is manual, E2–E9 are bank-feed):
  E1 2025-01-01 opening balance Dr Checking 100000 / Cr Opening Balance RE · E2 2025-06-10 Checking +50000 Sales Revenue, unreviewed, method `ai` · E3 2025-07-05 Card −4025 Meals, card last-4 `0000`, autocat llmClassifier · E4 2025-08-01 Checking −30000 Credit Cards Payable · E5 2025-09-01 Checking −10000 Short Term Debt · E6 2026-01-15 Card −2000 Software and Subscriptions, reviewed · E7 2026-02-01 Checking −15000 Transfers Between Accounts, reviewed · E8 2026-02-10 Checking −750 Uncategorized Cash Outflow, unreviewed · E9 2026-03-01 Checking +25000 Owner Contributions, unreviewed. Review flags: the **working** import marks every entry dated ≤ the close date (2025-12-31) `reviewed` and every later entry `unreviewed` (so E6–E9 are unreviewed there); the **mirror** keeps Mercury's flags (E2, E8, E9 unreviewed). Stored `categorization_method` values are Mercury's (`ai`, `similarity`, `transferBetweenAccounts`, `uncategorized`); only Checking has `report_cash_flow`.
- Produces:
  - **`listTransactions`**
    - `type Badge = 'auto'|'rule'|'manual'|'matched'|'uncategorized'`. Derived per entry, first match wins:
      1. any non-bank line on a ledger whose `required_purpose` is `uncatInflow`/`uncatOutflow` → `uncategorized`;
      2. `creation_source='paymentApplication'` or method `matched` → `matched`;
      3. `journal_entries.categorization_method` `user` or `manual` → `manual`;
      4. an `autocat_results` row with `source='rule'` or method `rule`/`rules` → `rule`;
      5. otherwise → `auto`.
    - Real data (copy of `.data/books.db`): `categorization_method` is `null` (778 per company), `transferBetweenAccounts` (523) or `user` (1); `creation_source` is `transaction`, `paymentApplication` or `manual`; autocat methods are `transfersBetweenAccounts`, `llmClassifier`, `embedding`, `similarity` (all `source='mercury'`). Every value not listed in rules 1–4 maps to `auto`.
    - `type TransactionFilter = { tab?: 'all'|'bank'|'card'; review?: 'reviewed'|'unreviewed'; badges?: Badge[]; from?: string; to?: string; ledgerId?: string; sourceAccountId?: string; search?: string; minCents?: Cents; maxCents?: Cents; sort?: 'dateDesc'|'dateAsc'|'amountDesc'|'amountAsc'; limit?: number /*default 100, max 500*/; offset?: number }`
      - `search` is case-insensitive over description and counterparty.
      - `min`/`max` compare the absolute amount.
      - `ledgerId` matches any category line.
    - `amountCents` is the row's own bank line, debit-positive. That equals Mercury's `transaction.amount` for both bank and card (E3 card spend → `-4025n`; E2 deposit → `50000n`). It is never flipped to the ledger's natural side, so a full-amount split is always `−amountCents`.
    - `type TransactionRow = { bankTransactionId: string; entryId: string; date: string; sourceAccountId: string; sourceAccountName: string; sourceKind: 'bank'|'card'; description: string; counterparty: string|null; amountCents: Cents; categories: { ledgerId: string; ledgerName: string; ledgerCode: string; amountCents: Cents }[]; badge: Badge; reviewStatus: 'reviewed'|'unreviewed'; locked: boolean }`
      - **One row per bank transaction**, so an internal transfer with two bank sides shows twice, like Mercury.
      - `categories` = the entry's lines other than this row's own bank line, debit-positive.
      - `sourceKind='card'` when the source ledger's `financial_account_type='creditCard'`.
    - `listTransactions(db, companyId, filter): Promise<{ rows: TransactionRow[]; total: number }>`. Two SQL queries (page + count), parameterized.
  - **`getEntryDetail`**
    - `getEntryDetail(db, companyId, entryId): Promise<EntryDetail>`, where:
      ```
      EntryDetail = {
        entry: { id, date, at: string|null, description, creationSource, reviewStatus, badge: Badge|null,
                 isOpeningBalance, priorPeriodCorrection, correctsEntryId: string|null, locked: boolean },
        lines: { id, ledgerId, ledgerName, ledgerCode, amountCents: Cents, memo: string|null,
                 bankTransactionId: string|null, tags: string[] }[],
        bankTransactions: { id, sourceAccountName, amountCents: Cents, postedAt: string|null, description,
                            counterparty, merchantType, methodKind, cardLast4, teamMember, mercuryCategory, note }[],
        autocat: { source: string; method: string; confidence: number|null; ledgerName: string|null } | null,
        history: { at: string; actor: string; action: string; before: unknown; after: unknown }[]
      }
      ```
    - Throws `NotFoundError` (new, `code='NOT_FOUND'`) for an unknown id or another company's entry.
  - **`listLineEntries`**
    - `listLineEntries(db, companyId, { from: string; to: string; ledgerId?: string; includeDescendants?: boolean; limit?: number; offset?: number })` returns `{ rows, total, openingBalanceCents: Cents|null }`.
    - Each row: `{ lineId, entryId, date, ledgerId, ledgerName, ledgerCode, contraLedgerNames: string[], memo, description, counterparty, debitCents, creditCents, runningBalanceCents: Cents|null }`.
    - Ordered by date, then entry id.
    - When `ledgerId` is given: `openingBalanceCents` is the natural-side balance before `from`, and `runningBalanceCents` is natural side.
  - **`listJournalEntries`**
    - `listJournalEntries(db, companyId, { creationSources?: string[]; ledgerType?: 'asset'|'liability'|'equity'|'revenue'|'expense'; from?: string; to?: string; limit?: number; offset?: number })` returns `{ rows, total }`.
    - Each row: `{ entryId, date, createdAt, description, debitLedgerNames: string[], creditLedgerNames: string[], amountCents /* Σ debits */, creationSource, locked, priorPeriodCorrection }`.

- [ ] **Step 1: Write failing tests** against the working-imported mini fixture:
  - `listTransactions` default → 8 rows, total 8, newest first.
  - `tab:'card'` → 2 rows (E3, E6).
  - E8's row has `badge 'uncategorized'`.
  - E2's row has `badge 'auto'` and `amountCents 50000n`, with categories `[Sales Revenue -50000n]`.
  - Rows dated ≤ 2025-12-31 have `locked:true`.
  - `review:'unreviewed'` → 3 rows (E9, E8, E2).
  - `search:'BISTRO'` (case-insensitive) → E3 only.
  - `minCents:20000n` → E2, E4, E9 (absolute amount).
  - `limit:3, offset:3` pages correctly against `dateDesc`.
  - `getEntryDetail(E3)`: 2 lines; bank transaction card last-4 present; `autocat.method 'llmClassifier'`.
  - `getEntryDetail` of another company's entry → `NOT_FOUND`.
  - `listLineEntries` for Checking over 2026-01-01..2026-03-31: `openingBalanceCents 110000n`, running balances `[95000n, 94250n, 119250n]`.
  - `listJournalEntries({creationSources:['manual']})` → 1 row (E1).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Use one SQL statement per query, plus one count statement for paged queries.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): transaction, entry, ledger-line and journal queries`.

### Task 3: Edit services

**Files:** Create `src/ledger/edit.ts` and `src/ledger/chart-edit.ts`; export them. Test: `test/edit.test.ts`.

**Interfaces:**
- Produces:
  - **`recategorizeEntry`**
    - `recategorizeEntry(db, companyId, entryId, splits: { ledgerId: string; amountCents: Cents; memo?: string }[], actor): Promise<void>`
    - **Ownership:** it owns only an entry's non-bank lines. The bank line(s) stay unchanged.
    - **Balance:** `splits` are stored signed (debit-positive) and must sum to `−Σ(bank lines)`.
    - **Effects:**
      - replaces the non-bank lines in one transaction;
      - sets `categorization_method='user'`;
      - leaves `review_status` unchanged;
      - writes audit `entry.recategorize` with the before/after lines.
    - **Error codes** (`EntryValidationError`):
      - `NOT_A_BANK_ENTRY`: the entry has no line with `bank_transaction_id`;
      - `SPLITS_DO_NOT_BALANCE`;
      - `ZERO_LINE`;
      - `UNKNOWN_LEDGER`;
      - `CLOSED_PERIOD`;
      - `READ_ONLY_COMPANY`;
      - `NOT_FOUND`.
  - **`setReviewStatus`**
    - `setReviewStatus(db, companyId, entryIds: string[], status: 'reviewed'|'unreviewed', actor): Promise<{ updated: number }>`
    - All or nothing: `CLOSED_PERIOD` if any entry is locked.
    - Writes one audit row `entry.review` per changed entry. Already-matching entries count as unchanged.
  - **`updateManualEntry` / `deleteManualEntry`**
    - `updateManualEntry(db, companyId, entryId, input: PostEntryInput, actor): Promise<void>` and `deleteManualEntry(db, companyId, entryId, actor): Promise<void>`.
    - Only `creation_source='manual'` entries; otherwise `NOT_MANUAL`.
    - Locked entries are refused, as is moving an entry into a closed period.
    - Same validation as `postEntry`.
    - Audit actions: `entry.update` and `entry.delete`.
  - **`archiveLedger`**
    - `archiveLedger(db, companyId, ledgerId, actor): Promise<void>`
    - Errors (`LedgerEditError`, checked in this order):
      - `LEDGER_REQUIRED`: `is_required` or `required_purpose` is set;
      - `LEDGER_HAS_CHILDREN`: the ledger has children that are not archived;
      - `LEDGER_HAS_BALANCE`: the all-time balance is non-zero.
    - `archived` is not a structure-locked column (migration 0006), so archiving a zero-balance ledger with closed-period lines succeeds.
    - Sets `archived=true` and writes audit `ledger.archive`. Archived ledgers still appear in reports when they have activity.

- [ ] **Step 1: Write failing tests:**
  - **Recategorize** (all against the working-imported fixture):
    - recategorize E7 (2026) from Transfers to two splits, Meals 10000n and Software 5000n, debit-positive → the lines change and `getEntryDetail` shows `badge 'manual'`.
    - splits summing to 14999n → `SPLITS_DO_NOT_BALANCE`, no change.
    - recategorize E4 (2025) → `CLOSED_PERIOD`.
    - recategorize a 2026 manual entry posted in the test → `NOT_A_BANK_ENTRY`.
    - check order: `NOT_FOUND`, `READ_ONLY_COMPANY`, `CLOSED_PERIOD`, then the rest.
    - on the mirror → `READ_ONLY_COMPANY`.
    - an audit row exists with before/after line arrays.
  - **Review:** `setReviewStatus([E8,E9],'reviewed')` → `{updated:2}`; repeating it → `{updated:0}`; `[E8,E4]` → `CLOSED_PERIOD` and E8 is unchanged.
  - **Manual entries:**
    - post a 2026 manual entry, update its amount → `listJournalEntries` shows the new amount; then delete → gone; the audit has all three actions.
    - updating E1 (2025) → `CLOSED_PERIOD`.
    - updating a bank entry → `NOT_MANUAL`.
  - **Archive:**
    - archiving 80200 → `LEDGER_REQUIRED`;
    - archiving Meals (has balance) → `LEDGER_HAS_BALANCE`;
    - archiving a new empty ledger → succeeds.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Reuse `postEntry`'s line validation; don't duplicate it.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): recategorize, review, manual-entry edit and ledger archive services`.

### Task 4: Cleanup-task lifecycle and the month-close checklist

**Files:** Create `src/cleanup/lifecycle.ts` and `src/close/checklist.ts`; modify `src/cleanup/detectors.ts`. Test: `test/lifecycle.test.ts`.

**Interfaces:**
- Produces:
  - **`detectCleanupTasks` (new behaviour)**
    - Signature: `detectCleanupTasks(db, companyId, { asOf })` now returns `{ created, updated, autoResolved, reopened, open }`. It runs all detectors in one transaction.
    - For every **open** task whose condition still holds, it refreshes `detail` and `period_date`.
    - Open tasks whose condition no longer holds become `status='resolved'`, `resolved_at=now()`, `detail.autoResolved=true`.
    - Tasks that were **auto**-resolved are reopened if the condition holds again.
    - Tasks the user dismissed or resolved are never reopened.
    - **`priorPeriod`:**
      - Entry tasks: `entry_date ≤ close_date`.
      - Balance tasks (`clearingBalanceNonZero`, `debtWithoutOrigination`): the ledger's balance as of `close_date` is non-zero.
      - With no close date, `priorPeriod` is false.
  - **`listTasks` / `setTaskStatus`**
    - `listTasks(db, companyId, { status?: 'open'|'resolved'|'dismissed' }): Promise<TaskView[]>`, where `TaskView = TaskRow & { entryDescription: string|null; ledgerName: string|null }`.
    - `setTaskStatus(db, companyId, taskId, status: 'open'|'resolved'|'dismissed', actor): Promise<void>`
      - Writes audit `task.status`.
      - Records `detail.userSet=true`, so the detector never reopens the task.
      - Unknown task → `NOT_FOUND`; mirror → `READ_ONLY_COMPANY`.
  - **`closeChecklist`**
    - `closeChecklist(db, companyId, date): Promise<{ date: string; currentCloseDate: string|null; items: ChecklistItem[]; canClose: boolean }>`
    - `ChecklistItem = { key: 'unreviewed'|'openTasks'|'uncategorized'|'clearing'; label: string; count: number; amountCents: Cents|null; ok: boolean }`.
    - Items cover the window from after `currentCloseDate` through `date`:
      - unreviewed bank-feed entries in the window;
      - open tasks with `period_date` in the window and `priorPeriod=false`;
      - uncategorized ledgers' balance as of `date`;
      - clearing ledgers' balance as of `date`.
    - Labels:
      - "Transactions to review"
      - "Open cleanup tasks"
      - "Uncategorized balance"
      - "Transfer clearing balance"
  - **`closeBooks`**
    - `closeBooks(db, companyId, date, actor): Promise<void>`.
    - `date` must be later than the current close date; otherwise `CLOSE_NOT_FORWARD`.
    - Throws `CloseBlockedError` (`code='CLOSE_BLOCKED'`, `.items`) when `canClose` is false; otherwise it calls `setCloseDate`.
  - **`reopenBooks`**
    - `reopenBooks(db, companyId, date, actor)` moves the close date backwards (explicit reopen).
    - It writes audit `close.reopen`.

- [ ] **Step 1: Write failing tests** on the working import (close 2025-12-31):
  - **Detection and auto-resolve:**
    - the first detect creates 5 tasks (as in Plan 1);
    - recategorize E8 away from Uncategorized, then re-detect → `autoResolved:1`, and E8's task is `resolved` with `detail.autoResolved`;
    - recategorize E8 back to Uncategorized → re-detect → `reopened:1`.
  - **User decisions stick:** dismiss the clearing task, then re-detect → it stays dismissed.
  - **Balance tasks:** the Short Term Debt task's `priorPeriod` is true (its balance at 2025-12-31 is non-zero); the clearing task's is false (Transfers is 0 at 2025-12-31; E7 is 2026).
  - **Close checklist:**
    - `closeChecklist('2026-01-31')` → `unreviewed` count 1 (E6, unreviewed on the working import), `canClose` false; `closeBooks('2026-01-31')` → `CLOSE_BLOCKED`;
    - review E6 → `closeChecklist('2026-01-31').canClose` true → `closeBooks('2026-01-31')` succeeds and the close date is 2026-01-31;
    - then `closeChecklist('2026-02-28')` → `unreviewed` count 2 (E7, E8), `uncategorized` amount 750n, `clearing` amount 15000n, `canClose` false;
    - `closeBooks('2025-06-30')` → `CLOSE_NOT_FORWARD`;
    - `reopenBooks('2025-12-31')` → the close date is back and the audit has `close.reopen`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Keep the existing unique key; refresh with `insert … on conflict … do update` limited to non-user-set rows.
- [ ] **Step 4:** Tests, typecheck and lint pass. The Plan 1 cleanup tests still pass, with their expectations updated only for the new return fields.
- [ ] **Step 5:** Commit `feat(core): task lifecycle with auto-resolve and month-close checklist`.

### Task 5: Dashboard metrics

**Files:** Create `src/dashboard/metrics.ts`; export it. Test: `test/dashboard.test.ts`.

**Interfaces:**
- Produces: `dashboardMetrics(db, companyId, { from: string; to: string }): Promise<Dashboard>`, where:
  ```
  Dashboard = {
    period: { from, to }, prior: { from, to },                       // prior = same length, ending the day before `from`
    cash: { netCents, inCents, outCents, netChangePct: number|null, endingCents,
            coverageMonths: number|null, monthlyBuildCents,
            weekly: { weekStart: string; netCents; inCents; outCents }[],
            byAccount: { ledgerId; name; balanceCents }[] },
    expenses: { totalCents, changePct: number|null, netMarginPct: number|null, expenseRatioPct: number|null,
                byLedger: { ledgerId; name; cents; sharePct: number }[] },        // top 15 by cents desc
    revenue:  { totalCents, changePct: number|null, weekly: { weekStart; cents }[],
                byLedger: { ledgerId; name; cents; sharePct: number }[] },
    attention: { unreviewed: number; openTasks: number; uncategorizedCents }
  }
  ```
  Definitions:
  - **Cash ledgers** are those with `report_cash_flow`.
  - **In and out:**
    - `inCents` = Σ positive and `outCents` = Σ |negative| counter-ledger cash flows, using cash-flow-analysis semantics (opening-balance entries excluded);
    - `netCents = in − out`.
  - **Ending cash:** `endingCents` = cash balance at `to`.
  - **`monthlyBuildCents`:** `netCents ÷ max(1, months spanned)`, using bigint division truncated toward zero.
  - **`coverageMonths`:** when net < 0, `endingCents ÷ |monthlyBuild|`, rounded to 1 decimal; otherwise null.
  - **`changePct`:** `(current − prior) / |prior| × 100`, rounded to 1 decimal; null when prior is 0.
  - **Expenses and revenue:**
    - totals are natural-side activity of `expense` and `revenue` ledgers;
    - `netMarginPct = (revenue − expenses) / revenue`;
    - `expenseRatioPct = expenses / revenue`;
    - both are null when revenue is 0.
  - **Weeks** start Monday (ISO) and overlap the period.
  - **Attention:**
    - unreviewed bank-feed entries in the period;
    - open tasks in total;
    - the uncategorized-ledgers balance at `to`.

- [ ] **Step 1: Write failing tests** for the mini fixture, `from 2026-02-01 to 2026-02-28`:
  - `cash.netCents -15750n`; `outCents 15750n`; `inCents 0n`; `endingCents 94250n`
  - `monthlyBuildCents -15750n`; `coverageMonths 6.0`
  - `expenses.totalCents 750n`; `revenue.totalCents 0n`; `netMarginPct null`
  - the prior period is `2026-01-04..2026-01-31` (28 days): `expenses.changePct -62.5`, since January's expense is 2000
  - `attention.unreviewed` counts February's unreviewed bank entries on the working import (E7, E8 → 2)
  - weeks start on Mondays
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement on top of `cashFlowAnalysis`/`ledgerActivity` rather than new aggregation SQL where possible.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): dashboard metrics`.

### Task 6: Local API server

**Files:** Create `apps/books-local/{package.json,tsconfig.json}`, `server/{main.ts,app.ts,json.ts,errors.ts}`, and `server/routes/{companies,transactions,entries,journal,ledgers,reports,lines,dashboard,tasks,close}.ts`. Tests: `server/test/*.test.ts` (Vitest; app on port 0, temp data dir seeded with both fixture imports). Modify the root `package.json` workspaces and `biome.json`.

**Interfaces:**
- Consumes: every books-core service above, plus the Plan 1 reports.
- Produces: `createApp(db: BooksDb): express.Express` and `main()` (opens the db with the lock, listens on `127.0.0.1:${BOOKS_PORT ?? 5180}`, closes on SIGINT/SIGTERM).
- **JSON:** bigints become strings; cent query params are parsed with `BigInt`, and invalid values get 400. Request bodies are zod-validated.
- **Errors:**
  - `{ error: { code, message, details? } }`;
  - validation 400;
  - `NOT_FOUND` 404;
  - `CLOSED_PERIOD`, `READ_ONLY_COMPANY`, `CLOSE_BLOCKED`, `CLOSE_NOT_FORWARD`, `LEDGER_*` 409;
  - other `EntryValidationError` codes 422;
  - unknown 500 (logged, no stack in the body).
- **Routes** (all under `/api/companies/:companyId` except the first):

| Method & path | Service |
|---|---|
| `GET /api/companies` | `listCompanies` |
| `GET /transactions?tab&review&badges&from&to&ledgerId&sourceAccountId&search&minCents&maxCents&sort&limit&offset` | `listTransactions` |
| `GET /entries/:entryId` | `getEntryDetail` |
| `PUT /entries/:entryId/categorization` body `{ splits }` | `recategorizeEntry` |
| `POST /entries/review` body `{ entryIds, status }` | `setReviewStatus` |
| `GET /journal-entries?creationSources&ledgerType&from&to&limit&offset` | `listJournalEntries` |
| `POST /journal-entries` · `PUT /journal-entries/:id` · `DELETE /journal-entries/:id` | `postEntry` (manual) · `updateManualEntry` · `deleteManualEntry` |
| `POST /corrections` body `{ correctsEntryId, date?, lines, note }` | `postPriorPeriodCorrection` |
| `GET /ledgers` (tree + `balanceCents` as of today) · `POST /ledgers` · `PUT /ledgers/:id` · `POST /ledgers/:id/archive` | `ledgerTree` + balances · `upsertLedgers` · `archiveLedger` |
| `GET /reports/{balance-sheet,profit-and-loss,cash-flow}?start&end&period` · `GET /reports/trial-balance?asOf` | reports |
| `GET /line-entries?from&to&ledgerId&includeDescendants&limit&offset` | `listLineEntries` |
| `GET /dashboard?from&to` | `dashboardMetrics` |
| `GET /tasks?status` · `PATCH /tasks/:id` body `{ status }` · `POST /tasks/refresh` body `{ asOf? }` | lifecycle |
| `GET /close/checklist?date` · `POST /close` body `{ date }` · `POST /close/reopen` body `{ date }` | close |

- Every write passes `actor: 'local-user'`.
- In production mode the server also serves the built client (`apps/books-local/dist`), with an SPA fallback to `index.html`.

- [ ] **Step 1: Write failing tests:**
  - `GET /api/companies` returns both companies.
  - `GET /transactions` returns cents as strings (e.g. `"50000"`) and `total 8`.
  - `server rejects edits to locked entries`: `PUT /entries/<E4>/categorization` → 409 `CLOSED_PERIOD`.
  - `mirror writes are refused`: `POST /entries/review` on the mirror → 409 `READ_ONLY_COMPANY`.
  - Splits that don't balance → 422 `SPLITS_DO_NOT_BALANCE`.
  - `minCents=abc` → 400.
  - Report endpoints return trees with string cents.
  - `POST /close` blocked → 409 with `details.items`.
  - Unknown entry → 404.
  - `main` refuses to start on a locked data dir (spawn the server twice against one dir → the second exits 1 with the lock message).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Routes are thin; no business logic.
- [ ] **Step 4:** `npm test` (all workspaces), typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(local): local JSON API server over books-core`.

### Task 7: UI foundation: theme, shell, client, formatting, shared components

**Files:** Create `packages/books-ui/{package.json,tsconfig.json,vitest.config.ts,src/index.ts}`, `src/theme/**`, `src/format/{money,date}.ts`, `src/api/{client,hooks,types}.ts`, `src/components/**`. Create `apps/books-local/{index.html,vite.config.ts,src/main.tsx,src/routes.tsx}`, with placeholder screens that render their title. Tests: `packages/books-ui/test/*.test.tsx`.

**Interfaces:**
- Produces:
  - **Formatting**
    - `formatCents(cents: string|bigint, opts?: { sign?: 'auto'|'always' }): string`: exact bigint string math. `"-123450"` → `-1,234.50`; `"1234567890123456"` → `12,345,678,901,234.56`.
    - `formatDate(iso: string, style: 'grid'|'long'): string`: `'grid'` gives `03/01/2026`, `'long'` gives `Mar 1, 2026`.
  - **API client and hooks**
    - `BooksApiProvider({ baseUrl, children })`.
    - Typed hooks:
      - `useCompanies`, `useTransactions(filter)`, `useEntry(id)`, `useRecategorize`, `useSetReview`
      - `useJournalEntries`, `useLedgers`, `useReport(kind, params)`, `useLineEntries`, `useDashboard`
      - `useTasks`, `useSetTaskStatus`, `useRefreshTasks`, `useChecklist`, `useCloseBooks`, `useReopenBooks`, `usePostCorrection`, `useManualEntry`
    - Mutations invalidate the affected queries: transactions, entry, dashboard, reports, tasks, checklist.
  - **Shell:** `AppShell({ nav, children })`.
    - Left nav (structure below), with the open-task count badge next to Cleanup tasks.
    - Header: page title slot, `CompanySwitcher`, `PeriodPicker`.
    - Read-only banner when the selected company is a mirror.
    - `useCompany()` gives the selected company, persisted in `localStorage` and wrapped in try/catch.

    Left nav:
    - Home
    - Transactions
    - Cleanup tasks
    - Journal entries
    - Invoices
    - Reports
      - Balance sheet
      - Profit & loss
      - Cash flow
      - General ledger
      - Trial balance
    - Chart of accounts
    - Settings
  - **`PeriodPicker`:** a horizontally scrolling month timeline from books start to the current month, plus presets "This month", "Last month", "This year" and "Custom". Its value `{ from, to }` is reflected in the URL search params `from`/`to`.
  - **Shared components:** `SidePanel` (deep-linkable through a URL param), `Dialog`, `Tabs`, `Button` (`primary`|`secondary`|`ghost`), `Badge` (text label always), `EmptyState`, `Toast`.
    - `LedgerPicker`: a combobox, typeahead over code and name, grouped by type in order Asset, Liability, Equity, Revenue, Expense, excluding archived ledgers.
    - `DataGrid`: a TanStack Table + Virtual wrapper. It supports sticky header, sortable columns, row selection with checkboxes, Up/Down row focus, Enter to activate, `aria-rowcount`, and only visible rows in the DOM.
  - **Client app:** Vite dev server on 5173 proxies `/api` to 5180. Root `npm run dev` starts both and prints `http://localhost:5173`. Root `npm start` builds the client and starts the server serving it at `http://127.0.0.1:5180`.

- [ ] **Step 1: Write failing tests:**
  - **Formatting:**
    - `formatCents exact beyond 2^53`, plus `"0"` → `0.00`, `"-5"` → `-0.05`;
    - `formatDate is timezone-proof`: `'2026-03-01'` → `03/01/2026` and `Mar 1, 2026`, with the books-ui test script running under `TZ=America/Los_Angeles`.
  - **Shell and company:** `mirror banner and disabled writes`: with a mirror company selected, the banner is visible and `useCompany().readOnly` is true.
  - **`LedgerPicker`:** filters by typing a name or a code; shows group headings; Enter selects.
  - **`DataGrid`:** with 1,000 rows and a mocked 720px-tall scroll container (`initialRect` or a stubbed `getBoundingClientRect`), it renders between 10 and 60 row elements, and ArrowDown moves focus.
  - **`SidePanel`:** Esc closes it and returns focus to the trigger.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Apply the Global Constraints' Maslow rules; fonts load from the vendored files.
- [ ] **Step 4:** All tests, typecheck and lint pass. `npm run dev` serves the shell and every nav item renders its placeholder title. Verify by fetching `http://localhost:5173/` and `/api/companies` through the proxy.
- [ ] **Step 5:** Commit `feat(ui): Maslow-themed app shell, API client, formatting and shared components`.

### Task 8: Transactions screen and entry side panel

**Files:** Create `packages/books-ui/src/screens/transactions/{TransactionsScreen,TransactionsFilters,EntryPanel,SplitEditor,usePendingEdits}.tsx` and wire them into routes. Tests: `test/transactions.test.tsx`, using MSW or a fetch stub that serves fixture-shaped responses.

**Interfaces:**
- Consumes: the Task 7 hooks and components; the Task 6 API.
- Behaviour, following Mercury (`research/00` §2) plus the spec's additions:
  - **Filters:**
    - Tabs All / Bank / Credit card.
    - A filters bar with: Review (To review / Reviewed); Category method (Auto, Rule, Manual, Matched, Uncategorized); Account; Category (`LedgerPicker`); Description search; Amount min/max.
    - All filters are reflected in URL params.
  - **Grid:**
    - Columns: checkbox, Date, Account, Category (name, or "Split (n)"; method `Badge`; a review-status text marker), Description (with counterparty as secondary text), Amount (right-aligned, signed).
    - Infinite paging of 200 rows per page.
  - **Inline categorize:**
    - Activating the Category cell opens `LedgerPicker` for non-split, unlocked rows. Choosing a ledger adds a **pending edit**.
    - The footer shows "N pending · Save · Discard".
    - Save sends one `PUT …/categorization` per edited entry with a single split for the full amount, and reports any failures per row.
  - **Bulk actions:** selecting rows shows a bar with "Mark reviewed", "Mark to review" and "Set category…" (adds pending edits).
  - **Keyboard:**
    - Up/Down moves focus; Enter opens the panel; `r` toggles reviewed on the focused row.
    - `c` opens the category picker; `x` toggles selection; `?` shows a shortcuts dialog.
  - **Side panel** (`?entry=<entryId>`; prev/next buttons follow grid order; Esc closes):
    - **Transaction tab:**
      - amount and direction label ("Money in"/"Money out");
      - account, date, description, counterparty, Mercury metadata (card last-4, team member, Mercury category, method kind, note);
      - `SplitEditor` for unlocked bank entries;
      - Review toggle.
    - **Journal entry tab:** debit/credit table with totals.
    - **Why tab:** `autocat` source, method and confidence ("Mercury · llmClassifier · 97%"), or "Categorized by you"; plus the history list.
  - **`SplitEditor`:**
    - Rows of ledger + amount (shown positive) + memo; add and remove rows.
    - Shows the remaining amount; Save is enabled only when the remainder is `0` (bigint math).
    - It converts displayed positive amounts to stored signs, so that `Σ splits = −Σ bank lines`.
  - **Locked entries:**
    - Fields are read-only with the note "This period is closed (books closed through <date>)".
    - The only action is "Post correcting entry", which opens `CorrectionDialog` (Task 10).
  - **Pending edits:** navigation within the app, switching company, and `beforeunload` all prompt "Discard N unsaved changes?" when edits are pending.

- [ ] **Step 1: Write failing tests:**
  - **Rendering:** rows render from a stubbed list; a card row shows its card account.
  - **Inline categorize:** choose a category on one row → "1 pending" → Save calls PUT with a single split equal to `−amount` (as a string) → pending clears.
  - **`split editor balances in bigint`:** for amount `"-1000"`, splits `"600"` and `"399"` keep Save disabled with "Remaining 0.01"; `"400"` enables it; the PUT body has splits `["600","400"]` debit-positive.
  - **Bulk review:** select 2 rows → Mark reviewed → POST body `{entryIds:[…], status:'reviewed'}`.
  - **`locked entry panel offers only correction`:** a locked entry shows no `SplitEditor`, no Review toggle, and a "Post correcting entry" button.
  - **`pending edits block navigation`:** with 1 pending edit, clicking the Home nav shows the discard prompt, and Cancel keeps the screen.
  - **Keyboard:** `r` on the focused row sends a review mutation.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. Then manually check `npm run dev` against a temp data dir seeded from the fixture (`BOOKS_DATA_DIR=<tmp>`): categorize, split and review one entry.
- [ ] **Step 5:** Commit `feat(ui): transactions grid, side panel, split editor and review`.

### Task 9: Reports, general ledger, trial balance

**Files:** Create `packages/books-ui/src/screens/reports/{ReportScreen,ReportTable,DrillDrawer,GeneralLedgerScreen,TrialBalanceScreen,csv}.tsx`. Tests: `test/reports.test.tsx`.

**Interfaces:**
- Consumes: `useReport`, `useLineEntries`, `ReportRow` JSON (cents as strings).
- Behaviour:
  - **`ReportScreen kind = 'balance-sheet'|'profit-and-loss'|'cash-flow'`:**
    - Controls: frequency (Monthly / Quarterly / Annual / Total), date range (defaults: current year to date), "Expand all / Collapse all".
    - A tree table with a sticky first column and a column per period, plus a Total column for P&L and cash flow.
    - Summary and computed rows are bold.
    - Amounts are formatted, with `—` shown for zero in ledger rows.
  - **Balance sheet extras:** a computed "Retained Earnings" / "Current Year Earnings" line from the response, and a "Check: Assets − (Liabilities + Equity)" footer that must read 0.00.
  - **Cash flow:** Starting balance (per cash ledger) → Movement grouped by counter-ledger → Ending balance, matching Mercury's layout.
  - **Drill-down:** clicking any ledger cell opens `DrillDrawer` with `listLineEntries` for that ledger (incl. descendants) and that column's dates.
    - Columns: date, description, contra accounts, debit, credit, running balance.
    - A row click opens the entry panel (Task 8) at `/transactions?entry=` or `/journal-entries?entry=`.
  - **Export CSV:** a client-side download whose filename includes the report kind and date range. Values are plain decimal strings, e.g. `-1234.50`.
  - **`GeneralLedgerScreen`:** filters for ledger (`LedgerPicker`, optional) and date range; a paged line list with opening and running balance when a ledger is chosen.
  - **`TrialBalanceScreen`:**
    - An as-of date control.
    - Debit/credit columns with totals that must match; a mismatch shows "Out of balance by X".
    - Note text: "P&L accounts show activity since books start (not closed into retained earnings)."

- [ ] **Step 1: Write failing tests:**
  - **Balance sheet:** a stubbed report renders the row names in Mercury's order (Asset → Current Assets → …); collapse hides children; the check footer shows `0.00`.
  - **Drill-down:** clicking a ledger cell requests `/line-entries` with that ledger's id and the column's `from`/`to`.
  - **CSV:** builds the expected text for a two-column fixture, header plus rows, decimals as `-1234.50`.
  - **Trial balance:** equal totals render without a warning; unequal totals show "Out of balance by 0.01".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): reports with drill-down and CSV, general ledger and trial balance`.

### Task 10: Home dashboard, cleanup tasks, correcting entries

**Files:** Create `packages/books-ui/src/screens/home/HomeScreen.tsx` and `screens/tasks/{TasksScreen,CorrectionDialog,taskCopy}.tsx`. Tests: `test/home.test.tsx`, `test/tasks.test.tsx`.

**Interfaces:**
- Consumes: `useDashboard`, `useTasks`, `useSetTaskStatus`, `useRefreshTasks`, `usePostCorrection`, `useEntry`.
- **Home** (period from `PeriodPicker`, default last full month):
  - **Needs attention card** (first): transactions to review (links to Transactions filtered to To review); open cleanup tasks (links to Tasks); uncategorized balance.
  - **Cash card:** net cash flow with % vs the prior period; in/out; coverage ("<n> months" or "Not burning"); monthly build; a weekly net-flow line chart; cash by account (list).
  - **Expenses card:** total, % vs prior, net margin, expense ratio, top categories with share bars, each linking to the P&L drill-down.
  - **Revenue card:** total, % vs prior, weekly line chart, top categories.
  - Charts have text alternatives (an `aria-label` summarizing the series).
- **Cleanup tasks:**
  - Tabs: Open / Resolved / Dismissed. Tasks are grouped by kind, each with a heading and a plain-language explanation from `taskCopy.ts`:

    | Kind | Explanation |
    |---|---|
    | `cardPaymentToCardPayable` | "A payment from a bank account was recorded straight to the card's liability instead of as a transfer." |
    | `clearingBalanceNonZero` | "Transfers between your accounts should net to zero; this account has an unmatched balance." |
    | `uncategorizedBalance` | "This transaction has no category yet." |
    | `debtWithoutOrigination` | "Repayments were recorded against a loan whose original borrowing was never recorded." |
    | `automatedEquityCategorization` | "Mercury's automation categorized this as owner equity; equity entries need a human decision." |

  - Each row shows the date, description or ledger, the amount, and a `Prior period` badge when `priorPeriod`.
  - Actions:
    - Open (entry panel or GL drill)
    - Fix: for open-period entry tasks, opens the entry panel
    - Post correcting entry: for prior-period entry tasks
    - Dismiss
    - Mark resolved
  - "Re-check now" calls refresh and toasts the counts (`created`, `autoResolved`, `reopened`).
- **`CorrectionDialog({ entryId })`:**
  - Prefills a correcting entry dated the first open day, which reverses the original's non-bank line(s) to a chosen ledger.
  - The user picks the correct ledger (`LedgerPicker`) per reversed line; they may edit amounts, and the total must balance.
  - A note is required. Posting calls `usePostCorrection`, then refreshes the tasks.
  - It shows "Your 2025 books stay unchanged; this entry is dated <date> and flagged for your accountant."

- [ ] **Step 1: Write failing tests:**
  - **Home:** renders the three cards from a stubbed dashboard; "Not burning" when `coverageMonths` is null; the Needs attention link targets `/transactions?review=unreviewed`.
  - **Tasks:** groups by kind with the exact explanation copy; the Prior period badge shows for `priorPeriod`; Dismiss calls PATCH with `{status:'dismissed'}`.
  - **`CorrectionDialog`:**
    - for E4 (Dr CCP 300 / Cr Checking), the prefilled lines are Cr Credit Cards Payable 300.00 and Dr <chosen> 300.00;
    - choosing "Transfers Between Accounts" and a note enables Post;
    - the POST body has `correctsEntryId`, date `2026-01-01` and balanced lines.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): home dashboard, cleanup tasks and prior-period corrections`.

### Task 11: Chart of accounts, journal entries, invoices, settings and month close

**Files:** Create `packages/books-ui/src/screens/{chart/ChartOfAccountsScreen,chart/LedgerForm,journal/JournalEntriesScreen,journal/JournalEntryForm,invoices/InvoicesScreen,settings/SettingsScreen,settings/CloseDialog}.tsx`; books-core `src/queries/invoices.ts` and `src/queries/tags.ts`; routes `invoices.ts`, `tags.ts`. Tests: `test/chart.test.tsx`, `test/journal.test.tsx`, `test/invoices.test.tsx`, `test/settings.test.tsx`, books-core `test/invoices.test.ts`.

**Interfaces:**
- Consumes: `useLedgers`, ledger mutations, `useJournalEntries`, `useManualEntry`, `useChecklist`, `useCloseBooks`, `useReopenBooks`.
- **Chart of accounts:**
  - Tabs All / Assets / Liabilities / Equity / Revenue / Expenses.
  - A tree table: Code, Name, Type, Subtype, Normal side, Balance (as of today).
  - "Add account" and a row click open `LedgerForm` in a side panel.
  - `LedgerForm` fields: code, name, type, subtype (options depend on type), normal side, and parent (a `LedgerPicker` filtered to the same type).
    - When the API returns `LEDGER_LOCKED`, the structural fields show disabled, with the note "Locked: this account has activity in a closed period".
    - Archive appears only for non-required accounts. It shows the API's `LEDGER_HAS_BALANCE`, `LEDGER_HAS_CHILDREN` and `LEDGER_REQUIRED` messages inline.
- **Journal entries:**
  - Tabs All / Assets / Liabilities / Equity / Revenue / Expenses, listing manual entries and corrections.
  - Columns: Date, Description, Debit accounts, Credit accounts, Amount, and a `Correction` badge.
  - "New journal entry" opens `JournalEntryForm`: date, description, line rows (ledger, debit, credit, memo). It shows the totals and the difference, and Save is enabled only when the difference is 0.00 and there are ≥ 2 lines.
  - Edit and delete are available only on unlocked manual entries; delete asks for confirmation.
- **Invoices (read-only; editing is Plan 3):**
  - books-core `listInvoices(db, companyId, { status?: string; customerId?: string }): Promise<{ id; number; customerName; issueDate; dueDate; status; amountCents; balanceCents; paidCents }[]>` over the imported invoices and customers, newest first; route `GET /invoices?status&customerId`.
  - `InvoicesScreen`: tabs All / Open / Paid / Overdue (overdue = unpaid and due date before today), columns Number, Customer, Issue date, Due date, Amount, Paid, Balance, Status (text badge), and a Customers summary panel (customer, invoice count, open balance).
  - Nav: add "Invoices" after Journal entries.
- **Settings:**
  - **Company section:** name, books start date, accounting basis (Cash), the data folder path (from `/api/companies` meta or a static note), and the current close date.
  - **Close section:**
    - "Close books through…" opens `CloseDialog` with a date picker (default: the last day of the previous month).
    - The dialog shows the checklist items with ✓ or ✗ text labels, counts and amounts, and links to the filtered screens.
    - "Close books" is enabled only when `canClose`.
    - "Reopen period" needs a confirmation that types the date.
  - **Tags:** a read-only list of tag groups and tags. This task adds books-core `listTags(db, companyId): Promise<{ groups: { id; name; tags: { id; name; enabled }[] }[] }>` and a thin `GET /tags` route.

- [ ] **Step 1: Write failing tests:**
  - **Invoices:** books-core `listInvoices` on the mini fixture returns its invoices with string-safe cents; the screen's Overdue tab shows only unpaid invoices due before a fixed `today`.
  - **Chart of accounts:** the tree renders 54020 under 54000; a `LEDGER_LOCKED` response disables the structural fields and shows the note.
  - **Journal entry form:** Save is disabled at difference 0.01 and enabled at 0.00; the posted body lines are debit-positive strings.
  - **Settings:**
    - `CloseDialog` with a failing checklist shows ✗ "Transactions to review 1" and Close disabled;
    - with a passing checklist, Close calls POST `/close` with the date;
    - reopen requires typing the date.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): chart of accounts, journal entries, settings and month close`.

### Task 12: End-to-end workflows and run instructions

**Files:** Create `apps/books-local/{playwright.config.ts,e2e/seed.ts,e2e/workflows.spec.ts}`; modify the root `package.json` (script `e2e`) and `README.md`.

**Interfaces:**
- `e2e/seed.ts` creates a temp data dir and imports the mini fixture into both the mirror and working companies, then exports its path through the environment.
- The Playwright `webServer` runs `npm start` with `BOOKS_DATA_DIR=<seeded dir>` and `BOOKS_PORT=5199`.
- Chromium only.

- [ ] **Step 1: Write the e2e specs** (spec §12.5 minus Plan 3/4 items):
  1. Categorize a 2026 transaction inline, save → the grid shows the new category with the `Manual` badge.
  2. Split a transaction in the panel into two categories → the Journal entry tab shows 3 lines that balance.
  3. Bulk-select two "To review" rows → Mark reviewed → they leave the To review filter.
  4. Open E4 (2025) → read-only; from its Cleanup task post a correcting entry to Transfers Between Accounts → the task can be marked resolved, and the correction appears in Journal entries with the `Correction` badge.
  5. Close through 2026-01-31 is blocked (the dialog lists 1 transaction to review); review E6, then close through 2026-01-31 succeeds → Settings shows the new close date, and E6 becomes read-only.
  6. Open each report: on the Balance sheet, click a Checking cell → the drill drawer lists lines whose running balance equals the clicked cell.
  7. Switch to the Mercury mirror → the read-only banner is visible and no Save or Mark-reviewed controls exist.
  8. Keyboard only: Tab to the grid, ArrowDown, Enter opens the panel, Esc closes it, and focus returns to the row.
- [ ] **Step 2:** `npm run e2e` → all pass (Chromium). Each spec seeds its own data dir, so specs are independent.
- [ ] **Step 3:** Update the README "Run the app" section:
  - `npm run dev` (development) and `npm start` (production build), served at 127.0.0.1;
  - "first time: import your export with `books import --mode mirror|working`";
  - "stop the app before running CLI imports (one process per data folder)".
- [ ] **Step 4:** The full suite (`npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`) is green.
- [ ] **Step 5:** Commit `test(local): end-to-end bookkeeping workflows; document running the app`.

---

## Done when
- `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e` all pass.
- `npm start` serves the app at `http://127.0.0.1:5180`, opened on the owner's real `.data/books.db`. The controller verifies it against a **copy** of the real data dir: Home, Transactions (1,299 rows), Cleanup tasks (112 open), every report, and the drill-down, with screenshots of each screen.
- Balance sheet and P&L figures for a sample month in the app equal the Mercury export's report values (spot-check of 3 cells).
