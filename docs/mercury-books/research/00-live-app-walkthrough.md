# Mercury Books — Live App Walkthrough (field notes)

> Captured 2026-11-21 in Chrome while logged in. Read-only exploration: nothing was created, edited,
> submitted or deleted. Dollar amounts below are illustrative only; account numbers are masked to last-4
> as Mercury itself displays them. API shapes record **field names and types only, never values**.

## 0. App shell & navigation

URL pattern: `https://app.mercury.com/books/{booksInstanceId}/<page>?startDate=MM-DD-YYYY&endDate=MM-DD-YYYY`

- Top-left product switcher: **Banking | Payroll | Books** (Books is a separate "product surface" over the same org).
- Left nav (Books):
  - Home
  - Command (Mercury's AI agent surface; `command.backend.mercury.com`)
  - Transactions
  - Invoices → Customers
  - Bills → Vendors
  - Payroll
  - Journal Entries
  - Reports → Balance Sheet, Profit & Loss, Cash Flow Analysis, General Ledger
  - Reconciliation
  - Chart of Accounts
  - Rules
  - Accounts
  - Settings → Books Details, Tags, Tag Groups
  - Share feedback
- Header: page title, period badge (e.g. "Last month · Pending close"), **+ Add** menu, search, keyboard-shortcut help, user avatar.
- A horizontally scrolling **month timeline** (Jan 2025 → Dec 2026) is the global period picker; selecting a month sets `startDate`/`endDate` query params.

### Infrastructure observed (network)
| Host | Purpose (inferred) |
|---|---|
| `backend.mercury.com` | Main JSON API. Books endpoints live under `/books/{instanceId}/…`. Calls are **XHR, mostly `POST` with JSON bodies even for reads** (RPC-style, not REST). |
| `command.backend.mercury.com` | AI "Command" agent backend (`/openapi/chats/list`, `/api/command/schedules/availability`). |
| `payroll.backend.mercury.com` | Separate payroll service (`/api/internal/v1/payroll/organizations/{id}/state`). |
| `ldr.mercury.com` | LaunchDarkly relay proxy — feature flags evaluated per org+user context. |
| `*.ingest.us.sentry.io` | Sentry error/perf monitoring. |
| `acdn.mercury.com`, `aapi.mercury.com` | Analytics/CDP (first-party proxied). |
| `fp.mercury.com` | Device fingerprinting (fraud). |

### Strong implementation clue: Teal + Plaid
Endpoint names map 1:1 onto the vocabulary of **Teal** (teal.dev, an embedded-accounting / "ledger-as-a-service" API):
`/books/{id}/instance`, `/ledgers`, `/source-accounts`, `/journal-entries`, line entries with `opposingLineEntryIds`,
`/predicate-rules/list`, `/tags`, `/tag-groups`, `/all-last-completed-reconciliations`, `/latest-transaction-processing-tasks`,
and explicitly **`/plaid-teal-source-links`**. Conclusion: Mercury Books is very likely a Mercury-branded UI over Teal's
double-entry engine (one Teal *instance* per business), with Plaid used to connect non-Mercury accounts and Mercury's own
bank/card data pushed in as first-party source accounts. `commerce-account-links` suggests Stripe/Shopify-style payment-processor feeds
(the Home page shows a "Payment Processor Balances" cash account).

## 1. Home (dashboard) — `/books/{id}`
Endpoints on load: `/books/{id}/instance`, `/categorization/metrics`, `/insights`, `/ledgers`,
`/all-last-completed-reconciliations`, `/source-accounts`, `/plaid-teal-source-links`,
`/organizations/{id}/commerce-account-links`, `/latest-transaction-processing-tasks`.

Three cards for the selected period, each with a "view" deep-link:
- **Cash** → Cash Flow Analysis. Net cash flow (+% vs prior period), $ in / $ out, **Coverage** (runway in months),
  **Monthly build** (avg monthly net cash), weekly net-cash-flow trend line, cash-in vs cash-out weekly bars,
  **Total cash as of period end** broken down **by ledger account** (every bank/savings account as its own ledger,
  plus "Payment Processor Balances").
- **Expenses** → P&L. Total expenses (+% vs prior), **Net margin**, **Expense ratio** (expenses / revenue),
  ranked list by expense ledger account with $ and % share bars.
- **Revenue** → P&L. Total revenue (+% vs prior), weekly revenue trend, breakdown by income ledger account
  (Sales Revenue, Credit Card Rewards and Cashback, Interest Income).
- "Insights updated" indicator → insights are precomputed server-side (`/insights`) rather than computed in the browser.

## 2. Transactions — `/books/{id}/transactions`
- Tabs: **All | Bank | Credit card** (filter by source-account type).
- Toolbar: **Review** dropdown (review-status filter), **Filters**, **Categorization method** filter,
  **Import transactions** split-button (CSV/other import), search.
- Grid columns: row #, checkbox (bulk select), Date, Account (source account, e.g. "Mercury Credit",
  "Mercury Checking ••8355"), **Ledger account** (the category = opposing ledger), Description (merchant/counterparty),
  Tags, Amount, row chevron → detail panel. All columns sortable.
- Each ledger-account cell carries a **categorization-method badge**: `Auto` ("Auto-categorized") or
  `Matched` ("Matched to a bill or invoice"); filter suggests further methods (rule, manual).
- Inline editing is **staged**: footer shows "N pending · Discard changes" → edits are batched client-side and saved together.
- Sign convention: amounts are shown from the perspective of the source account (card charges positive on the credit-card
  account; transfers out of checking negative).
- Internal transfers appear as **two rows** (one per account) both categorized to **Transfers Between Accounts**
  (a clearing account) — not auto-netted into one entry.

### Transaction detail panel (`?transactionId=…`)
- Header: amount + direction badge ("Money out"/"Money in"); toolbar: prev/next, edit, comment(?), delete, link/match, open full page, expand, close.
- **Transaction tab**: Account, Type (Credit Card/ACH/…), Date, Description, Memo, **Line items** table
  (Ledger account | Amount | Memo | Tags) → supports **splits** across multiple ledger accounts;
  **Card transaction metadata** box (To/From, Team member, Card ••last4, Mercury's own spend **Category**, e.g. "Rent & Utilities").
- **Journal Entry tab**: the generated double-entry: Date, Description, Line entries (Ledger account | Debit | Credit | Memo)
  with totals. Example: credit-card purchase → Cr *Mercury Credit* (liability), Dr *Utilities, Phone, and Internet* (expense).

### API: transaction ↔ journal entry model
`POST /books/{id}/journal-entry` body `{journalEntryId, expand[]}` returns:
```
journalEntry { id, description, datetime, creationDate, lineEntryIds[], isOpeningBalance, creationSource,
  categorizationStatus, reviewStatus,
  autocatResult { id, ledgerId, method, confidence, createdAt },          # AI/auto categorization audit
  lineEntries[] { id, amount, debitCredit, description, ledgerId, ledgerName, transactionId, datetime,
                  editable, journalEntryId, journalEntryDescription, categorizationStatus,
                  paymentApplications[], tags[], sortOrder,
                  transaction { id, amount, datetime, description, postedStatus, reviewStatus, journalEntryId,
                                sourceAccountId, ledgerId, lineEntryId, opposingLineEntryIds[], personal,
                                externalMetadataId, counterpartyName, customCategoryId, customCategoryName,
                                merchantType{category,display,icon}, teamMemberId, teamMemberName,
                                transactionMethodKind, cardLastFourDigits } } }
```
Key design facts this reveals:
1. A **bank transaction is a first-class object** linked to exactly one line entry (`lineEntryId`, on the source account's ledger)
   and one-or-more **opposing line entries** (`opposingLineEntryIds[]` → splits).
2. Every transaction has `postedStatus` (pending/posted), `reviewStatus` (unreviewed/reviewed) and `categorizationStatus`.
3. `personal: boolean` → transactions can be flagged personal (excluded / owner draw).
4. `externalMetadataId` links back to the Mercury banking transaction; Mercury's own `customCategory*` and
   `merchantType` are **inputs** to the categorizer, distinct from the ledger account.
5. `autocatResult.method` + `confidence` → a model produces a ledger suggestion with confidence; low confidence likely
   lands in the review queue.
6. `paymentApplications[]` on line entries → how bank deposits are **applied to invoices/bills** (AR/AP matching).

Other calls seen: `POST /organizations/{id}/get-ar-customers` (AR customers: arCustomerId, email, name, address, deletedAt, latestPaidAt),
`POST /books/{id}/ap-vendors` (vendors keyed by banking `recipientId` + `transactionPartyId`, name, nickname, isBusiness, address),
`POST /books/{id}/categorization/metrics` → `{instance:{total,pending,delayed,completed,notAttempted}}` (categorization job pipeline counters),
`POST /books/{id}/latest-transaction-processing-tasks` → `{transactionProcessingTasks[]}` (async ingestion jobs).

### Transactions toolbar details
- **Review** filter: `To review` / `Reviewed`.
- **Categorization method** filter: `Auto` (model), `Rule`, `Manual`, `Matched` (to bill/invoice), plus `Uncategorized`.
- **Filters** menu dimensions: AI Filter (Beta), Date, Account, Ledger account, Description, Amount, Review, Categorization method, Source.
- **AI Filter (Beta)**: free-text box ("Describe the transactions you're looking for") + suggestions
  ("Needs review this month", "Incoming over $500", "Uncategorized bank transactions") + recents + thumbs feedback.
  Flow: `POST /books/{id}/infer-transaction-filters {search, page, timezone}` → LLM returns structured
  `filterPayload {amount{min}, booksSource, friendlyLabel}` → UI renders chips ("≥ $500.00", "Source: External") and URL params
  (`?amount=>=500&source=external`) → list re-queried. `record-transaction-filter-recent` stores history; `suggest-transaction-filters` returns
  `{suggestions[], recents[]}`. **Pattern: NL → typed filter object, never NL → SQL.**
- The transaction grid itself is fed by `POST /books/{id}/journal-entries` with filter params
  (`minAmount`, `journalEntrySort`, `creationSources[]`, `ledgerIdGroups[][]`, `expand[]`) and cursor pagination
  (`nextPageToken`, `prevPageToken`, `totalCount`). I.e. **the "transactions" view is a view over journal entries whose creationSource is a bank feed**.
- **Import transactions** requires a *manual source account* first ("Add a manual account before importing transactions").
- Global **+ Add / Import** menu: Create → Journal entry, Invoice, Bill, Rule, Tag, Tag group; Import → Journal entries; Add → Ledger account, Customer, Vendor.

## 3. Invoices (AR) — `/books/{id}/invoices`
- Grid: Invoice #, Customer, Date, Due date, Status (Paid/…), Amount, Outstanding; Filters; **Create invoice** (split button).
- Gear → **Edit GL account mapping**: "default GL accounts used when invoices are imported automatically" —
  *Default revenue account* (e.g. Sales Revenue) and optional *Default sales tax account* (Sales Taxes Payable). Applies to future invoices.
  API: `POST /books/{id}/invoicing/connection` → `{integrationId, config{ledgers{revenue, salesTax}}}`.
- Invoices originate in **Mercury Invoicing** (banking-side AR product) and are imported automatically into Books.
- Invoice detail: Details tab (number, status, customer, amount, invoice date, due date, **line items with ledger account per line**,
  outstanding balance, attachment PDF/PNG/JPEG, note) and **Payments** tab (the bank deposit(s) applied to it).
- API: `POST /books/{id}/accrual-sources {type, expand[]}` — **invoices and bills are both "accrual sources"**:
  ```
  records[] { id, externalId, referenceNumber, externalPartyId{tag,contents}, type, status, displayStatus,
              effectiveDate, dueDate, grossAmount, amountPaid, amountOutstanding,
              lines[] { id, accrualSourceId, externalId, accountId, lineNumber, description, amount },
              journalEntryIds[],
              paymentApplications[] { paymentApplicationId, matchedAmount, status, sourceType, adjustments[],
                                      lineEntry { lineEntryId, lineEntryDescription, lineEntryAmount, journalEntryId, journalEntryDescription } } }
  ```
  → an invoice posts an accrual JE (Dr A/R, Cr Revenue [+ Cr Sales tax]); a bank deposit is linked via a **payment application**
  (Dr Cash, Cr A/R) which is why the deposit shows the `Matched` badge. Supports partial payments (`matchedAmount`) and adjustments (write-offs/fees).
- `POST /books/{id}/invoicing/non-usd-invoice-count` → multi-currency guard.

### Customers — `/books/{id}/invoices/customers`
Name, Email; detail panel (name, email); **Add a customer**. API `POST /organizations/{id}/get-ar-customers`
(org-level, shared with Mercury Invoicing): arCustomerId, email, name, address, deletedAt, latestPaidAt.

## 4. Bills (AP) — `/books/{id}/bills`
- Grid: Bill #, Vendor, Date, Due date, Status, Amount, Outstanding. Empty state "No bills yet".
- **Create bill** form: Bill number (optional), Vendor (select), Bill date, Due date, Line items (Description | Ledger account | Amount, add/remove rows, total),
  Attachment (PDF/PNG/JPEG), Note; actions **Save as draft**, **Create**, "Save and create another" (⌘⇧↵). Minimize (⌘↵) keeps a draft docked.
- Bills are accrual sources too (Dr Expense, Cr A/P; payment: Dr A/P, Cr Cash / via `19400 Bill Pay Clearing`). `instance.hasMercuryBills` flag → Mercury Bill Pay feeds bills in.

### Vendors — `/books/{id}/bills/vendors`
"Payment recipients automatically appear as vendors in Books." Columns: Name, Email, Type (Business/Personal), Address. **Add a vendor**.
API `POST /books/{id}/ap-vendors` → vendors keyed by banking `recipientId` + `transactionPartyId`.

## 5. Payroll (in Books) — `/books/{id}/payroll`
Empty state "Payroll account will show up here when it's connected" + **Connect payroll**. Columns: Pay period start, Pay period end, Run type,
Posting date, Status, Cash requirement, **Fully loaded cost**. API `POST /books/organizations/{id}/finch-payroll-links` →
**Finch** (unified payroll API: Gusto, Rippling, ADP, Justworks…) is used to pull payroll runs and post payroll journal entries
(Salaries/Payroll Taxes/Benefits expense vs Payroll Clearing / Wages Payable).

## 6. Manual Journal Entries — `/books/{id}/manual-journal-entries[/asset|/liability|/equity|/revenue|/expense]`
- Tabs: All, Assets, Liabilities, Equity, Revenues, Expenses (filter by ledger type via `ledgerIdGroups`).
- Grid: Date created, Date, Description, Debit ledger account, Credit ledger account, Amount; Filters; export (download) button.
- Opening balances are manual JEs: Dr bank ledger / Cr **80100 Opening Balance Retained Earnings** dated at books start.
- **Create journal entry** panel: Date, Description, Line items (Ledger account | Debit | Credit | Tags; add/remove), totals; Save disabled until balanced;
  "More save options". **Import → Journal entries** (bulk CSV).
- API: same `/journal-entries` endpoint with `creationSource` = manual.

## 7. Rules — `/books/{id}/rules`
- Empty state "Create your first rule to categorize transactions automatically." API `/predicate-rules/list`; also loads `/custom-categories/list`.
- **Create categorization rule** panel: **If** [Condition] (+ add condition, AND) → **Then** [Enrichment = ledger account picker over the full COA].
  Footer: "Applies to future transactions only." (+ More save options, presumably "apply to existing").
- Condition types:
  - *All transactions*: **Amount** (at most / at least / equal to / between), **Description** (case-insensitive contains).
  - *Mercury transactions only*: **To/From** (counterparty, exact), **Card** (specific debit/credit card), **Team member** (who spent),
    **Category** (Mercury custom spend category).
  → Rules are **predicates over enriched bank-transaction metadata**, which is richer for first-party Mercury data than for Plaid/CSV feeds.

## 8. Chart of Accounts — `/books/{id}/chart-of-accounts`
- Tabs All/Assets/Liabilities/Equity/Revenues/Expenses; Filters; export; **Add ledger account** (+ import).
- Columns: Ledger code, Ledger account, Type, Subtype, Debit/credit (normal balance), Opening balance.
- Detail panel: code, name, type, subtype, debit/credit, **Parent**, opening balance; linked bank ledgers show a link icon and are not deletable.
- API `POST /books/{id}/ledgers` → `ledgers[] {id, name, debitCredit, editable, isRequired, deletable, isAutocatCategory, reportCashFlow, sortCode, subType, type, createdAt}`.
  - `isAutocatCategory` = ledger is a valid target for the auto-categorizer (restricts the model's label space).
  - `reportCashFlow` = which ledgers are "cash" for cash-flow reporting.
  - `isRequired`/`deletable` = system ledgers (clearing accounts, retained earnings) are protected.
- Default template (183 ledgers incl. one per bank/card account). Codes: 1xxx/10000–18000 assets, 19xxx transfer/clearing, 2xxxx liabilities,
  3xxxx equity, 41xxx–43xxx revenue/other income, 51xxx COGS, 53xxx–56xxx opex, 59xxx–60xxx other expense/income tax, 80xxx retained earnings.
  Full list in `../reference/chart-of-accounts-template.md`.

## 9. Accounts (source accounts) — `/books/{id}/accounts`
- Chips: All, Mercury, Bank, Credit, Payments, Payroll. Rows: account name, "Synced via Mercury", Status (Synced), Type (Bank/Credit…), kebab menu.
- **Add account** menu: *Add* → **Manual source account**; *Link* → **Bank account**, **Credit or other account** (Plaid), **Payroll or payment processor** (Finch / commerce links e.g. Stripe).
- Manual source account form: Account name, Opening balance (optional), Account type (**Bank Account, Prepaid Card, Payments** [Stripe/PayPal/Square],
  **Credit Card, Loan, Treasury**, …), Business vs Personal, **Manual import format: "Deposits are positive values" / "Deposits are negative values"** (CSV sign convention).
- API `POST /books/{id}/source-accounts` → `accounts[] {id, name, businessPersonal, debitCredit, ledgerId, type, origin, invertTransactionAmounts, lastSyncedToTealAt{tag,contents}}`
  — **`lastSyncedToTealAt` confirms Mercury pushes each source account's transactions into Teal.** `invertTransactionAmounts` implements the sign-convention option.
  `latest-transaction-processing-task {sourceAccountId}` → `{id, sourceAccountId, status, createdDatetime, updatedDatetime}` (per-account ingestion job).
- `POST /books/{id}/instance` → `{entriesStart, name, subscription, earliestJournalEntryDatetime, latestJournalEntryDatetime, accountingBasis, categorizationPipeline,
  notificationStatuses[], hasMercuryBills, agingReportsEnabled}` — `accountingBasis` (cash/accrual) and `categorizationPipeline` are per-books settings.

## 10. Reconciliation — `/books/{id}/reconciliations/{ledgerId}/reconciliation/{reconciliationId}`
- Account picker (searchable, grouped "Bank accounts", each showing "Auto-reconciled"); gear = Edit source account; **+ Add**.
- Year selector + month pills Jan…Oct + "November – Now" (open period). Sparkle icon on a month = auto-reconciled.
- Month summary: status chip, **Reconciled Balance**, **Ending Balance** (statement), **Difference**; **Download statement**.
- Grid: Date, Description, Ledger account, Amount, **running Balance**; Filters; bulk select; inline re-categorization (staged "N pending").
- API:
  - `POST /reconciliations {ledgerId, sort[]}` → `reconciliations[] {id, ledgerId, startDatetime, endDatetime, reconciledBalance, statementStartingBalance,
    statementEndingBalance, reconciliationStatus, progressStatus, completedOnDatetime, statementReconciliation{statementId, reviewStatus}, finalReconciledBalance}`
    + `acknowledgedPlaidReconciliationNotification`.
  - `POST /all-last-completed-reconciliations` → map ledgerId → last completed reconciliation (drives Home "reconciled through" state).
  - `POST /reconciliation-journal-entries {reconciliationId}` and `POST /unreconciled-journal-entries {ledgerId}`.
- **Why Mercury can auto-reconcile**: for first-party accounts it owns the statement (`statementId`), so statement ending balance is known; when
  ledger balance == statement ending balance for the month, the period is marked reconciled with no human step. Plaid/CSV accounts need a user-entered statement balance.
- Observed: card payments from checking are categorized to **Transfers Between Accounts** (clearing), cashback to **Credit Card Rewards and Cashback**.

## 11. Reports — `/books/{id}/reports/{balance-sheet|profit-and-loss|cash-flow-analysis|general-ledger}`
Shared report chrome: two summary charts on top, **frequency** (Annual / Quarterly / Monthly / Custom), year picker, month pills,
expand/collapse-all, **Download report** (file export), sticky first column, current period labelled "MTD", Total column on P&L.
Reports are **server-computed trees**; the browser only renders.

- **Balance Sheet** — charts: Working capital line; stacked bars Current assets / Long-term assets / Liabilities / Equity.
  `POST /balance-sheet-range {period, rangeStart, rangeEnd, includeEmpty}` →
  `balanceSheetPeriods { periods[], records[] {name, type, kind, debitCredit, amounts[], totalAmounts[], children[] (recursive)},
  retainedEarningsMetadata { calculatedRetainedEarnings[], calculatedCurrentYearEarnings[] } }`.
  → Retained earnings / current-year earnings are **computed on the fly** per period (no year-end closing entries).
  Sections: Assets (Current → each cash ledger; Non-current → Fixed assets, Security deposits; **Transfers Between Accounts** group:
  Transfers Between Accounts, Processor Transfers in Transit, Credit Card Payments in Transit), Liabilities, Equity.
  **Quality observation**: the clearing group and "Payment Processor Balances" carry large persistent non-zero balances and total cash is negative —
  i.e. unmatched transfer legs / processor payouts left uncleaned by the automation. A rebuild should surface clearing-account balances ≠ 0 as review tasks.
- **Profit & Loss** — chart: Revenue / Expenses / Net profit bars per period.
  `POST /income-statement-range {period, rangeStart, rangeEnd, includeEmpty}` → `incomeStatementPeriods { periods[], records[] {name, type, kind,
  debitCredit, amounts[], totalAmounts[], children[] {ledgerId, name, sortCode, subType, type, kind, amounts[], totalAmounts[]}} }`.
  Layout: Operating Revenues → Cost of Goods Sold → **Gross Profit** → Operating Expenses (grouped by parent ledger, e.g. Technology → Software and Subscriptions,
  Insurance → Business/Other Insurance, Professional Services → Legal) → Operating income → Other income/expense → Net income.
- **Cash Flow Analysis** — charts: Ending balance line; Movement bars. *Not a GAAP indirect cash-flow statement*: it is a **direct "cash by counter-ledger"** view:
  Starting Balance (per cash ledger) → Movement grouped by the opposing ledger (Transfers, Owner contributions/draws, each revenue/expense ledger…) → Ending Balance.
  `POST /cash-flow-range {period, rangeStart, rangeEnd}` → `cashFlowReportPeriods { periods[], startingCashBalances[], endingCashBalances[],
  startingBalances[] {ledgerId, ledgerName, sortCode, cashBalances[], totalCashBalances[]}, endingBalances[] {…}, cashFlowLedgers[] {ledgerId, name, netCashFlows[], totalNetCashFlows[]} }`.
  Cash ledgers are those with `reportCashFlow = true`.
- **General Ledger** — grid: Date, Ledger account, **Contra accounts**, Memo, **Vendor / customer**, Debit, Credit; Filters; date preset ("This Month"); export.
  `POST /line-entries {startDate, endDate}` → `lineEntries[] {id, amount, debitCredit, description, ledgerId, ledgerName, transactionId, datetime, editable,
  journalEntryId, journalEntryDescription, categorizationStatus, opposingLedgerIds[], paymentApplications[], tags[], sortOrder}` + `nextPageToken`.
  Observed: a deposit matched to an invoice is posted **split by invoice line straight to Sales Revenue** (no A/R leg) → consistent with **cash basis**.

## 12. Settings
- **Books Details** — Start date (start of entries, editable), **Accounting basis** (Cash; "contact support" to change → it's a fundamental instance setting),
  **Close date** (Edit → modal "Ready to close the books…? Your reports will show that entries through this date are reviewed, categorized, and reconciled."
  with a closing date → **period lock**), Books subscription (plan badge, e.g. Free trial; Manage subscription), Users (N users have access; Manage access → org roles),
  **Work with an accounting partner** (Request to be matched → bookkeeper marketplace).
- **Tags** — "Create a tag to organize and report on activity." Create tag form: Tag group (e.g. Department) + Tag name. API `/tags {includeDisabled}` → tags can be disabled, not deleted.
- **Tag Groups** — Name, Created at, Tags; default group **Department** (`ownership` field → system vs user-owned). Create tag group. Tags are applied per line entry (`lineEntries[].tags[]`) → class/department tracking.

## 13. Command (AI agent, Beta) — `/books/{id}/command[/{conversationId}]`
- Chat UI: "Where do you want to start?", prompt chips ("What's my revenue?", "How is profit trending?", "What's my profit margin?"), conversation history, new conversation.
- Visible "thought process" shows an **agent with progressive tool loading**: it loads resources/skills named like `accounting_setup`, `books_statements`,
  fetches tool schemas, then calls Books functions ("Fetching accounting active general ledger", "Fetching income statement range" with params
  `includeOnlyClosed`, `includeEmpty`), computes ratios, and considers a "canonical chart" schema for visual output.
- Answer: heading, formula line, markdown table (Copy table as CSV / Download table as CSV), narrative drivers; actions: copy, **download conversation as PDF**, like/dislike.
- Backend `command.backend.mercury.com` (`/openapi/chats/list`, `/api/command/schedules/availability` → scheduled/recurring agent tasks).
  The same Books functions are what the public **Books MCP** exposes.

## 14. Cross-cutting UX patterns
- **Spreadsheet-grade grids** everywhere (keyboard shortcuts dialog, ⌘/): arrow-key cell nav, Shift-extend selection, ⌘C/⌘V/⌘X copy-paste between cells,
  ⌘Z/⌘⇧Z undo/redo, Tab/Shift-Tab, ⌘A select all, ⌘E open row in side panel, **mark transaction reviewed / unreviewed** shortcuts, ⌘⌫ delete selected;
  ⌘K "Search everywhere".
- **Staged edits**: grid edits accumulate as "N pending" with "Discard changes" before being committed in batch.
- **Side panels** with prev/next navigation and deep-linkable `?transactionId=` / `?invoiceId=` / `?ledgerId=` query params; full-screen and "minimize to dock" for forms.
- Inline **ledger-account picker**: typeahead combobox grouped by account type (Asset, Liability, …) over the whole COA.
- Every list has Filters, sortable columns, row numbers and bulk select; every report/list has export.

## 15. Observability of the categorization pipeline
- `categorization/metrics` (total / pending / delayed / completed / notAttempted) and `latest-transaction-processing-tasks` are polled → categorization runs
  **asynchronously** after ingestion (queue + workers); UI shows "Insights updated" when done.
- `instance.categorizationPipeline` names which pipeline variant the instance uses (A/B or model version).
- `ledgers[].isAutocatCategory` limits the label space of the model; `autocatResult {method, confidence}` is stored per JE for audit.
