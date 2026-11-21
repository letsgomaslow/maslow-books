# Maslow Books (local): Design

Date: 2026-11-21 · Status: ready for owner approval (builder review done)
Background: `docs/mercury-books/` (how Mercury Books works: `04`; rebuild blueprint: `05`; export: `06`; live screen notes: `research/00`).

## 1. Intent

Replace Mercury Books with a bookkeeping app that runs on the owner's Mac, with the same or better UI/UX and accounting quality.
Mercury Books is free until **Dec 31, 2026**. Before then, the new app must be proven against the real thing:
the same data must give the same numbers, and the owner's normal month of bookkeeping must be doable in it.

Later, and not part of this build, the app may be (a) hosted for other businesses (Clerk auth, Neon Postgres, per-user CSV uploads,
Mercury API connections), or (b) embedded in Maslow-HQ as a bookkeeping module. This build must not block either.

## 2. Goals

1. **A correct engine.** Double-entry ledger whose reports match Mercury's to the cent when fed the same entries.
2. **Real data from day one.** History comes from the Mercury Books export (Nov 2022 → today). New activity comes from the Mercury banking API (read-only token)
   and from CSV/OFX files for any other bank or card.
3. **Mercury-level workflow:** review and categorize transactions, rules, invoices matched to deposits, reconciliation, month close, reports, dashboard.
4. **Better than Mercury where it showed weaknesses:**
   - surface unmatched transfers and clearing balances ≠ 0 as tasks
   - flag balance-sheet categorizations made by automation for review
   - audit log
   - undoable imports
   - explainable auto-categorization (method + confidence + evidence)
5. **One command to run**, and the data stays on the machine.

## 3. Non-goals (this build)
- Hosting, sign-in, multiple users, Neon, Clerk, Plaid.
- Bills/AP entry, payroll, sending invoices, payments of any kind. The owner's books have **0 bills, 0 payroll, 0 rules**.
- AI chat ("Command") and our own MCP server. These are planned next, on top of the engine API.
- Accrual basis, multi-currency (the books are cash-basis USD, like Mercury's today), tax filing.

## 4. Anti-goals (failure even if it "works")
- Reports that don't tie out, or an entry that doesn't balance and gets saved anyway.
- Automation silently changing the books with no record of why.
- Any write to Mercury. The app only reads from Mercury.
- Financial data or tokens leaving the machine, except calls to Mercury's API and (opt-in) the Claude API for categorization.
- Copying Mercury's mistakes as truth: miscategorized card payments, unmatched transfers.

## 5. Constraints
- macOS, Node ≥ 24. No Docker or Postgres installed, and none required.
- Money is integer cents (`bigint`) end to end. Never floats.
- Every table carries `company_id` from day one, even with one company (future multi-business and Maslow-HQ).
- Secrets (Mercury token, optional Anthropic key) live in `maslow-books/.env.local` (git-ignored, already exists for the token).
- Financial data lives under `maslow-books/.data/` (git-ignored).

## 6. Approaches considered
| | Approach | Trade-off | Decision |
|---|---|---|---|
| **A** | **Engine package + React UI package + local app (Vite client + Express server), PGlite database** | Slightly more structure up front; mirrors Maslow-HQ's own shape (Vite React client, Express server, shared types), so the engine and screens drop into Maslow-HQ or a hosted app unchanged | **Chosen by the owner** |
| B | Single Next.js app | Fastest start, but logic tied to Next while Maslow-HQ is Vite + Express; the engine would have to be extracted later | Rejected |
| C | Desktop app (Electron/Tauri) | "Most local", but packaging work that helps neither hosting nor Maslow-HQ | Rejected |

**Database (owner asked): Postgres everywhere.** Locally, **PGlite** (real Postgres compiled to WASM, data in a folder, zero install). Later, **Neon** (hosted Postgres)
with the same schema and migrations. Convex was rejected for financial data because of per-query read limits (reports scan whole ledgers),
no SQL aggregation, and no database-enforced invariants like "every journal entry balances".

## 7. Architecture

```
maslow-books/                      (npm workspaces)
├─ packages/books-core/            pure TypeScript, no UI, no Express
│   schema + migrations (Drizzle, Postgres dialect)
│   ledger: postEntry(), recategorize(), splits, period lock, audit log
│   ingest: mercury-export importer, mercury-api sync, csv/ofx parser + mappings, dedupe, import batches
│   automation: rules, transfer & card-payment matcher, invoice-payment matcher, vendor memory, LLM categorizer (optional), review queue
│   reconciliation, reports (BS, P&L, cash-flow analysis, GL, trial balance), dashboard metrics
│   a typed service API (functions taking companyId); the server, a future MCP server and Maslow-HQ all call this
├─ packages/books-ui/              React components + hooks: data grid, side panels, report tables, charts, forms
├─ apps/books-local/               Vite client (routes/pages) + Express JSON API over books-core + PGlite
└─ scripts/mercury-books-export/   (exists) read-only export of Mercury Books
```

- **Run:** `npm run dev` (Vite + server) and `npm start` (built). The browser opens at `localhost`; data lives in `.data/books.db/`.
- **Database:** Drizzle ORM over PGlite. SQL migrations include Postgres triggers for (a) deferred "journal lines sum to zero per entry" and (b) "no change on or before the close date".
- **API:** Express route handlers stay thin, delegating to books-core services. Validated with zod; the same zod types are shared with the client.
- **Background jobs:** an in-process queue (Mercury sync on a timer and on demand, categorization after each import, insights recompute). There's no separate worker process while the app is local.

## 8. Data model
As in blueprint `05` §3. In short:
- **Setup:** `companies`, `ledgers` (COA, seeded from Mercury's 183-ledger template), `source_accounts`.
- **Raw data:** `bank_transactions` (raw + normalized, Mercury extras), `import_batches`.
- **The ledger:** `journal_entries` + `journal_lines` (signed cents, debit +), `tags` / `tag_groups` / `line_tags`.
- **Automation:** `autocat_results` (method, confidence, evidence), `rules`, `vendor_memory`, `transfer_matches`.
- **Receivables:** `invoices` / `invoice_lines` / `payment_applications` (from Mercury AR), `customers`.
- **Month-end and history:** `reconciliations`, `period_locks`, `audit_log`, `tasks` (cleanup items such as an unmatched transfer, a clearing balance ≠ 0, or a balance-sheet auto-categorization).

Identity fields kept for joins and dedupe: Mercury Books ids (`books_je_id`, `books_ledger_id`) and the banking transaction id (`externalMetadataId`).

## 9. Getting data in

1. **Mercury Books export → history (one-time, repeatable).** Import `.data/mercury-books-export/<date>/`: ledgers, source accounts, journal entries with lines, transactions, invoices, tags, labels.
   Two modes:
   - **Mirror:** load the entries exactly as Mercury had them, into a separate company named "Mercury mirror". It is read-only and used for the parity tests.
   - **Working books:** load the same history into the owner's real company with every entry `unreviewed`. Then raise cleanup tasks:
     - card payments posted to Credit Cards Payable
     - Transfers / Processor / Card-payment clearing balances ≠ 0
     - Uncategorized balances
     - Short Term Debt with no origination entry
     - AI-chosen equity categorizations

     The owner fixes these in the app. Opening balances stay as Mercury recorded them (Nov 1, 2022), so 2022–2026 history is kept for taxes.
2. **Mercury banking API → ongoing.**
   - A read-only token (already in `.env.local`) syncs accounts, transactions (by `postedAt`), statements, AR invoices/customers and recipients from the day after the export's end date.
   - New transactions are deduped against the export using the banking transaction id.
   - Each one posts immediately to Uncategorized, then runs through categorization.
   - The sync runs on app start, every 15 minutes while the app is open, and from a "Sync now" button.
3. **CSV / OFX / QFX → other banks and cards.**
   - Add a "manual account" (Bank, Credit Card, Loan…), then upload a file.
   - A column-mapping screen sets: date column and format, amount (or separate debit/credit columns), description, optional balance and reference id. It also sets the sign convention, mirroring Mercury's "Deposits are positive/negative" option. The mapping is saved per account.
   - Dedupe uses the bank's id when the file has one, else a content hash plus an occurrence index. Probable duplicates go to review, never silently dropped.
   - Each upload is an import batch with a preview before committing, and can be undone afterwards.

## 10. Categorization (how a transaction gets its category)
The steps below run in order. Every result records method, confidence and evidence, shown in the side panel.
1. **Structural matchers:**
   - transfers between own accounts (same amount, opposite sign, ≤ 5 business days; Mercury `relatedTransactions`/counterparty first) → Transfers Between Accounts
   - card payments → Credit Card Payments in Transit
   - deposits matched to open Mercury invoices → payment application, posted (cash basis) to the invoice line ledgers, the same way Mercury does it
2. **Rules:** conditions are amount (≤/≥/=/between), description contains, counterparty, account, card, team member, Mercury category and direction. Actions are set category, split (fixed or %), tag, mark personal. Rules can apply to existing transactions on request.
3. **Vendor memory:** normalized merchant → category, seeded from `labels.jsonl` (290 labels from the export). Auto-applies only when one category holds ≥ 90% over ≥ 3 confirmed entries.
4. **AI (optional):** only if an Anthropic key is present in `.env.local`. Claude gets the merchant, description, amount, account and top similar confirmed entries, and must choose from income/expense ledgers only. Auto-accept needs confidence ≥ 0.95 **and** agreement with memory or neighbours; otherwise it stays a suggestion.
5. **Everything else → To review.** Balance-sheet categories (asset/liability/equity) are never auto-accepted by memory or AI. Confirming or correcting any entry updates vendor memory.

## 11. Screens (parity with Mercury Books + improvements)
Layout and interaction patterns follow Mercury Books as recorded in `research/00`:
- left nav; top month-timeline period picker
- spreadsheet-grade grids with keyboard shortcuts and staged "N pending · Discard changes" edits
- deep-linkable side panels with prev/next
- ⌘K search

Visual styling uses the Maslow design system (tokens via the `maslow-brand` / `maslow-dev-guide` skills).

| Screen | Contents | Beyond Mercury |
|---|---|---|
| **Home** | Cash (net flow, runway/coverage, monthly build, weekly trend, cash by account), Expenses (total, margin, expense ratio, by category), Revenue (total, trend, by category) for the selected period | **Needs attention** card: review count, cleanup tasks, unreconciled months, accounts not imported through month-end |
| **Transactions** | Tabs: All / Bank / Credit card. Filters: review status, method (Auto/Rule/Manual/Matched/Uncategorized), date, account, category, description, amount, source.<br>Grid: date, account, category with method badge, description, tags, amount.<br>Inline category picker grouped by account type; splits; bulk edit; mark reviewed (keyboard).<br>Side panel: Transaction tab (details, line items, Mercury metadata, receipt links) and Journal Entry tab (debits/credits) | "Why" panel showing method, confidence and evidence; "Make this a rule" from any correction |
| **Invoices / Customers** | Synced from Mercury Invoicing: number, customer, dates, status, amount, outstanding; lines with category; Payments tab; default revenue/sales-tax mapping | Unmatched-deposit suggestions |
| **Journal entries** | Manual entries list (by type tabs); create/edit with balanced-only save; CSV import | — |
| **Reports** | Balance Sheet, Profit & Loss, Cash Flow Analysis (Mercury's direct "by category" view), General Ledger, Trial Balance.<br>Monthly / quarterly / annual / custom columns; expand/collapse; drill from any number to its entries; export CSV/XLSX | Drill-down; trial balance |
| **Reconciliation** | Account picker; year + month pills; statement vs ledger balance, difference, running-balance register.<br>Mercury accounts auto-reconcile from statements via the API; CSV accounts get a statement balance typed in or taken from the file | Diff finder: first day the balances diverge, duplicates, sign flips |
| **Chart of accounts** | Codes, names, type/subtype, normal side, parent, opening balance; add/edit/archive; system accounts protected | — |
| **Rules** | List with priority, hit count and last applied; builder (If… Then…); test against past transactions before saving | Preview and backfill |
| **Accounts** | Source accounts (Mercury-synced / manual CSV), last sync or import date; add a manual account with type, sign convention and CSV mapping | Import history with undo |
| **Settings** | Company details, books start date, basis (cash), close date with checklist, tags & tag groups, Mercury connection status, Anthropic key status | Close checklist that blocks closing while tasks are open |

## 12. Proof before Dec 31 (acceptance)
1. **Engine parity (automated):** the "Mercury mirror" company, built from the 2026-11-21 export, reproduces Mercury's exported Balance Sheet, P&L and Cash Flow for every month (Nov 2022 → Nov 2026) and all 183 ledger balances, **to the cent**.
2. **Integrity (automated):**
   - an unbalanced entry is rejected by the database
   - edits on or before the close date are rejected
   - every change writes an audit row
   - undoing an import restores the previous state
3. **Sync (automated against a mock, then once live):** Mercury API sync after the export date adds only new transactions; running it twice adds nothing.
4. **CSV (automated):** fixture files from two different banks (positive and negative deposit conventions, debit/credit columns) import correctly; re-importing the same file creates no duplicates.
5. **Workflow (Playwright):** categorize, split, bulk-review, create a rule, match an invoice payment, reconcile a month, close a period, open each report and drill into a number.
6. **Side by side with Mercury (owner, before Dec 31):** a month of real activity is handled in the new app, and its reports agree with Mercury's except where the cleanup tasks intentionally fixed Mercury's mistakes. Each such difference must be listed and explained.

## 13. Decided by the owner
- Approach A; Postgres (PGlite locally, Neon later); local only for now.
- **2024 and 2025 tax returns are filed.** Therefore:
  - The working books are imported with a **close date of Dec 31, 2025**. Entries in 2022–2025 can't be edited (enforced by the period-lock trigger).
  - Cleanup of mistakes in those years is done with **correcting entries in an open period**:
    - The default date is Jan 1, 2026; the user can change it.
    - Each one is flagged `priorPeriodCorrection`, references the original entry, and carries a note.
    - The user picks the corrected category; nothing is auto-posted.
    - A "Prior-period corrections" report lists them for the accountant, who decides on any amended returns.
  - 2026 mistakes are fixed in place, because 2026 is open.
- Future: hosted multi-business with Clerk and CSV uploads, and/or a Maslow-HQ module (design only keeps the door open).

## 13a. Facts settled after the builder review
- **Export quality:** the 2026-11-21 export passed all four checks:
  - all 1,302 entries balance
  - all 183 ledgers tie out on their natural side
  - all 1,299 transactions link to their entries
  - the balance-sheet report format was recognized and balances
- **Fiscal year = calendar year.** Retained Earnings matched net income before 2026, and Current Year Earnings matched 2026 YTD net income, to the cent.
- **Every source account is Mercury-native** (18 accounts, origin `mercury`). There are no Plaid, Stripe or PayPal feeds, so **no payment-processor import is in scope**.
  The processor ledgers hold only 8 Mercury bank transactions (2024–2025) that were miscategorized. That is ordinary cleanup.
- **No close date is set in Mercury** (Settings showed "Not yet closed"), so no period is locked today.
- **History volume:** 2022: 29 entries · 2023: 25 · 2024: 448 · 2025: 201 · 2026: 599.

## 14. Calls made by Claude (correct me)
- **Mercury stops being the source of truth on the export date (Nov 21, 2026).**
  - Activity after that date enters the working books only through the Mercury banking API sync and is categorized by this app.
  - Later Books exports (e.g. Dec 28) are loaded **only into the mirror company**, to refresh parity tests. They never overwrite the working books.
  - So the history importer is a one-time load for the working books, and a repeatable reload for the mirror.
- **The side-by-side month is November 2026:**
  - Nov 1–21 comes from the export.
  - Nov 22–30 comes from API sync, categorized independently in both tools.
  - All workflows needed for it (review, rules, invoice matching, reconciliation, close) must be usable by **Dec 10**, leaving three weeks of slack.
- **Reviewed-through date:** history before **Jan 1, 2026** is imported as reviewed and locked ("accepted history"). 2026 entries are imported as unreviewed.
  Cleanup tasks are raised for all years, but only tasks in open periods block a month close.
- **Dec 31 is a hard stop:** Mercury Books is cancelled on time even if the side-by-side proof is unfinished. The export preserves everything the parity tests need.
  (The owner didn't answer this; it's the default and can be changed.)
- Dec 31 scope = features this org uses (transactions, review, invoices, reports, reconciliation, close). Bills, payroll and AI chat are deferred.
- History is imported from the export into the working books and cleaned up there, rather than starting fresh at a cutover date.
- Mercury-like layouts, Maslow visual styling.
- AI categorization is optional (needs an Anthropic key); without it, rules + memory + review still work.

## 15. Left to the builder
Component libraries (grid, charts, date handling), file layout inside packages, exact API routes, the job-queue implementation,
how CSV mapping auto-detection guesses columns, and test fixture design.
