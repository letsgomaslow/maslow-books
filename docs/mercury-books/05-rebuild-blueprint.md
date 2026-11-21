# Maslow Books: Rebuild Blueprint

> Goal: a self-hosted bookkeeping web app with Mercury Books-level features, fed by (a) the Mercury bank account and (b) CSV/OFX exports from any other bank,
> with bookkeeping quality equal to or better than Mercury Books.
> Inputs: `04-how-mercury-built-books.md` (what to copy), `research/01` (Mercury API/MCP facts), `research/03` (engine design detail).

---

## 0. Read this first: three facts that shape the design

1. **Books MCP and Books API only work while you pay for Books.** [DOC, research/01 §0]
   Both the Books tools on `mcp.mercury.com/mcp` and `api.mercury.com/api/v1/books/*` require an active Books subscription.
   If you cancel Books to save the $35/mo, *those* go away. What remains:
   - **Mercury banking REST API** (API token) → accounts, transactions (with counterparty, card, category, notes, attachments), statements, events/webhooks. **This is the sync source.**
   - **Mercury banking MCP tools** (OAuth) → optional: write back a note/custom category, upload/match receipts, `getCashflowSummary`, and agent Q&A over raw banking data.
   So "use the Mercury MCP server to do the same" splits into two jobs:
   - **Mercury REST is the data source**, and Mercury MCP is an optional helper for write-back.
   - **Our app exposes *its own* MCP server** with Books-compatible tool names, so Claude (or any agent) can do Command-style Q&A and bookkeeping on *our* ledger.
2. **There is a deadline to export.** Books is free through **Dec 31, 2026** and billing starts Jan 1, 2027 unless cancelled (research/02 §1; this org shows "Free trial").
   While the trial is active, use the Books API/MCP to export everything (§2). That history is the best training data for our categorizer.
3. **Don't copy Mercury's ledger as ground truth.** This org's live Balance Sheet shows large persistent balances in the transfer-clearing group, a negative
   "Payment Processor Balances" and negative total cash: unmatched transfer legs and processor payouts the automation never cleaned up.
   → Set opening balances from **bank statements at a cutover date** and use Mercury's categorizations as *labels to learn from*, not as fact.
   "Same quality as Mercury" is a low bar in places. §8 lists the guardrails that beat it.

---

## 1. Target architecture

```
┌──────────────── Next.js web app (App Router) ────────────────┐      ┌───────────── Our MCP server ─────────────┐
│ Home dashboard · Transactions grid · Review queue · Invoices │      │ Streamable HTTP, OAuth or local token     │
│ Bills · Journal entries · Reports · Reconciliation · COA     │      │ Tools mirror Books MCP names:             │
│ Rules · Accounts/Imports · Settings · "Ask" (agent chat)     │      │ getBooksLedgers, listBooksJournalEntries, │
└──────────────┬───────────────────────────────────────────────┘      │ getBooksProfitAndLoss, categorizeBooks…   │
               │ typed server actions / route handlers                └──────────────┬────────────────────────────┘
┌──────────────▼──────────────┐   ┌──────────────────── Worker (Node) ─────────────────────┐   │
│ Postgres 16                 │◄──┤ pg-boss queues:                                        │◄──┘
│ ledger + source docs +      │   │  sync.mercury (REST + webhooks, nightly backfill)      │
│ audit log + jobs            │   │  import.file (CSV / OFX / QFX)                         │
│ (pgvector: merchant memory) │   │  normalize → dedupe → post (JE to Uncategorized)       │
└─────────────────────────────┘   │  categorize (rules → memory → LLM → review)            │
        ▲                         │  match.transfers · match.payments (AR/AP)              │
┌───────┴──────┐                  │  reconcile.monthly · insights.recompute                │
│ S3 / MinIO   │◄─────────────────┤  receipts.extract/match · mercury.mcp.writeback (opt.) │
│ files        │                  └──────────┬──────────────────────┬──────────────────────┘
└──────────────┘                             │                      │
                                   Mercury REST + webhooks     Anthropic API (Claude)
                                   (read-only API token)       + Mercury MCP (OAuth, optional)
```

Stack (details in research/03 §9): Next.js + React + TanStack Table (virtualized, spreadsheet-like grid), Drizzle + Postgres, pg-boss, zod,
papaparse + `ofx-data-extractor`, `@modelcontextprotocol/sdk` (both our MCP server and the Mercury MCP client), Anthropic SDK with structured outputs.
Money is `bigint` minor units everywhere. Deploy with Docker Compose (app, worker, Postgres, MinIO, Caddy) or a small VPS. Mercury webhooks need public HTTPS; otherwise poll every 15 minutes.

> **Why not build on Mercury MCP for sync?** It is hosted-only, uses OAuth with browser consent (refresh needs `offline_access`), auto-paginates,
> and was designed for agents, not deterministic backfill. The REST API has explicit cursors, `postedStart/postedEnd` filters and webhooks. (research/01 §2–3, research/03 §2.3)

---

## 2. Cutover & export plan (do before the Books trial ends)

| Step | How | Output |
|---|---|---|
| 1. Connect Books MCP to Claude Code | `claude mcp add --transport http -s user mercury https://mcp.mercury.com/mcp` then `/mcp` → Authenticate (grant Books scopes) | Live access while the trial lasts |
| 2. Export COA | `getBooksLedgers` (all pages) | `export/ledgers.json` (merge with `reference/chart-of-accounts-template.md`) |
| 3. Export journal entries | `listBooksJournalEntries` with `expand=lineEntries`, by month, all `creationSource`s | `export/journal-entries/*.json` (includes `autocatResult`, `categorizationMethod`, `reviewStatus`) |
| 4. Export rules, tags, tag groups | `getBooksCategorizationRules`, `getBooksTags`, `getBooksTagGroups` | `export/rules.json` … |
| 5. Export AR/AP | `getBooksInvoices`, `getBooksBills` (with payment applications) | `export/invoices.json`, `bills.json` |
| 6. Export reports for tie-out | P&L, Balance Sheet, Cash Flow monthly since books start | `export/reports/*.json`. Our engine must reproduce these (or explain each difference) |
| 7. Pick a cutover date | Usually the first day of a month whose bank statement balances you trust | `cutover.md` |
| 8. Opening balances | From **bank and card statements** on the cutover date, not from Mercury Books' balance sheet | First JE in our ledger |

Build an `import-mercury-books-export` script that loads (2)–(5) into our tables (`creationSource = 'mercury_books_import'`) and replays (3) as **labeled history**
for vendor memory, with `reviewStatus = reviewed` only where Mercury shows `user` or `rule` method or the entry was reviewed.

---

## 3. Internal data model (adopt Books' public schema as our contract)

Mirror the Books REST/MCP shapes (research/01 §1.5, §3.6) so Books exports load directly and our MCP tools are drop-in compatible.
Concrete SQL is in research/03 §1.5. Table list:

| Table | Mirrors | Notes |
|---|---|---|
| `books_instance` | instance | `entries_start`, `accounting_basis` (cash/accrual), `close_date`, `currency='USD'` |
| `ledgers` | Ledger | `sort_code` unique, `type`, `sub_type`, `normal_side`, `parent_id`, flags `is_required`, `is_autocat_category`, `report_cash_flow`, `required_purpose` |
| `source_accounts` | SourceAccount | `origin: mercury\|csv\|ofx\|plaid\|manual`, `ledger_id` 1:1, `invert_amounts`, `csv_mapping_id`, `external_account_id`, `last_synced_at` |
| `bank_transactions` | Transaction | Raw + normalized: `external_id`, `dedupe_hash`, `amount_minor` (signed, +inflow), `posted_at`, `status`, `description_raw`, `merchant_norm`, `counterparty`, Mercury extras (`kind`, `card_last4`, `team_member`, `mercury_category`, `related_ids[]`) |
| `journal_entries` | JournalEntry | `creation_source`, `is_opening_balance`, `review_status`, `categorization_status`, `categorization_method`, `posted_date`, `reverses_id` |
| `journal_lines` | LineEntry | `ledger_id`, `amount_minor` (debit +, credit −), `memo`, `bank_transaction_id`, `sort_order`. DB constraint: Σ per JE = 0 |
| `line_tags`, `tag_groups`, `tags` | Tags | One tag per group per line |
| `autocat_results` | autocatResult | `method`, `ledger_id`, `confidence`, `model`, `prompt_hash`, `evidence jsonb`: full audit and eval data |
| `rules` | PredicateRule | `conditions jsonb` (AND), `action` (set_ledger / split / exclude / mark_personal), `specificity`, `priority_override`, `applies_retroactively` |
| `accrual_sources`, `accrual_lines`, `payment_applications` | Invoice/Bill | AR/AP with partial payments and adjustments |
| `transfer_matches` | (internal) | `a_txn`, `b_txn`, `score`, `method` |
| `reconciliations` | Reconciliation | Chained monthly windows, `statement_ending_minor`, `statement_file_id`, `status` |
| `period_locks` | closeDate | Trigger rejects writes to JEs dated on/before lock |
| `audit_log` | (Mercury has none exposed) | Every change: who/what/before/after |

---

## 4. Pipelines (how each Mercury feature is reproduced)

### 4.1 Mercury sync (primary feed)
- **Auth:** read-only API token (no IP allowlist needed), stored encrypted. Read-write tokens need an IP allowlist, so avoid them unless you have a static egress IP.
- **Backfill:** per account, page `GET /account/{id}/transactions` with `postedStart/postedEnd` (the default window is only the last 30 days). Include credit-card transactions (verify the endpoint in the sandbox).
- **Incremental:** webhooks (HMAC-SHA256 verified, idempotent on event id) → refetch transaction; plus a 15-minute or nightly poll as a safety net (events are kept only 90 days).
- **Normalize:** amount sign (+ = money in for Mercury), pending→posted (`status`, `postedAt`), `relatedTransactions` for refunds/returns/reversals (never double-book).
- **Keep the rich metadata:** counterparty, card, team member, Mercury category, `kind`, note, attachments. These power rules and the categorizer exactly like Books' "Mercury-only" rule conditions.

### 4.2 Other banks: CSV / OFX / QFX import (see §6 for the quality gap)
- Upload → detect encoding/delimiter → **saved column mapping per source account** (date column + format, description, amount *or* debit/credit columns, balance, reference id).
- **Sign convention per account** (Mercury's "Deposits are positive/negative values" toggle) + a self-check: card purchases should mostly be outflows.
- OFX/QFX preferred when the bank offers it (FITID gives stable ids).
- **Dedupe:** FITID/bank ref → else hash(account, date, amount, normalized description, occurrence index) → fuzzy ±3-day window goes to a review queue, never auto-dropped.
- Statement balance captured at import (from the running-balance column or user input) → feeds reconciliation.

### 4.3 Posting
Every source transaction immediately posts a balanced JE: source-account ledger vs **Uncategorized Cash Inflow/Outflow**, `categorization_status = pending`.
Books always balance; categorization only rewrites the opposing lines (splits = several opposing lines that must sum exactly).

### 4.4 Categorization (Mercury's "Auto / Rule / Manual / Matched")
Ordered, each step records `autocat_results`:
1. **Structural matchers first:** transfer pair, card payment, invoice/bill payment (→ `Matched`), processor payout.
2. **Rules** (most specific first; user may pin priority). Conditions: amount (≤, ≥, =, between), description contains/regex, counterparty, account, card, team member,
   Mercury category, day-of-month, direction. Actions: set ledger, split by % or fixed amounts, tag, mark personal/owner draw, exclude.
3. **Vendor memory:** normalized merchant → ledger distribution from *reviewed* history (seeded from the Mercury Books export). Accept if one ledger has ≥ 90% share over ≥ 3 reviewed txns.
4. **LLM** (Claude, structured output): input = merchant, raw description, amount, direction, account type, Mercury metadata, top-k similar reviewed transactions (pgvector),
   COA restricted to `is_autocat_category` ledgers; output = `{ledger_id, confidence, rationale, alt_ledger_id}`. Cache per merchant.
5. **Gating:** auto-accept only if (a) rule/structural, or (b) memory ≥ threshold, or (c) LLM confidence ≥ τ **and** it agrees with memory/similar-neighbours.
   Everything else → **Review queue** ("To review"), sorted by amount. Every user correction updates vendor memory and becomes an eval label.
6. **Eval harness:** a weekly replay on the last N reviewed transactions → accuracy, coverage at τ, and the confusion matrix by ledger. Change prompts or models only if the eval improves.

### 4.5 Transfers, card payments, processors
- All own-account movements post to `19000 Transfers Between Accounts`; card payments to `19300`; processor payouts to `19200`.
- Matcher: same absolute amount, opposite sign, different own accounts, |Δdate| ≤ 5 business days, using Mercury `relatedTransactions`/counterparty ids first, then scoring, with one-to-one assignment.
- **Guardrail Mercury lacks:** a daily check that each clearing ledger nets to 0 by month-end; any residual becomes a review task listing the unmatched legs.

### 4.6 AR / AP (Invoices, Bills, Customers, Vendors)
- Pull Mercury Invoicing invoices/customers and Bill Pay/recipients via banking REST/MCP (`listInvoices`, `listInvoicePayments`, `getRecipients`). Create bills in-app (with receipt/PDF extraction).
- Default GL mapping (revenue, sales tax), per-line ledger override.
- Payment applications with partial payment, adjustments (fees/write-offs) and overpayment → customer credit.
- **Cash basis:** the matched deposit's opposing lines = invoice lines (what Mercury does). **Accrual basis:** invoice posts A/R; the deposit clears A/R. Add aging reports (A/R, A/P).

### 4.7 Reconciliation
- Monthly window per cash/card ledger: statement starting/ending balance, ledger balance, difference, cleared flags.
- **Mercury accounts:** fetch the statement balance from `getAccountStatements` and auto-reconcile when the difference is 0 (same as Books).
- **CSV/OFX accounts:** the ending balance comes from the file's balance column, OFX `LEDGERBAL`, or a PDF statement parsed by an LLM → auto-reconcile if it ties; else a diff finder
  (first divergent day, duplicates, sign flips, transpositions, missing days).

### 4.8 Reports (server-computed trees, like Books)
Balance Sheet, P&L (with gross profit and grouped parents), Cash Flow **both** the direct by-counter-ledger view Mercury shows **and** a GAAP indirect statement,
General Ledger, Trial Balance, A/R and A/P aging, by-tag P&L. Periods: monthly/quarterly/annual/custom with comparison columns. Virtual retained earnings (no closing entries).
Export to CSV/XLSX/PDF. Home dashboard KPIs: net cash flow, runway/coverage, monthly build, margin, expense ratio, top ledgers, weekly trends (precomputed by `insights.recompute`).

### 4.9 Close
Close date per instance → DB trigger blocks edits in closed periods; corrections after close are reversing entries dated in the open period. A close checklist:
all transactions reviewed, clearing ledgers at 0, all accounts reconciled, uncategorized at 0, bank fees/interest posted.

### 4.10 "Ask" agent + our MCP server
- In-app chat uses Claude with **our MCP tools**. Load tool schemas progressively, as Command does. The answer gets a table plus a narrative, and offers CSV export.
- Natural-language filters work like Mercury's AI filter: the LLM fills a **typed filter schema** only, and never writes SQL.
- Our MCP server exposes Books-compatible names (`getBooksLedgers`, `getBooksLineEntries`, `listBooksJournalEntries`, `getBooksProfitAndLoss`, `getBooksBalanceSheet`,
  `getBooksCashFlow`, `categorizeBooksTransactions`, `createBooksCategorizationRule`, `bulkCreateBooksJournalEntries`, …), so prompts and skills written for Mercury Books keep working.
  Writes default to **preview → confirm**.

---

## 5. Feature-parity matrix

| Mercury Books feature | Mercury REST | Mercury MCP (no Books sub) | CSV / OFX bank | Plaid (optional) | Our build |
|---|---|---|---|---|---|
| Transaction feed | ✅ webhooks + cursor | ✅ (agent-paced) | ✅ manual upload | ✅ automatic | P1 |
| Rich metadata (card, team member, counterparty, category) | ✅ | ✅ | ❌ description + amount only | ◐ merchant name/category | P1 |
| Pending → posted | ✅ | ✅ | ❌ posted only | ✅ | P1 |
| Stable ids for dedupe | ✅ | ✅ | ◐ OFX FITID; CSV hash | ✅ | P1 |
| Statement balance for auto-reconcile | ✅ statements | ✅ | ◐ balance column/OFX/PDF | ◐ current balance only | P2 |
| Receipts / attachments | ✅ upload + read | ✅ match receipt | ❌ (upload in-app) | ❌ | P3 |
| Write-back category/note to bank | ✅ (RW token) | ✅ `updateTransaction` | n/a | n/a | P3 opt. |
| Invoices / customers (AR) | ✅ | ✅ | n/a | n/a | P3 |
| Bills / vendors (AP) | ◐ recipients | ◐ | n/a | n/a | P3 (in-app bills) |
| Payroll | ❌ | ❌ | ◐ payroll CSV/JE import | ❌ | P4 (Finch or JE import) |
| Chart of accounts, JEs, rules, tags, reports, close | built in our app | — | — | — | P1–P2 |
| AI categorization | built in our app | — | — | — | P2 |
| Command / MCP Q&A | our MCP server | Mercury MCP for raw-bank Q&A | — | — | P3 |

✅ available · ◐ partial · ❌ not available

---

## 6. CSV / other-bank quality gap and how to close it

| Gap vs Mercury-native data | Compensation |
|---|---|
| No card / team member / counterparty / spend category, so rules can only use amount and description | Merchant normalization (strip processor prefixes, store numbers, city/state, `SQ *`, `TST*`, `PAYPAL *`) → vendor memory keyed on the normalized merchant; LLM gets top-k similar reviewed txns |
| No stable ids | OFX first; else hash + occurrence index; fuzzy duplicates go to review, never silently dropped; import batches are reversible |
| Sign conventions differ per bank/export | Per-account sign setting + debit/credit column support + automatic self-check on first import |
| No pending state | Treat CSV rows as posted; on overlapping re-import, match by hash so nothing doubles |
| No statement balance → no auto-reconcile | Capture the balance column / OFX `LEDGERBAL`; or upload the PDF statement → LLM extracts the ending balance and date → auto-reconcile if it ties |
| Transfers across institutions (Mercury ↔ other bank) are two separate feeds | Clearing-account matcher across all sources with a wider date window (ACH 1–3 days); clearing ≠ 0 alert |
| Card payments from another bank | Card account as its own source (Credit Card type, liability); payments match to `19300` |
| Delayed data (manual uploads) | "Last imported" per account on Home + reminder; month cannot be closed until every account is imported through month-end |

---

## 7. Phased roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **P0 (now → Dec 31)** | Export from Books (§2); pick cutover; confirm Mercury REST token + sandbox behaviour (sign, card endpoint, relatedTransactions) | Exports on disk; open questions answered |
| **P1 Ledger core** | Schema + COA seed + `postEntry()` invariants + Mercury sync + CSV/OFX import + transfers + Transactions grid + manual JEs + BS/P&L/GL/TB | Our P&L/BS for 3 historical months tie to bank statements; trial balance = 0 |
| **P2 Automation** | Rules + vendor memory + LLM categorizer + review queue + eval harness + reconciliation + close/lock + Home dashboard | ≥ 95% of reviewed-sample categorizations correct at the chosen τ; all accounts reconciled monthly |
| **P3 Parity+** | AR/AP + aging, receipts, tags/dimensions P&L, our MCP server + Ask chat, NL filters, Mercury MCP write-back | Claude can answer "what's my margin?" via our MCP with numbers matching the UI |
| **P4 Optional** | Plaid connector, payroll (Finch or CSV JE), processor feeds (Stripe), multi-entity, accrual basis | As needed |

---

## 8. Quality guardrails (where we can beat Mercury Books)

1. **Invariants in the database:** every JE sums to 0 (deferred constraint), and no writes on or before the close date.
2. **Clearing accounts must net to 0.** A daily job lists unmatched legs (Mercury leaves these as silent balances).
3. **Cash tie-out:** each cash ledger's balance = bank-reported balance (daily for Mercury, per import for CSV). Any drift raises an alert with the first divergent day.
4. **Uncategorized aging:** Home shows the count and $ in Uncategorized and To-review by age bucket. A month can't close with any.
5. **Audit log + reversible imports:** every change records before/after; every import batch can be rolled back.
6. **Categorizer accountability:** stored evidence and confidence per decision, weekly eval, no silent model changes.
7. **Report tie-outs:** CF residual = 0; Balance Sheet balances; P&L net income = Δ retained earnings.

---

## 9. Honest cost check

| | Mercury Books | Our build |
|---|---|---|
| Subscription | **$35/mo** ($420/yr), free until Dec 31, 2026 | $0 |
| Hosting | included | ~$5–25/mo (small VPS + Postgres + backups), or $0 on an existing box |
| LLM | included | ~$1–10/mo at a few hundred transactions/month with merchant caching (most volume hits rules/memory) |
| Build | — | Weeks of engineering for P1–P2 (the core); ongoing maintenance for bank-format drift, Mercury API changes, tax-season fixes |
| Extras you gain | — | Multi-bank via CSV/OFX without Plaid fees, your own data model, stricter quality guardrails, an MCP server for your own agents, no vendor lock-in |

**Verdict:** on cost alone $35/mo is cheap, so the build only pays off if you value owning the ledger, mixing banks without Plaid, or using it as a Maslow product or demo.
Alternatives to weigh: keep Books and export monthly via MCP; or buy an engine such as **Teal** (what Books appears to run on; pricing not public), Bigcapital or Akaunting (licensing caveats in research/03 §8).

---

## 10. Decisions to make (none block P0)
1. Cutover date and basis (cash, like today, or accrual).
2. Auto-accept policy: confidence threshold τ and whether LLM-only suggestions ever auto-post.
3. Hosting: local machine with polling, or a VPS with webhooks.
4. Whether to add Plaid (cost per item) or stay CSV/OFX for non-Mercury banks.
5. Whether to write categories back to Mercury (requires a write scope; a convenience only).
