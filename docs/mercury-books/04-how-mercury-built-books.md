# How Mercury Built Books (reverse-engineered)

> Built from three sources: the live app (`research/00`), Mercury's public API and MCP docs (`research/01`), and the help center (`research/02`).
> Labels: **[OBSERVED]** seen live in the app or its network traffic · **[DOC]** stated by Mercury · **[INFERRED]** our reading of the evidence.
>
> ⚠️ The `backend.mercury.com/books/*` endpoints quoted here were captured from the logged-in web app. They are **evidence of the data model only**.
> They are session-authenticated, undocumented, can change without notice, and require a Books subscription. **Never build on them.**
> The supported surfaces are the public REST API (`api.mercury.com/api/v1`) and the MCP server (`mcp.mercury.com/mcp`).

---

## 1. System map

```
                         ┌──────────────────────── app.mercury.com (React SPA) ────────────────────────┐
                         │ Product switcher: Banking | Payroll | Books                                  │
                         │ Books UI: dashboard, spreadsheet grids, side panels, reports, Command chat   │
                         └───────┬───────────────────────────┬───────────────────────────┬─────────────┘
                                 │ XHR, JSON-RPC style        │                           │
                                 ▼ (mostly POST)              ▼                           ▼
        ┌──────────────────────────────────────┐  ┌─────────────────────────┐  ┌──────────────────────────┐
        │ backend.mercury.com  /books/{id}/…   │  │ command.backend…        │  │ payroll.backend…         │
        │ Mercury "Books BFF" (backend-for-    │  │ LLM agent: progressive  │  │ Mercury Payroll          │
        │ frontend): auth, org/roles, feature  │  │ tool loading over the   │  └──────────────────────────┘
        │ flags, joins banking data            │  │ same Books functions    │
        └───────┬───────────────┬──────────────┘  └───────────┬─────────────┘
                │               │                             │
   push txns,   │               │ read ledgers/JEs/reports    │  (same function set is exposed publicly as
   source accts │               ▼                             │   Books MCP tools + /api/v1/books/* REST)
                │    ┌──────────────────────────────┐         │
                └───►│ TEAL ledger engine [INFERRED]│◄────────┘
                     │ one "instance" per business  │
                     │ ledgers, journal entries,    │
                     │ line entries, source accts,  │
                     │ reconciliations, rules, tags │
                     │ reports, autocat pipeline    │
                     └──────┬───────────┬───────────┘
                            │           │
             Plaid ─────────┘           └───────── Finch (payroll: Gusto, ADP, Rippling…)
   (external banks & cards)                         Rutter / direct OAuth (Stripe, PayPal, Shopify…)
```

### Why we think the ledger engine is Teal [OBSERVED → INFERRED]
1. Endpoint literally named **`/books/{id}/plaid-teal-source-links`**.
2. Source accounts carry **`lastSyncedToTealAt`**: Mercury pushes each account's transactions to Teal and records the sync time.
3. The vocabulary matches Teal's API one-for-one: *instance*, *ledgers*, *source accounts*, *journal entries*, *line entries*, *opposing line entries*,
   *reconciliations*, *predicate rules*, *tags/tag groups*, *transaction processing tasks*, *autocat*.
4. IDs are 22-character base58 strings (Teal-style), unlike Mercury's banking UUIDs.

So Mercury did not write a general ledger from scratch. It wrote: (a) the Mercury-native data pipe into Teal, (b) the UI, (c) the AR/AP "accrual source" bridge
from Mercury Invoicing / Bill Pay, (d) the AI layers (AI filter, Command, MCP). **Buy-vs-build note:** Teal sells this engine to fintechs; pricing is not public.

---

## 2. Core data model (what every screen is a view over)

```
Organization
 └─ BooksInstance {entriesStart, accountingBasis: cash|accrual, categorizationPipeline, subscription, closeDate}
     ├─ Ledger (chart of accounts) {sortCode, name, type, subType, debitCredit, parentId,
     │        isRequired, editable, deletable, isAutocatCategory, reportCashFlow, requiredLedgerPurpose, financialAccountType}
     ├─ SourceAccount {name, type, origin: mercury|plaid|rutterCommerce|manual, ledgerId (1:1),
     │        debitCredit, businessPersonal, invertTransactionAmounts, lastSyncedToTealAt}
     │    └─ TransactionProcessingTask {status, created/updated}           ← async ingestion job per account
     ├─ Transaction (bank feed item) {amount, datetime, description, counterpartyName, postedStatus, reviewStatus,
     │        sourceAccountId, lineEntryId, opposingLineEntryIds[], externalMetadataId (→ Mercury txn),
     │        merchantType, customCategory, teamMember, cardLast4, transactionMethodKind, personal}
     ├─ JournalEntry {datetime, description, creationSource (bank feed | manual | accrual | scheduledAccrual | legacy…),
     │        isOpeningBalance, categorizationStatus, reviewStatus, autocatResult {ledgerId, method, confidence}}
     │    └─ LineEntry {ledgerId, amount (unsigned), debitCredit, description, tags[], opposingLedgerIds[],
     │             transactionId?, paymentApplications[], sortOrder, editable}
     ├─ AccrualSource (invoice | bill | payroll run) {referenceNumber, party, effectiveDate, dueDate, grossAmount,
     │        amountPaid, amountOutstanding, status, lines[{ledger, amount, description}], journalEntryIds[]}
     │    └─ PaymentApplication {lineEntry (bank deposit/withdrawal), matchedAmount, status, sourceType, adjustments[]}
     ├─ PredicateRule {conditions[1..10] AND, output: setLedger, specificity-based priority, status}
     ├─ TagGroup {name, ownership} └─ Tag {name, enabled}
     └─ Reconciliation {ledgerId, start/end, statementStarting/EndingBalance, reconciledBalance,
              reconciliationStatus, progressStatus, statementId, completedOn}   ← a linked list of monthly windows
```

**Key insight:** in Books, *a bank transaction is never itself the ledger*. It is a source document linked to one journal entry:
one line on the source account's ledger (e.g. Mercury Credit) and one or more opposing lines (the "category", possibly split).
"Categorizing" means rewriting the opposing lines. The Transactions page is a filtered view over journal entries whose `creationSource` is a bank feed.

---

## 3. Feature-by-feature: how it most likely works

### 3.1 Ingestion
- **Mercury accounts [OBSERVED + DOC]:** a first-party pipe. Within seconds of a card swipe or ACH, Mercury pushes the transaction plus rich metadata
  (counterparty, card, team member, Mercury spend category, `transactionMethodKind`, receipts, notes) into Teal. No aggregator, no import.
- **External banks and cards [DOC + OBSERVED]:** Plaid links (up to 2 years of history), and the provider decides the sync cadence.
- **Payment processors [DOC + OBSERVED]:** Stripe and PayPal via OAuth/Rutter ("commerce account links"). A processor is modeled as a *Payments* source account plus clearing ledgers
  (`10400 Payment Processor Balances`, `19200 Processor Transfers in Transit`).
- **Payroll [OBSERVED]:** Finch links → payroll runs become accrual sources (gross wages, taxes, benefits vs Payroll Clearing).
- **CSV [OBSERVED]:** only into a *manual source account*; the account stores the sign convention ("Deposits are positive/negative values" → `invertTransactionAmounts`).
- Every ingest creates a `TransactionProcessingTask`. The UI polls `latest-transaction-processing-tasks` and `categorization/metrics`
  (`total / pending / delayed / completed / notAttempted`) → an **async job queue**.

### 3.2 Auto-categorization ("Auto" badge)
Pipeline [DOC + OBSERVED]:
1. New JE posts immediately with the opposing line on **Uncategorized Cash Inflow/Outflow** (`43600` / `59900`), status `pending`.
2. A worker runs **predicate rules** (most specific wins) → **similarity/history** (same merchant, description pattern, account, past user corrections) →
   **model/LLM** over (description, amount, counterparty, Mercury metadata, COA restricted to `isAutocatCategory` ledgers).
3. Writes `autocatResult {ledgerId, method, confidence}` for audit; sets `categorizationMethod` (`ai | rule | user | matched | uncategorized`).
4. Review status stays `unreviewed` until a human marks it (keyboard shortcut in the grid). The "To review" filter is the human queue.
- Mercury's own **spend category** (e.g. "Rent & Utilities") is a model *input*, not the ledger. Banking categories and Books ledgers are separate concepts.
- `instance.categorizationPipeline` names which pipeline variant the instance runs (versioning / A-B testing).
- No human bookkeepers are included; partner firms can be hired ("Request to be matched").

### 3.3 Transfers between own accounts
- Each leg is categorized to the clearing ledger **19000 Transfers Between Accounts** [OBSERVED: both legs show that category]. A matcher pairs legs by amount and a date window
  and relinks when the second leg arrives [DOC]. Card payments go through `19300 Credit Card Payments in Transit`; bill pay through `19400 Bill Pay Clearing`.
- **Observed weakness:** this org's balance sheet shows large persistent non-zero balances in the clearing group and in Payment Processor Balances,
  plus negative total cash. Unmatched legs (e.g. transfers to an external account, processor payouts with no processor feed) are never surfaced as errors.
  → Our rebuild should treat **clearing balance ≠ 0** as a first-class review task.

### 3.4 AI filter (natural language → filter)
`infer-transaction-filters {search, page, timezone}` → LLM returns a **typed filter object** (`amount.min`, `booksSource`, `friendlyLabel`) → UI renders chips and URL params.
Safe design: the LLM never writes SQL; it only fills a schema the app already supports. Recents and suggestions are stored per user.

### 3.5 Rules
UI conditions [OBSERVED]: *all transactions* → Amount (≤, ≥, =, between), Description (case-insensitive contains);
*Mercury-only* → To/From (exact), Card, Team member, Mercury Category. Action: **set ledger** (one output). "Applies to future transactions only."
API [DOC]: AND only, at most 10 conditions, priority by specificity, no edit (delete and recreate).
→ Rules are evaluated inside the autocat worker before the model.

### 3.6 AR / AP (accrual sources + payment applications)
- Invoices are created in **Mercury Invoicing**, bills in **Bill Pay** or the Books bill form; both sync into Books as *accrual sources* with per-line ledgers
  and default GL mapping (revenue + sales tax).
- When a deposit arrives, a matcher creates a **payment application** (deposit line ↔ invoice, `matchedAmount`, adjustments) → badge `Matched`.
- On **cash basis** (this org) the matched deposit is posted **split by invoice line straight to revenue** with no A/R leg [OBSERVED in the General Ledger].
  On accrual basis the invoice posts Dr A/R / Cr Revenue on its date, and the payment posts Dr Cash / Cr A/R.
- Vendors = Mercury payment recipients (auto-created); customers = Mercury Invoicing customers.

### 3.7 Reconciliation
- One **reconciliation window per ledger per month**, chained (each window starts at the previous ending balance).
- Mercury-owned accounts **auto-reconcile** when the monthly statement is generated, because Mercury knows the true statement ending balance (`statementId`).
  If ledger balance = statement balance the month is marked reconciled (sparkle icon). External accounts need a statement (PDF extraction, per the help center).
- UI: month pills, Reconciled vs Ending balance vs Difference, running-balance register, Download statement.

### 3.8 Reports
- Computed server-side from line entries, returned as **row trees × period columns** (`period: daily|monthly|quarterly|yearly`, `includeEmpty`, `includeOnlyClosed`).
- **Retained earnings are virtual**: `calculatedRetainedEarnings[]` / `calculatedCurrentYearEarnings[]` are computed per period, so there are no closing entries
  and back-dated edits flow through automatically.
- "Cash Flow Analysis" is a **direct cash-by-counter-ledger** report (starting cash → movement grouped by opposing ledger → ending cash), not a GAAP
  operating/investing/financing statement. Cash ledgers are the ones with `reportCashFlow = true`.
- Home dashboard KPIs (precomputed `insights`): net cash flow, coverage (runway), monthly build, net margin, expense ratio, top expense/revenue ledgers, weekly trends.

### 3.9 Close / period lock
Settings → Books Details → **Close date** → "Ready to close the books…?" modal. Entries on or before the date become locked; reports can be limited to closed periods
(`includeOnlyClosed`). Not available through the API or MCP [DOC].

### 3.10 Command (AI agent) and Books MCP
- Command [OBSERVED]: the agent first loads "skills" or resources (`accounting_setup`, `books_statements`) and tool schemas on demand (progressive disclosure),
  then calls the same functions that the public MCP exposes (e.g. income-statement range with `includeOnlyClosed`, `includeEmpty`), computes ratios itself,
  and returns markdown with tables (copy/download CSV), a narrative and feedback buttons. Conversations can be scheduled (`/schedules/availability`).
- Books MCP [DOC]: the same function set (about 20 read tools, about 15 write tools) behind OAuth scopes at `mcp.mercury.com/mcp`, **only with an active Books subscription**.

### 3.11 Platform & UX infrastructure [OBSERVED]
LaunchDarkly (flags per org and user, proxied via `ldr.mercury.com`), Sentry, first-party analytics proxy, device fingerprinting, separate payroll and agent services.
Spreadsheet-grade data grid (virtualized rows, cell selection, copy/paste, undo/redo, staged "N pending" edits), deep-linkable side panels, ⌘K global search.

---

## 4. What we did **not** observe live (help-center-derived or inferred)
Not exercised, to avoid writing to the real books: the CSV column-mapping screen (gated behind creating a manual account), split editing with multiple lines,
transfer match/unmatch, the bulk-select action toolbar, per-account row menus (unlink, edit), the Plaid link flow, invoice creation, the Credit card tab detail,
rule "more save options", journal-entry CSV import format, the subscription management page. Mercury's demo environment (`demo.mercury.com/books/signup`, per the help center) would be a safe place
to explore these, but signing up creates an account, so it is the user's call.
