# Plan 1: Ledger Engine, Mercury Import & Parity Proof

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tested double-entry engine (`packages/books-core`) that imports the Mercury Books export and reproduces Mercury's Balance Sheet, P&L and Cash Flow **to the cent** for every month, plus a "working books" import that is locked through 2025 and raises cleanup tasks.

**Architecture:**
- **Layout:** npm workspaces at `maslow-books/`. `packages/books-core` is pure TypeScript and is the only package in this plan.
- **Database:** Postgres via PGlite, accessed with Drizzle ORM. Tables come from Drizzle migrations; a custom SQL migration adds two triggers: entries must balance, and closed periods can't change.
- **Services:** every service takes `(db, companyId, …)`, so the server, CLI, future MCP server and Maslow-HQ can all call the same functions.

**Tech Stack:**
- Node ≥ 24, TypeScript 5.9 (strict), npm workspaces
- `@electric-sql/pglite`, `drizzle-orm` (pglite driver), `drizzle-kit`
- `zod`, `vitest`

**Spec:** `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md`. Background: `docs/mercury-books/05-rebuild-blueprint.md`, `06-export-plan.md`; the export shape is in `scripts/mercury-books-export/types.ts`.

**Roadmap (later plans, written after this one lands):**
- **Plan 2: Local app & core screens.** `packages/books-ui` + `apps/books-local` (Vite + Express): Home, Transactions (grid, side panel, review, splits), Reports with drill-down, Chart of accounts, Journal entries, Settings with close date, Cleanup tasks. Playwright workflows.
- **Plan 3: Data feeds.** Mercury banking API sync (accounts, transactions by `postedAt`, statements, AR invoices/customers) from Nov 22, 2026. CSV/OFX import with saved column mappings, sign convention, dedupe, preview and undo. Reconciliation with the diff finder.
- **Plan 4: Automation.** Structural matchers (transfers, card payments, invoice payments), rules with preview/backfill, vendor memory seeded from `labels.jsonl`, optional Claude categorizer, review queue, the "Why" panel, month-close checklist.

## Global Constraints

- Node ≥ 24.2. Strict TypeScript, no `any`; `erasableSyntaxOnly` and `allowImportingTsExtensions` are on.
- Relative imports use explicit `.ts` extensions, so `node src/cli.ts` runs with Node's built-in type stripping and no build step. Tests run in vitest.
- **Money is `bigint` cents end to end.** Database columns are `bigint`. `number` is allowed only at the JSON import/export boundary, converted with `toCents`/`fromCents`.
- **Sign convention:** stored line amounts are **debit-positive** (`amount_cents > 0` = debit, `< 0` = credit). Reports present amounts on each ledger's **natural side**, as Mercury does.
- Every table except `companies` has a `company_id` column, and every service function takes `companyId`.
- **Report dates are UTC calendar dates:**
  - `entry_date = datetime.slice(0, 10)` of Mercury's ISO-8601 UTC timestamp;
  - the original timestamp is also stored, in `entry_at`;
  - the fiscal year is the calendar year.
- **Working books:**
  - close date `2025-12-31`;
  - entries before `2026-01-01` are imported `reviewed`, entries from 2026 `unreviewed`;
  - prior-period fixes are correcting entries flagged `prior_period_correction`.
- The "Mercury mirror" company is never edited after import (its close date = the export end date).
- Real financial data lives only under `maslow-books/.data/` (git-ignored). Test fixtures are synthetic, with no real names or amounts.
- Conventional Commits; commit-message trailer `Authored-By: Rakesh David <rakesh@maslow.ai>`.

## Review Focus

1. **Entries just after midnight UTC.** Mercury timestamps such as `T00:35:10Z` and `T02:15Z` are evening of the *previous day* in US time. They must bucket by UTC date, and the parity test must report a mismatch if Mercury buckets differently.
   *Test:* Task 4 `buckets by UTC date` (fixture E9 at `2026-03-01T02:00:00Z` lands in March).
2. **Amounts with 0 or 1 decimal places** (958 and 234 line amounts in the real export) and float artefacts.
   *Test:* Task 1 `toCents` cases `1081.89 → 108189n`, `12.3 → 1230n`, `0.29 → 29n`, `-150 → -15000n`, `0.1+0.2 → 30n`.
3. **Re-running an import** (the mirror is reloaded after the Dec 28 export) must not duplicate anything.
   *Test:* Task 5 `mirror import is idempotent`.
4. **Parent/child ledgers.**
   - Reports compare each ledger's **own** amount (`amounts`) separately from parent totals (`totalAmounts`).
   - Parents such as Technology → Software and Subscriptions, and the nested Fixed Assets ledgers, must not double count.

   *Test:* Task 4 `parent totals include children once`.
5. **The current, partial month** (`isPartial: true`, e.g. "Nov MTD").
   - The parity test compares it as of the export end date, not the month end.

   *Test:* Task 6 `partial column ends at export end date`.

---

## File Structure

```
maslow-books/
├─ package.json                         workspaces: ["packages/*"]; scripts: test, typecheck
├─ tsconfig.base.json                   strict, ES2023, moduleResolution bundler
└─ packages/books-core/
   ├─ package.json  tsconfig.json  vitest.config.ts  drizzle.config.ts
   ├─ drizzle/                          generated migrations + 0001_invariants.sql (custom)
   ├─ src/
   │  ├─ index.ts                       public API re-exports
   │  ├─ money.ts                       Cents, toCents, fromCents, formatCents
   │  ├─ db/client.ts                   openDatabase, BooksDb, migrateDatabase
   │  ├─ db/schema.ts                   all tables
   │  ├─ ledger/company.ts              createCompany, getCompany
   │  ├─ ledger/chart.ts                upsertLedgers, ledgerTree
   │  ├─ ledger/post.ts                 postEntry, PostEntryInput
   │  ├─ ledger/close.ts                setCloseDate, getCloseDate
   │  ├─ ledger/corrections.ts          postPriorPeriodCorrection
   │  ├─ ledger/audit.ts                writeAudit
   │  ├─ reports/periods.ts             buildPeriods
   │  ├─ reports/activity.ts            ledgerActivity (SQL aggregation)
   │  ├─ reports/types.ts               ReportColumn, ReportRow, Report
   │  ├─ reports/income-statement.ts    incomeStatement
   │  ├─ reports/balance-sheet.ts       balanceSheet
   │  ├─ reports/cash-flow.ts           cashFlowAnalysis
   │  ├─ reports/trial-balance.ts       trialBalance
   │  ├─ import/mercury-export/read.ts  readMercuryExport (zod-validated)
   │  ├─ import/mercury-export/load.ts  importMercuryExport
   │  ├─ cleanup/detectors.ts           detectCleanupTasks
   │  ├─ parity/compare.ts              compareWithMercury
   │  └─ cli.ts                         `books import|parity|tasks`
   └─ test/
      ├─ fixtures/mercury-export-mini/  synthetic export (see Task 5)
      ├─ helpers.ts                     newTestDb(), seedMiniCompany()
      └─ *.test.ts
```

---

### Task 1: Workspace, database client, money

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `packages/books-core/{package.json,tsconfig.json,vitest.config.ts,drizzle.config.ts}`
- Create: `packages/books-core/src/money.ts`, `src/db/client.ts`, `src/db/schema.ts` (companies only for now), `src/index.ts`
- Test: `packages/books-core/test/money.test.ts`, `test/db.test.ts`

**Interfaces:**
- Produces:
  - `type Cents = bigint`
  - `toCents(amount: number | string): Cents`
  - `fromCents(c: Cents): number`
  - `formatCents(c: Cents): string` (e.g. `-1,234.50`)
  - `openDatabase(opts?: { dataDir?: string }): Promise<BooksDb>` (no `dataDir` = in-memory; runs migrations)
  - `type BooksDb` (Drizzle PGlite database typed with `schema`)

- [ ] **Step 1: Write failing tests.**
  - `money.test.ts`:
    - `toCents(1081.89) === 108189n`, `toCents(12.3) === 1230n`, `toCents(0.29) === 29n`, `toCents(-150) === -15000n`, `toCents(0.1 + 0.2) === 30n`
    - `toCents("1,234.50") === 123450n`; `toCents("(42.10)") === -4210n` (CSV accounting style)
    - `toCents(1.234)` throws `/more than 2 decimal places/`
    - `fromCents(-4210n) === -42.1`
    - `formatCents(-123450n) === "-1,234.50"`
  - `db.test.ts`: `openDatabase()` resolves, and `select count(*) from companies` returns 0.
- [ ] **Step 2:** `npm test -w packages/books-core` → FAIL (modules missing).
- [ ] **Step 3: Implement.**
  - `toCents` parses via the decimal string (`n.toFixed(6)` for numbers, then rounds to 2 places).
    - It rejects inputs whose 6-digit form has non-zero digits beyond 2 decimals, unless they are float noise (|x·100 − round| < 1e-6).
    - It does not use `Math.round(x * 100)` alone.
  - `openDatabase` creates a PGlite instance (in memory, or on disk at `dataDir`), wraps it with `drizzle(client, { schema })`, and runs `migrate(db, { migrationsFolder })` from `drizzle-orm/pglite/migrator`.
  - Table `companies`:
    - `id text pk`, `name text not null`
    - `books_start_date date not null`, `accounting_basis text not null default 'cash'`
    - `close_date date null`, `timezone text not null default 'UTC'`
    - `kind text not null default 'working'` (`working` | `mirror`), `created_at timestamptz default now()`
  - Generate the migration with `npx drizzle-kit generate`.
- [ ] **Step 4:** `npm test -w packages/books-core` → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5:** Commit: `chore(core): workspace, PGlite client and money helpers`.

### Task 2: Ledger schema and database-enforced invariants

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0001_invariants.sql` (via `drizzle-kit generate --custom --name invariants`)
- Test: `test/invariants.test.ts`

**Interfaces:**
- Produces (Drizzle tables; all have `company_id text not null references companies`, ids are `text` from `crypto.randomUUID()`):
  - `ledgers`:
    - identity: `id`, `sort_code text`, `name`, `type` (`asset|liability|equity|revenue|expense`), `sub_type`, `normal_side` (`debit|credit`), `parent_id`
    - system flags: `required_purpose text null` (e.g. `retainedEarnings`, `currentYearEarnings`, `openingBalances`, `uncatInflow`, `uncatOutflow`, `accountTransfers`), `financial_account_type`, `is_required bool`, `report_cash_flow bool default false`, `archived bool default false`
    - from Mercury: `ext_books_id text` (Mercury ledger id), `opening_balance_cents bigint default 0`
    - unique `(company_id, sort_code)` and `(company_id, ext_books_id)`
  - `source_accounts`: `id`, `name`, `ledger_id`, `origin` (`mercury|csv|ofx|manual`), `normal_side`, `business_personal`, `invert_amounts bool`, `ext_books_id`, `last_synced_at`
  - `bank_transactions`:
    - identity: `id`, `source_account_id`, `ext_books_id`, `ext_bank_id` (Mercury `externalMetadataId`)
    - money and dates: `amount_cents bigint` (+ money in), `posted_at timestamptz`, `posted_status`
    - descriptive: `description`, `counterparty`, `merchant_type`, `method_kind`, `card_last4`, `team_member`, `mercury_category`, `note`, `personal bool`
    - `raw jsonb`
    - unique `(company_id, ext_bank_id)` and `(company_id, ext_books_id)`
  - `journal_entries`:
    - identity and dates: `id`, `entry_date date not null`, `entry_at timestamptz`, `description`
    - origin: `creation_source` (`manual|transaction|accrual|paymentApplication|legacy|scheduledAccrual|import|correction`), `is_opening_balance bool`
    - status: `review_status` (`reviewed|unreviewed`), `categorization_method text null`
    - corrections: `prior_period_correction bool default false`, `corrects_entry_id text null`
    - `ext_books_id text`, unique `(company_id, ext_books_id)`
  - `journal_lines`: `id`, `journal_entry_id`, `ledger_id`, `amount_cents bigint not null check (amount_cents <> 0)`, `memo`, `bank_transaction_id null`, `sort_order int`, `ext_books_id`
  - `autocat_results`: `id`, `journal_entry_id`, `method`, `confidence numeric`, `ledger_id`, `source` (`mercury|rule|memory|llm`), `evidence jsonb`, `created_at`
  - `tag_groups`, `tags` (`enabled bool`), `line_tags (journal_line_id, tag_id)`
  - `customers`, `invoices`:
    - `invoices`: `reference_number`, `customer_id`, `effective_date`, `due_date`, `status`, `gross_cents`, `remaining_cents`, `ext_books_id`
    - `invoice_lines`: `ledger_id`, `description`, `amount_cents`
    - `payment_applications`: `invoice_id`, `journal_line_id`, `matched_cents`, `status`
  - `tasks`: `id`, `kind`, `status` (`open|resolved|dismissed`), `period_date date`, `title`, `detail jsonb`, `journal_entry_id null`, `ledger_id null`, `created_at`, `resolved_at`; unique `(company_id, kind, coalesce(journal_entry_id, ledger_id))`
  - `audit_log`: `id bigserial`, `company_id`, `at timestamptz default now()`, `actor text`, `action text`, `entity_type text`, `entity_id text`, `before jsonb`, `after jsonb`

- [ ] **Step 1: Write failing tests** in `invariants.test.ts`, using a helper that creates a company and two ledgers:
  - `rejects an unbalanced entry at commit`: insert an entry with lines +1000n and −999n in one transaction → it rejects with `/journal entry .* does not balance/`.
  - `accepts a balanced entry`: +1000n / −1000n commits.
  - `rejects a single-line entry` → `/at least two lines/`.
  - `rejects zero-amount lines` (check constraint).
  - `period lock`: with `companies.close_date = '2025-12-31'`:
    - inserting an entry dated `2025-12-31` fails with `/closed period/`;
    - inserting one dated `2026-01-01` succeeds;
    - updating or deleting lines of an entry dated `2025-06-01` fails with `/closed period/`;
    - changing `entry_date` *into* a closed period fails.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement the triggers** in `0001_invariants.sql` (plpgsql):
  - A `CONSTRAINT TRIGGER journal_lines_balance AFTER INSERT OR UPDATE OR DELETE ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`.
    - It checks `sum(amount_cents) = 0` and `count(*) >= 2` for the affected `journal_entry_id`, skipping entries that no longer exist.
  - `BEFORE INSERT/UPDATE/DELETE` triggers on `journal_entries` and `journal_lines` that raise `'closed period'` when the entry's date (old or new) is `<= companies.close_date`.
  - **Bypass:** the period-lock check is skipped when `current_setting('books.bypass_lock', true) = 'on'`. Only the importer sets this, with `SET LOCAL`, to load locked history.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(core): ledger schema with balance and period-lock triggers`.

### Task 3: Ledger services: company, chart, posting, close, corrections, audit

**Files:**
- Create: `src/ledger/{company,chart,post,close,corrections,audit}.ts`
- Test: `test/ledger.test.ts`, `test/helpers.ts`

**Interfaces:**
- Consumes: `BooksDb`, tables from Task 2, `Cents`.
- Produces:
  - `createCompany(db, { name: string; booksStartDate: string; kind?: 'working'|'mirror' }): Promise<{ id: string }>`
  - `upsertLedgers(db, companyId, ledgers: LedgerInput[]): Promise<Map<string /*extBooksId or sortCode*/, string /*ledger id*/>>`
    - where `LedgerInput = { extBooksId?: string; sortCode: string; name: string; type; subType: string; normalSide: 'debit'|'credit'; parentKey?: string; requiredPurpose?: string; financialAccountType?: string; isRequired?: boolean; reportCashFlow?: boolean; openingBalanceCents?: Cents }`
  - `ledgerTree(db, companyId): Promise<LedgerNode[]>` (nested by `parent_id`, ordered by `sort_code`)
    - `type LedgerNode = typeof ledgers.$inferSelect & { children: LedgerNode[] }`
  - `postEntry(db, companyId, input: PostEntryInput, actor: string): Promise<{ id: string }>`
    - where `PostEntryInput = { date: string; at?: string; description: string; creationSource: string; lines: { ledgerId: string; amountCents: Cents; memo?: string; bankTransactionId?: string }[]; reviewStatus?: 'reviewed'|'unreviewed'; isOpeningBalance?: boolean; categorizationMethod?: string; extBooksId?: string; priorPeriodCorrection?: boolean; correctsEntryId?: string }`
  - `setCloseDate(db, companyId, date: string | null, actor: string): Promise<void>`; `getCloseDate(db, companyId): Promise<string | null>`
  - `postPriorPeriodCorrection(db, companyId, { correctsEntryId: string; date?: string /*default first open day*/; lines: PostEntryInput['lines']; note: string }, actor): Promise<{ id: string }>`
  - `writeAudit(tx, companyId, { actor, action, entityType, entityId, before?, after? }): Promise<void>`

- [ ] **Step 1: Write failing tests:**
  - `postEntry`:
    - validates before touching the database. It throws `EntryValidationError` with codes `UNBALANCED`, `TOO_FEW_LINES`, `UNKNOWN_LEDGER` (a ledger from another company counts as unknown), `ZERO_LINE` and `CLOSED_PERIOD` (date ≤ close date).
    - on success it writes exactly one `audit_log` row with `action='entry.post'`.
  - `setCloseDate('2025-12-31')`:
    - writes an audit row with the before/after dates;
    - after it, `postEntry` dated `2025-12-31` throws `CLOSED_PERIOD`.
  - `postPriorPeriodCorrection`:
    - with close date `2025-12-31`, correcting an entry dated `2025-08-01` posts dated `2026-01-01`, with `prior_period_correction = true` and `corrects_entry_id` set, and leaves the original entry unchanged;
    - it throws `CLOSED_PERIOD` if given `date: '2025-12-15'`.
  - `ledgerTree` nests `54020` under `54000`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** Each write runs in `db.transaction`; posting and its audit row commit together. `EntryValidationError extends Error { code }`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(core): posting, close date, prior-period corrections, audit log`.

### Task 4: Reports: activity, P&L, balance sheet, cash-flow analysis, trial balance

**Files:**
- Create: `src/reports/{types,periods,activity,income-statement,balance-sheet,cash-flow,trial-balance}.ts`
- Test: `test/reports.test.ts`. It uses `seedMiniCompany()` in `test/helpers.ts`, which posts the scenario below through `postEntry`.

**Interfaces:**
- Produces:
  - `type Period = 'monthly'|'quarterly'|'yearly'|'total'`
  - `type ReportColumn = { label: string; startDate: string; endDate: string; isPartial: boolean }` (labels `2026-01`, `2026-Q1`, `2026`)
  - `type ReportRow = { name: string; rowKind: 'summary'|'ledger'|'computed'; ledgerId?: string; sortCode?: string; type?: string; normalSide: 'debit'|'credit'; amounts: Cents[]; totalAmounts: Cents[]; children: ReportRow[] }`
    - `amounts` = this ledger's own activity or balance; `totalAmounts` = own + descendants. Both are on the natural side of the row.
  - `buildPeriods(start: string, end: string, period: Period, asOf?: string): ReportColumn[]`
  - `incomeStatement(db, companyId, { startDate, endDate, period }): Promise<{ columns: ReportColumn[]; rows: ReportRow[] }>`
    - Top rows in Mercury's order: Operating Revenues, Cost Of Goods Sold, Gross Profit (computed), Operating Expenses, Total Operating Profit (computed), Other Expenses, Other Income, Net Profit (computed).
  - `balanceSheet(db, companyId, { startDate, endDate, period }): Promise<{ columns; rows; retainedEarnings: { calculatedRetainedEarnings: Cents[]; calculatedCurrentYearEarnings: Cents[] } }>`
    - Top rows: Asset (Current Assets, Non-Current Assets, Transfers Between Accounts), Liability (Current, Non-Current), Equity (Equity, Retained Earnings).
    - Balances are cumulative as of each column's `endDate`.
    - Ledgers with `required_purpose` `retainedEarnings` / `currentYearEarnings` get the computed values: net income before Jan 1 of the column's year, and net income from Jan 1 to the column end.
  - `cashFlowAnalysis(db, companyId, { startDate, endDate, period }): Promise<{ columns; startingBalances: CashBalanceRow[]; endingBalances: CashBalanceRow[]; ledgers: { ledgerId: string; name: string; netCashFlows: Cents[] }[] }>`
    - `type CashBalanceRow = { ledgerId: string; name: string; sortCode: string; balances: Cents[]; totalBalances: Cents[]; children: CashBalanceRow[] }`
    - Cash ledgers are those with `report_cash_flow = true`.
    - Each non-cash line in an entry that touches a cash ledger contributes `-amountCents` (inflow positive) to its ledger's net cash flow.
  - `trialBalance(db, companyId, { asOf: string }): Promise<{ rows: { ledgerId; sortCode; name; debitCents: Cents; creditCents: Cents }[]; totalDebits: Cents; totalCredits: Cents }>`

**Mini scenario** (used here and as the Task 5 fixture). Amounts are in dollars; the `entry_at` timestamps are UTC. "Card" is the Mercury Credit ledger `2101`, with parent `21000` Credit Cards Payable (CCP).

| # | Date/time UTC | Entry | Mercury method |
|---|---|---|---|
| E1 | 2025-01-01T00:00:00Z | Dr Checking 1101 1000.00 / Cr Opening Balance RE 80100 (opening balance) | — |
| E2 | 2025-06-10T15:00:00Z | Dr Checking 500.00 / Cr Sales Revenue 41000 | llmClassifier 0.97 |
| E3 | 2025-07-05T12:00:00Z | Dr Meals 55500 40.25 / Cr Card 2101 | llmClassifier 0.99 |
| E4 | 2025-08-01T12:00:00Z | Dr CCP 21000 300.00 / Cr Checking | llmClassifier 0.90 |
| E5 | 2025-09-01T12:00:00Z | Dr Short Term Debt 24500 100.00 / Cr Checking | llmClassifier 0.85 |
| E6 | 2026-01-15T03:30:00Z | Dr Software and Subscriptions 54020 (parent Technology 54000) 20.00 / Cr Card | embedding 0.92 |
| E7 | 2026-02-01T12:00:00Z | Dr Transfers Between Accounts 19000 150.00 / Cr Checking | transfersBetweenAccounts 1.0 |
| E8 | 2026-02-10T12:00:00Z | Dr Uncategorized Cash Outflow 59900 7.50 / Cr Checking | — (uncategorized) |
| E9 | 2026-03-01T02:00:00Z | Dr Checking 250.00 / Cr Owner Contributions 32200 | llmClassifier 0.80 |

Other ledgers in the scenario:
- `10000` Cash and Cash Equivalents is the parent of 1101; both `report_cash_flow`.
- `80200` Retained Earnings and `80300` Current Year Earnings are system ledgers.

- [ ] **Step 1: Write failing tests** (all values in cents) for `2026-01-01 … 2026-03-31`, monthly:
  - **balance sheet:**
    - Checking `[110000n, 94250n, 119250n]`; Transfers Between Accounts `[0n, 15000n, 15000n]`; Card `[6025n, 6025n, 6025n]`; CCP own `[-30000n, …]`; Short Term Debt `[-10000n, …]`
    - Owner Contributions `[0n, 0n, 25000n]`; Retained Earnings `[45975n, 45975n, 45975n]`; Current Year Earnings `[-2000n, -2750n, -2750n]`
    - Asset total `[110000n, 109250n, 134250n]`; Liability total `[-33975n, -33975n, -33975n]`; Equity total `[143975n, 143250n, 168225n]`
    - `assets === liabilities + equity` for every column
  - **P&L:** Software and Subscriptions amounts `[2000n, 0n, 0n]`; Technology amounts `[0n, 0n, 0n]` and totalAmounts `[2000n, 0n, 0n]`; Uncategorized Cash Outflow `[0n, 750n, 0n]`; Net Profit `[-2000n, -750n, 0n]`
  - **`buckets by UTC date`:** E9 (`2026-03-01T02:00:00Z`) is in March. In the balance sheet, Owner Contributions is `0n` in February and `25000n` in March.
  - **`parent totals include children once`:** Operating Expenses summary totalAmounts `[2000n, 0n, 0n]`.
  - **cash flow (2026):** startingBalances for Checking `[110000n, 110000n, 94250n]`; netCashFlows Transfers `[0n, -15000n, 0n]`, Uncategorized Cash Outflow `[0n, -750n, 0n]`, Owner Contributions `[0n, 0n, 25000n]`; endingBalances Checking `[110000n, 94250n, 119250n]`
  - **trial balance** as of `2026-03-31`: `totalDebits === totalCredits`
  - **`buildPeriods('2026-01-01','2026-11-21','monthly','2026-11-21')`:** 11 columns; the last is `{label:'2026-11', endDate:'2026-11-21', isPartial:true}`
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.**
  - `ledgerActivity(db, companyId, columns, mode: 'activity'|'balance')` runs **one SQL query** that groups `journal_lines ⨝ journal_entries` by ledger and column bucket (`entry_date` between column dates; for `balance`, everything ≤ column end).
  - It returns `Map<ledgerId, Cents[]>` debit-positive. Reports flip credit-normal ledgers to their natural side and roll children into parents.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(core): P&L, balance sheet, cash-flow analysis and trial balance`.

### Task 5: Mercury export importer (mirror and working modes)

**Files:**
- Create: `src/import/mercury-export/read.ts`, `src/import/mercury-export/load.ts`
- Create: fixture `test/fixtures/mercury-export-mini/`:
  - `ledgers.json`, `source-accounts.json`, `journal-entries/2025-01.jsonl` … `2026-03.jsonl` (the E1–E9 scenario as Mercury-shaped records)
  - `transactions/<SA_CHECKING>/{2025,2026}.jsonl` and `transactions/<SA_CARD>/{2025,2026}.jsonl`: one record per bank-feed entry (E2–E9 = 8 transactions). E3 and E6 are card transactions; the rest are checking.
  - `invoices.json` (one paid invoice applied to E2), `tag-groups.json` (`Department`), `tags.json` (empty)
  - `reports/balance-sheet_2026.json`, `reports/profit-and-loss_2026.json`, `reports/cash-flow_2026.json` (Mercury-shaped, holding the Task 4 numbers in **dollars**)
  - `manifest.json` with `range: {start:'2025-01-01', end:'2026-03-31'}`
- Test: `test/import.test.ts`

**Interfaces:**
- Consumes: Task 3 services. The record shapes are those in `scripts/mercury-books-export/types.ts`, plus the real export's fields:
  - journal entries: `creationDate`, `transfer`, `autocatResult{id,ledgerId,method,confidence,createdAt}`
  - line entries: `transaction{externalMetadataId, counterpartyName, transactionMethodKind, cardLastFourDigits, merchantType, teamMemberName, customCategoryName, …}`, `relatedLineEntryId`, `tags`
  - ledgers: `parentId`, `requiredLedgerPurpose`, `financialAccountType`, `openingBalance`
  - invoices: `referenceNumber, customer, effectiveDate, dueDate, status, grossAmount, amountRemaining, lines, paymentApplications`
- Produces:
  - `readMercuryExport(dir: string): Promise<MercuryExport>` (zod-validated, so unknown extra fields are fine and missing required ones throw with the file name)
  - `importMercuryExport(db, { exportDir: string; companyId: string; mode: 'mirror'|'working'; actor: string }): Promise<ImportSummary>`
  - `type ImportSummary = { ledgers: number; sourceAccounts: number; entries: number; lines: number; bankTransactions: number; invoices: number; skippedExisting: number; closeDate: string | null }`

- [ ] **Step 1: Write failing tests:**
  - **`mirror import loads everything`:** counts `ledgers` = fixture ledgers, `entries` 9, `bankTransactions` 8, `invoices` 1, tag groups 1. Every entry balances; `ext_books_id` is set on ledgers, entries and lines; `bank_transactions.ext_bank_id` equals `externalMetadataId`.
  - **`mirror import is idempotent`:** a second run returns `entries: 0, skippedExisting: 9` and the table counts don't change.
  - **`mirror close date`:** `getCloseDate` equals the manifest end date `2026-03-31`.
  - **`working import locks 2025 and sets review status`:**
    - close date `2025-12-31`;
    - E1–E5 `reviewed`, E6–E9 `unreviewed`;
    - `postEntry` dated `2025-11-01` throws `CLOSED_PERIOD`.
  - **`cash ledgers`:** `report_cash_flow` is true exactly for ledgers listed in any `reports/cash-flow_*.json` `startingBalances` (including children), plus any ledger whose `financialAccountType` is `bankAccount` or `treasury`.
  - **`autocat recorded`:** E2 has an `autocat_results` row `{source:'mercury', method:'llmClassifier', confidence: 0.97}`; `categorization_method` is set from the bank transaction's `categorizationMethod`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** In one transaction, with `SET LOCAL books.bypass_lock = 'on'`:
  1. Upsert ledgers by `ext_books_id`, mapping `debitCredit` → `normal_side` and resolving `parentId` in a second pass.
  2. Insert source accounts, then bank transactions (`amount` → cents).
  3. Insert entries ordered by `datetime`. Line `amount_cents = toCents(amount) * (debitCredit === 'debit' ? 1n : -1n)`; `entry_date = datetime.slice(0, 10)`.
  4. Insert tag groups, tags, and `line_tags` (from each line's `tags[]`), then invoices with their payment applications.
  5. Set the close date: mirror → manifest `range.end`; working → `2025-12-31`.

  Entries already present by `ext_books_id` are skipped and counted.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(core): import Mercury Books export into mirror or working books`.

### Task 6: Parity harness against Mercury's own reports

**Files:**
- Create: `src/parity/compare.ts`
- Test: `test/parity.test.ts` (fixture), `test/parity.real.test.ts` (real export; skipped unless `BOOKS_EXPORT_DIR` is set)

**Interfaces:**
- Consumes: `readMercuryExport`, `importMercuryExport` (mirror), `incomeStatement`, `balanceSheet`, `cashFlowAnalysis`, `buildPeriods`.
- Produces:
  - `compareWithMercury(db, companyId, exportDir: string): Promise<ParityResult>`
  - `type ParityResult = { checked: number; mismatches: ParityMismatch[]; byReport: Record<'balanceSheet'|'profitAndLoss'|'cashFlow', { checked: number; mismatched: number }> }`
  - `type ParityMismatch = { report: string; column: string; row: string; ledgerExtId?: string; field: 'amounts'|'totalAmounts'|'netCashFlows'|'balances'|'retainedEarnings'; mercury: Cents; ours: Cents }`

- [ ] **Step 1: Write failing tests.**
  - **Fixture:**
    - `compareWithMercury` on the mirror-imported mini export returns `mismatches.length === 0` and `checked > 50`.
    - A copy of the fixture with one P&L amount changed by 0.01 returns exactly 1 mismatch naming that row and column.
  - **`partial column ends at export end date`:** for a report whose last Mercury column has `isPartial: true`, our column is built with `endDate` = Mercury's column `endDate` (e.g. `2026-11-21`), not the month end.
  - **Real data:** `parity.real.test.ts` imports `$BOOKS_EXPORT_DIR` into a fresh in-memory mirror company and asserts `mismatches` is empty. On failure it prints the first 20 mismatches grouped by report and column.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** For each `reports/<kind>_<year>.json`:
  - Rebuild the columns from Mercury's `columns[].startDate/endDate`.
  - Compute our report over the same columns.
  - Walk Mercury's row tree. Match ledger rows by `ledgerId` (→ our `ext_books_id`); match summary and computed rows by `name` + `type` at the same depth.
  - Compare `amounts` and `totalAmounts` (Mercury dollars → `toCents`). For the balance sheet, also compare `retainedEarnings` arrays; for cash flow, `startingBalances`/`endingBalances` `balances` and `ledgers[].netCashFlows` by ledger id.
- [ ] **Step 4:** Run → fixture tests PASS. Then run the real data:
  `BOOKS_EXPORT_DIR=../../.data/mercury-books-export/2026-11-21 npm test -w packages/books-core -- parity.real`
  - Expected: PASS with 0 mismatches.
  - If there are mismatches, use superpowers:systematic-debugging. Fix the engine or the mapping and **never the expected values**. Record each root cause in the commit message. The likely suspects are date bucketing (UTC vs another timezone), the cash-ledger set and parent rollups.
- [ ] **Step 5:** Commit: `test(core): to-the-cent parity with Mercury reports`.

### Task 7: Cleanup task detectors for the working books

**Files:**
- Create: `src/cleanup/detectors.ts`
- Test: `test/cleanup.test.ts`

**Interfaces:**
- Consumes: working-mode import, the `tasks` table, `balanceSheet`.
- Produces: `detectCleanupTasks(db, companyId, { asOf: string }): Promise<{ created: number; open: TaskRow[] }>`, where `type TaskRow = typeof tasks.$inferSelect`. It is idempotent through the `tasks` unique key. Task kinds and when each one is raised:

| kind | Raised when |
|---|---|
| `cardPaymentToCardPayable` | An entry from `creation_source='transaction'` has a line on a ledger with `financial_account_type='creditCard'` or `sort_code='21000'`, and its source account is not a credit card (a payment from a bank account posted straight to the card liability) |
| `clearingBalanceNonZero` | A ledger with `sub_type='transfersBetweenAccounts'` or `required_purpose='accountTransfers'`, or a cash ledger with `sort_code='10400'` (Payment Processor Balances), has a balance ≠ 0 at `asOf`. One task per ledger |
| `uncategorizedBalance` | A ledger with `required_purpose` in (`uncatInflow`,`uncatOutflow`) has activity. One task per entry |
| `debtWithoutOrigination` | A liability ledger with `sub_type` in (`currentLiabilities`,`nonCurrentLiabilities`) has a debit-side (negative natural) balance at `asOf`. Card ledgers are excluded: sort codes `21000`/`21990`, ledgers with `financial_account_type='creditCard'`, and their parents. Card problems are covered by `cardPaymentToCardPayable` |
| `automatedEquityCategorization` | An entry whose `categorization_method` is not `user` has a line on an `equity` ledger other than system/opening-balance ledgers |

- `period_date` = the entry date (or `asOf` for balance tasks); `detail` includes the amount in cents and the ledger names.
- Tasks dated ≤ close date carry `detail.priorPeriod = true`, so the UI offers "Post correcting entry" (Task 3's `postPriorPeriodCorrection`) rather than "Edit".

- [ ] **Step 1: Write failing tests.** On the working-imported mini export, `detectCleanupTasks(asOf '2026-03-31')` creates exactly:
  - `cardPaymentToCardPayable` ×1 (E4, priorPeriod true)
  - `clearingBalanceNonZero` ×1 (Transfers Between Accounts, 15000n)
  - `uncategorizedBalance` ×1 (E8, priorPeriod false)
  - `debtWithoutOrigination` ×1 (Short Term Debt, −10000n)
  - `automatedEquityCategorization` ×1 (E9)

  Running it twice → `created: 0` on the second run.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement each detector as one SQL query plus an insert `… on conflict do nothing`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(core): cleanup task detectors for imported history`.

### Task 8: CLI and real-data run

**Files:**
- Create: `src/cli.ts`; add `"bin": { "books": "./src/cli.ts" }` and the script `"books": "node src/cli.ts"` to `packages/books-core/package.json`
- Test: `test/cli.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: the commands below. The default data dir is `<repo>/.data/books.db` (`--data-dir` overrides). Company names: `"Mercury mirror"` and `"Working books"`; the working company has `books_start_date` from the earliest entry.
  - `books import --mode mirror|working --export <dir> [--data-dir <dir>]` prints the `ImportSummary` as a table.
  - `books parity --export <dir>` imports into a temporary in-memory mirror, then prints per-report checked/mismatched counts and the first 20 mismatches. It exits 0 only if there are no mismatches.
  - `books tasks [--as-of YYYY-MM-DD]` runs `detectCleanupTasks` on the working company and prints the open tasks grouped by kind.

- [ ] **Step 1: Write failing tests:**
  - `books parity --export test/fixtures/mercury-export-mini` exits 0 and prints `0 mismatches`.
  - `books import --mode working --export <fixture> --data-dir <tmp>` followed by `books tasks --data-dir <tmp> --as-of 2026-03-31` prints all 5 task kinds.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with `node:util` `parseArgs`. The CLI holds no logic; each command calls the services.
- [ ] **Step 4:** Run the tests → PASS. Then run on real data (output stays local):
  ```bash
  npm run books -w packages/books-core -- parity --export ../../.data/mercury-books-export/2026-11-21
  npm run books -w packages/books-core -- import --mode mirror  --export ../../.data/mercury-books-export/2026-11-21
  npm run books -w packages/books-core -- import --mode working --export ../../.data/mercury-books-export/2026-11-21
  npm run books -w packages/books-core -- tasks --as-of 2026-11-21
  ```
  Expected:
  - parity reports `0 mismatches`;
  - both imports report 1302 entries and 1299 bank transactions;
  - tasks include `cardPaymentToCardPayable` (~76), `clearingBalanceNonZero` (Transfers Between Accounts, Processor Transfers in Transit, Credit Card Payments in Transit, Payment Processor Balances), `debtWithoutOrigination` (Short Term Debt) and `automatedEquityCategorization` (~21).
- [ ] **Step 5:** `npm test && npm run typecheck` → green. Commit: `feat(core): books CLI for import, parity and cleanup tasks`.

---

## Done when
- `npm test` and `npm run typecheck` pass.
- `books parity` on the real 2026-11-21 export reports **0 mismatches** across all balance-sheet, P&L and cash-flow columns from Nov 2022 to Nov 2026.
- `.data/books.db` holds both companies. The working company is locked through 2025-12-31, with its cleanup tasks listed.
