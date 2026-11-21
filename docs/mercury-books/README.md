# Mercury Books: Reverse-Engineering Dossier

Research date: **2026-11-21**. Purpose: understand Mercury Books well enough to rebuild it as our own web app ("Maslow Books"),
fed by a Mercury bank account (API/MCP) and CSV/OFX files from other banks, at equal or better bookkeeping quality.

## 1. Documents

| # | File | What it is |
|---|---|---|
| — | **[05-rebuild-blueprint.md](05-rebuild-blueprint.md)** | **Start here.** Architecture, data model, pipelines, parity matrix, CSV gap, roadmap, cost check, export plan |
| — | [04-how-mercury-built-books.md](04-how-mercury-built-books.md) | How Books works internally: Teal ledger engine + Plaid + Finch + LLM layers, feature-by-feature |
| 00 | [research/00-live-app-walkthrough.md](research/00-live-app-walkthrough.md) | Page-by-page notes from the live app, including the observed API request/response *shapes* (field names only) |
| 01 | [research/01-mercury-mcp-and-api.md](research/01-mercury-mcp-and-api.md) | Mercury MCP (banking + Books tools), REST API, auth, webhooks, field reference, gaps |
| 02 | [research/02-mercury-books-public-features.md](research/02-mercury-books-public-features.md) | Public feature inventory from 36 help articles, pricing, competitor comparison |
| 03 | [research/03-bookkeeping-engine-architecture.md](research/03-bookkeeping-engine-architecture.md) | Engine design: schema SQL, ingestion, dedupe, transfers, categorization, reconciliation, reports, OSS references, stack |
| ref | [reference/chart-of-accounts-template.md](reference/chart-of-accounts-template.md) | Mercury's 183-ledger default chart of accounts, ready to seed |

## 2. Executive summary

- **What Books is:** a Mercury-branded UI and data pipe on top of a third-party double-entry engine, almost certainly **Teal**.
  The evidence: an endpoint named `plaid-teal-source-links`, `lastSyncedToTealAt` on every source account, and Teal's vocabulary throughout.
  Plaid connects outside banks, **Finch** connects payroll, Rutter/OAuth connects Stripe and PayPal, and Mercury's own transactions are pushed in first-party with rich metadata.
- **How it stays "automatic":**
  - Every transaction posts a balanced journal entry to *Uncategorized* immediately.
  - An async pipeline (rules → similarity/history → AI model) rewrites the opposing line and stores `{method, confidence}`.
  - Transfers go through clearing accounts.
  - Invoices and bills are "accrual sources" matched to deposits through payment applications.
  - Mercury accounts auto-reconcile monthly because Mercury owns the statement.
  - Reports are server-computed trees with virtual retained earnings.
- **AI surfaces:**
  - NL→typed-filter on the Transactions grid.
  - **Command**, an agent that progressively loads Books tools and skills.
  - **Books MCP**, the same functions exposed publicly at `mcp.mercury.com/mcp`.
- **The catch for replacing it:** Books MCP and the Books API **require an active Books subscription** ($35/mo, free until Dec 31, 2026).
  - The replacement must sync from the **Mercury banking REST API**. Banking MCP is optional, for write-back and agent Q&A.
  - The replacement should expose **its own MCP server** with Books-compatible tool names.
  - **Export everything from Books before the trial ends** (blueprint §2).
- **Quality:** this org's Mercury ledger has uncleaned transfer and processor clearing balances and negative cash, so don't import it as truth.
  Set opening balances from statements; treat Mercury's categorizations as training labels.
- **Cost honesty:** $35/mo is cheap. The rebuild pays off through ownership, multiple banks without Plaid, stricter quality checks and a reusable MCP, not through the subscription savings alone.

## 3. What the browsing did (and didn't) change in the Mercury account

The exploration was read-only for the books themselves: no transactions, rules, ledgers, invoices, bills, tags or settings were created, edited or deleted, and
every form opened (bill, journal entry, rule, ledger, manual account, tag, close-date) was cancelled. Side effects that did happen:

1. **One Command conversation** was created by asking the suggested prompt "What's my profit margin…" (visible in Command history).
2. **One AI-filter "recent"** ("Imported over $500") was recorded in the Transactions filter history.
3. **"Download report"** was clicked once on the Balance Sheet. It saved a balance-sheet `.xlsx` (Jan 31 – Nov 21, 2026) to `~/Downloads`.
   The file contains real balances; keep it or delete it.
4. A temporary in-page script recorded API *response shapes* (field names, never values). It was gone once the tab closed.

## 4. Reconciling conflicting findings

| Topic | Help center / docs said | Live app showed | Resolution |
|---|---|---|---|
| Period close/lock | Not documented in the UI; not available through the API | **Settings → Books Details → Close date** with "Ready to close the books…?" modal | Close exists (UI only). Mirror it as a DB lock |
| Entry start date | Jan 1, 2025 or Jan 1, 2026 by default | This instance starts **Nov 1, 2022**; editable | Configurable per instance |
| Tag groups | "Department" only vs "Client or Contractor" (MCP doc) | Only **Department** (`ownership` field suggests system groups) | One default group; users can add more |
| Rule conditions | API: 7 types; legacy rules had "exclude" | UI: Amount, Description (all txns); To/From, Card, Team member, Category (Mercury-only). One action: set ledger. No exclude | We add split/exclude/personal actions |
| Splits | "No % splits or remainder auto-fill" | Detail panel has a multi-row **Line items** table; JE editor has free lines | Fixed-amount splits only in Books; we add % splits |
| CSV sign convention | Undocumented | Manual account setting: "Deposits are positive / negative values" (`invertTransactionAmounts`) | Per-account setting |
| Accounting basis | Chosen once; support changes it | "Cash · contact support to change" | Instance-level, effectively immutable |
| Books API / MCP availability | 03 said "announced, not released" | 01 and 02: released Nov 18, 2026, subscription-gated | Released but gated (03 corrected) |
| Mercury `amount` sign, date filters | 03 listed as unverified | 01: + = money in; `postedStart/postedEnd`; `relatedTransactions` | Resolved (03 corrected) |
| Payroll provider | Help center: Gusto integration | Network: **Finch** payroll links | Gusto likely reached through Finch |

## 5. Not observed (help-center-derived or inferred)
CSV column-mapping screen, editing a split, transfer match/unmatch, bulk-select toolbar actions, account row menus, the Plaid link flow, invoice creation,
the Credit card tab, rule "more save options", the journal-entry CSV import template, and the subscription page. To see these safely, use Mercury's demo
(`demo.mercury.com/books/signup`); signing up creates an account, so that's your call.

## 6. Status / next steps
- **Done:** live walkthrough, 3 research streams, how-it-works analysis, rebuild blueprint, COA seed (branch `docs/mercury-books-reverse-engineering`, local commits, not pushed).
- **Next (P0, before Dec 31, 2026):** export Books data through the Books MCP/API (blueprint §2), then decide whether to cancel before billing starts Jan 1, 2027.
- **Caveat for seeding the categorizer:** this org has **no rules** and almost every categorization is `Auto`, with few human-reviewed entries.
  Vendor memory will start thin, so plan an initial review pass of a month or two to build reliable labels.
- **Open decisions:** blueprint §10. **Unverified API details:** research/01 §5, research/03 "Open questions".

## 7. Privacy note
These docs contain no account numbers beyond the last-4 digits Mercury itself displays, no customer or vendor contact details, and no real balances
(illustrative figures only). Screenshots were viewed during research but deliberately **not saved**, because they show names, emails and addresses.
