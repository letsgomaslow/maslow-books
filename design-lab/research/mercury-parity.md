# Mercury Books parity map for the Maslow Books redesign

Date: 2026-11-23. Purpose: list every Mercury Books feature our research documents, how a user moves through it, and
whether Maslow Books has it, so the redesigned prototype can match or beat it. No real figures, account numbers, business
names or personal names appear here. Integration products (Plaid, Stripe, PayPal, Gusto, Finch) are named because they
are the documented features themselves.

## How to read this

**Status** (column 4) uses one rubric. When docs disagree, the newer one wins: the 11-22 addendum beats the 11-21 base
spec, which beats blueprint 05.

| Label | Meaning |
|---|---|
| **BUILT** | Merged to `main`: Plans 1 and 2, plus the "Taxes filed through" date and the Business details profile |
| **BRANCH** | Built and reviewed on `feature/plan-3-onboarding-import`, **not merged**: Plan 3 Tasks 1–13 (Phases A, B, C1, C2). Phase D (T14–16) had just been dispatched when this was written |
| **PLANNED Tn** | A task in a written plan: Plan 3 T14–T29, Plan 3a, or Plan 4 |
| **DEFERRED** | A doc names it a non-goal or "Later" |
| **NONE** | No doc mentions building it |

**Source keys.**

Mercury research, under `docs/mercury-books/`:
- **W§** = `research/00-live-app-walkthrough.md`
- **API§** = `research/01-mercury-mcp-and-api.md`
- **PF§** = `research/02-mercury-books-public-features.md`
- **ENG§** = `research/03-bookkeeping-engine-architecture.md`
- **HOW§** = `04-how-mercury-built-books.md`
- **BP§** = `05-rebuild-blueprint.md`

Our own plans and specs, under `docs/superpowers/`:
- **S1§** = `specs/2026-11-21-maslow-books-local-design.md`
- **S2§** = `specs/2026-11-22-onboarding-import-and-tax-ready-design.md`
- **P2o** = `plans/2026-11-21-plan-2-outcome.md`
- **P3 Tn** = Plan 3 task n
- **P4 Tn** = Plan 4 task n
- **LAB** = `design-lab/README.md`

Web sources fetched today are cited by URL.

**The headline gaps** (details in the tables):
1. **Automatic categorization.** Mercury's core loop runs rules, then similarity, then an AI model, with no human step. Ours runs rules and the transfer matcher, then sends the rest to review. Vendor memory and automatic AI categorization are DEFERRED (S2§9). AI only suggests categories on request (P3 T21).
2. **No Reconciliation screen.** S1§11 lists one and Plan 2 deferred it to Plan 3, but no Plan 3 task builds it.
3. **Cash basis only.** No accrual, no bill/AP entry, no payroll (S1§3).
4. **Single user.** No accountant seats, roles or comments. The CPA package (P4 T7) is the stand-in until hosting.
5. **No Ask agent or MCP server** in any plan. Blueprint P3 is a roadmap, not a plan.

---

## 1. Setup & onboarding (including creating a business)

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Eligibility / entry point | Books is an add-on inside Mercury business banking. A product switcher sits at top-left: Banking, Payroll, Books. | 1. Open Books from the left nav or `app.mercury.com/books`. 2. Subscribe (a client admin must do it). (PF§1, PF§2.17, W§0) | **BUILT** as a standalone local app with no bank required (S1§1). |
| **Create a business** | One Books instance per Mercury organization. There is no way to add another business inside Books; accountants switch with "Switch Books" (PF§2.18). | No flow: the org *is* the business. | **BRANCH**: "Create a business…" in the switcher, the `/welcome` screen, any number of businesses, and Rename (audited). Mercury pair: P3 T1–T2, S2§7.1. |
| Setup wizard | Picks the basis, the chart of accounts, the start date and the bookkeeper path. | 1. Choose cash or accrual (locked). 2. Choose a CoA template or import a CSV. 3. The start date is set automatically. 4. Pick Get matched, Bring your own, or Do it yourself. 5. Work the setup checklist on Home. (PF§2.1) | **PLANNED P3 T26**, a 4-step wizard: 1. Business (name, start date, tax classification). 2. Details (profile, "Fill from Mercury"). 3. Accounts (kind cards). 4. Bring in data (upload bank/card statements, receipts, or Connect Mercury). Then Done. Placeholder `/onboarding/*` routes exist on the branch. |
| Setup checklist on Home | Prompts to connect external banks, cards, processors and payroll. | Shown on Home until complete. (PF§2.1, PF§2.12) | **PLANNED P3 T26** `GettingStartedCard`: details, accounts added, first statement imported, transactions reviewed, rules created. |
| Accounting basis | Cash or accrual, chosen once. Changing it needs support and rebuilds the books; only one change is allowed. | Wizard step 1. Settings shows it read-only with "contact support". (PF§3, W§12) | **BUILT**, cash only. Accrual is **DEFERRED** (S1§3, BP§7 P4). |
| Chart-of-accounts template | A 183-ledger default. 5-digit codes with gaps; system ledgers are protected. | Picked in the wizard. (W§8, `reference/chart-of-accounts-template.md`) | **BRANCH**: a starter chart (about 60 ledgers, Mercury's codes), each with a tax-category hint (P3 T1, S2§7.2). Mercury-import businesses keep Mercury's chart (BUILT). |
| Import a custom CoA (CSV) | QBO conversion spreadsheet. Bad rows (missing or duplicate numbers, reserved numbers, unknown types) are highlighted in red. | Wizard: "Import custom chart of accounts", upload, fix the red rows. (PF§2.3) | **NONE**. Only the Mercury export importer brings a chart in. |
| Entry start date | Controls what syncs, what imports and which periods show. Moving it earlier is self-serve and backfills; moving it later needs support. | Settings > Books Details > edit. (PF§2.2) | **BUILT** (books start date). **BRANCH**: set in onboarding step 1 (P3 T1). |
| Opening balances | Three ways: an opening balance per ledger, an opening-balance journal entry, or an opening balance per linked account at connect time. | Set during migration or per account. (PF§3) | **BRANCH**: an optional opening balance when adding a source account posts against 80100 (P3 T3, S2§7.3). Editing opening balances on the CoA was carried into Plan 3 (P2o) but is not a Plan 3 task: **NONE**. |
| Migration from QBO | Clean cutover, not history: close the old system, set the start date, import the CoA, enter opening balances. | Help-center runbook. (PF§2.1) | **BUILT** for Mercury Books itself: a full-history export importer, a read-only "Mercury mirror" and parity to the cent (S1§9, Plan 1 outcome). QBO/Xero import: **NONE**. |
| Bookkeeper path | Get matched with a partner firm, bring your own, or DIY. | Wizard, or Settings > "Request to be matched". (PF§2.17, W§12) | **NONE**. |
| Business details / profile | Not a Books feature. Mercury knows the org from banking. | n/a | **BUILT** Business details profile (legal name, EIN masked, address, tax classification). **BRANCH**: "Fill from Mercury" prefills the name, DBA, EIN and address; the owner confirms each field (P3 T9, S2§7.12). |
| Demo | `demo.mercury.com/books/signup` exists, but needs a signup (PF§1, HOW§4). | Sign up for a demo org. | **PLANNED P3 T27**: a one-click synthetic Demo business with real-pipeline statements, rules and receipts. Demo mode hides real books until "Exit demo mode" (S2§7.1). |

## 2. Bank connections & sync

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Mercury accounts (native feed) | Checking, savings and credit sync within seconds, with notes, receipts, counterparty, card, team member and spend category. Treasury is excluded. | Automatic; individual accounts can't be excluded. (PF§2.4, HOW§3.1) | **BRANCH**: a daily sync over the banking REST API with a Read Only token in the Keychain; account mapping; a card-sign check before any card row posts; pending rows wait; a later change raises a review task; "Sync now" plus status (P3 T8–T12). The scheduler is off by default until the owner approves the dry run. |
| Accounts page | Lists source accounts with a status (Auto-synced, Setup needed, Sync paused, Connection lost). Filter chips; per-account ⋯ menu to reconnect, pause or delete. | Accounts > row ⋯. (W§9, PF§2.4) | **BRANCH**: Accounts screen with source accounts, add or edit an account, and last import (P3 T3). Import history and undo UI: **PLANNED P3 T23**. |
| Link external bank/card | Plaid, with up to 2 years of history. | Accounts > Link > Bank account, or Credit or other account > Plaid flow. (PF§2.4) | **DEFERRED**: Plaid is a non-goal (S1§3); BP§7 P4 optional. |
| Payment processors | Stripe and PayPal over read-only OAuth. Map revenue, fee and refund ledgers. A clearing account; payouts book as transfers. | Accounts > Link > Payroll or payment processor > Stripe > OAuth > map 3 ledgers > start date. (PF§2.4) | **NONE** in any plan; S1§13a ruled processors out of scope for this owner. BP§7 P4 lists Stripe as optional. |
| Payroll feed | Gusto runs post as balanced journal entries. Bank debits are matched to runs by hand, until a run reads "Fully Matched". | Accounts > Link > Gusto > start date. Then per debit: match payroll > pick runs > confirm. (PF§2.4, W§5) | **DEFERRED** (S1§3); BP§7 P4 (Finch or CSV journal entries). |
| Manual account + CSV import | Manual source account with a sign toggle ("Deposits are positive/negative"). Map date, description and amount. Amounts can't be edited after import; there is no documented dedupe. | Accounts > Add manual account > Transactions > Import > upload or paste > map columns > import. (PF§2.4, W§9) | **PLANNED P3 T15, T22–T23**: a chooser (bank / card / receipts) > account > file; auto-detect plus saved mapping profiles. **BRANCH** engine: staged batches, the tie-out gate, dedupe (exact and probable), closed-period hold, undo (P3 T4–T5). |
| PDF statements | Used only to start a reconciliation; Mercury extracts the ending date and balance. | Reconciliation > Start from statement > upload. (PF§2.9) | **PLANNED P3 T16, T21**: a local pdf.js parser imports every row, with "Read with AI" when the parser fails. Every path passes the same tie-out gate. |
| OFX/QFX | Not offered. | n/a | **DEFERRED** (S2§3, S2§9). |
| Transfers between own accounts | Pairs both legs by amount and date to 19000; card payments go to 19300. Unmatched legs sit silently in clearing. | Automatic. To check, open the side panel and look for "Linked transfer". (PF§2.6, HOW§3.3) | **BRANCH**: a cross-source matcher (0–5 business days) that proposes matches, plus one-click "Match to existing payment" for card payments booked straight to the card liability (P3 T6, S2§7.7). **BUILT**: a cleanup task whenever a clearing balance isn't zero. |
| Ingestion pipeline visibility | Polls processing tasks and categorization metrics (pending, delayed, completed); shows "Insights updated". | Passive. (W§15) | **BRANCH**: a header sync indicator and sync status in Settings (P3 T12). |
| Write-back to the bank | Notes and receipts flow from banking into Books (one way). | n/a | **DEFERRED** (S2§3: no writes to Mercury). |

## 3. Transactions & categorization

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Transactions grid | Tabs All / Bank / Credit card. Columns: date, account, ledger account with a method badge, description, tags, amount. Sortable, with bulk select. | Transactions > pick a tab > filter > edit cells inline. (W§2) | **BUILT** (P2o): grid, method badges, filters, bulk review. |
| Method badges and filter | Auto, Rule, Manual, Matched, Uncategorized. | Filters > Categorization method. (W§2) | **BUILT**. |
| Staged edits | Edits pile up as "N pending" until you Save or Discard. | Edit cells, then save from the footer. (W§2, W§14) | **BUILT**, with prompts before navigation (P2o #8). |
| Side panel | Transaction tab (line items, card metadata, receipts) and Journal Entry tab (debits/credits). Prev/next; deep link `?transactionId`. | Click a row; use j/k or the arrows. (W§2) | **BUILT**: Transaction, Journal entry and **Why** tabs (method, confidence, evidence); modal panel with j/k. |
| Splits | Several line items that must sum to the total. No percentage splits; no remainder auto-fill. | Panel > edit > add lines > save. (PF§2.5) | **BUILT** split editor. Percentage splits: **NONE** (S1§10 listed "split %" as a rule action; no task builds it). |
| Review status | Reviewed / unreviewed, separate from categorization; keyboard shortcuts. | Mark reviewed in the grid. (W§14, PF§2.5) | **BUILT**. |
| Personal flag | A `personal` boolean on transactions (API only). | n/a (PF§2.5) | **NONE**. |
| Tags | Tags on transactions and lines; tag groups (Department); filter any report by one tag. | Drag-fill the Tags column; Settings > Tags to create. (PF§2.5, W§12) | **BUILT** partly: tags imported, kept on lines and listed in Settings. Tags column, creating tags and tag-filtered reports: **DEFERRED** (S2§9). |
| Spreadsheet keyboard | Arrows, copy/paste, undo/redo, ⌘K search everywhere. | ⌘/ for help. (W§14) | **BUILT** partly (j/k, staged edits). ⌘K: design-lab concept only (LAB §5). **NONE** in a plan. |
| Receipts | Captured on the banking side (upload, email, Gmail, SMS, mobile), auto-matched, shown in Books. | Upload or forward; Mercury matches. (PF§2.13) | **PLANNED P3 T24**: upload images/PDFs > AI or typed fields > match (exact or within 1%, tip-tolerant, 0–5 days) > auto-attach only when the match is clear > Receipts inbox for the rest. Mercury receipt links: **DEFERRED** (S2§9). |
| Bulk categorize | Through Command: groups by proposed ledger and approves each group. | Ask Command > approve groups. (PF§2.5) | **BRANCH** core: `categorizeGroup` groups import rows by payee and can save the choice as a rule (P3 T7). The review UI is **PLANNED P3 T23**. |

## 4. AI

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| **Auto-categorization** | Rules first, then similarity (merchant, description pattern, account, past corrections), then an AI model. Stores method and confidence; if nothing is confident, the transaction stays uncategorized. No off switch; never overrides a user category. | Fully automatic; the user reviews the "To review" queue. (PF§2.5, HOW§3.2) | **DEFERRED: biggest gap vs Mercury.** Rules and the transfer matcher run on import (BRANCH, P3 T6–T7). Vendor memory and **automatic** AI categorization are **DEFERRED** (S2§3, S2§9). |
| AI category suggestions | (Part of autocat.) | n/a | **PLANNED P3 T21**: "Suggest categories" in import review. It prefills group pickers and never applies anything without a click. |
| Statement and receipt reading | PDF statement ending balance only (reconciliation). | Upload a statement. (PF§2.9) | **PLANNED P3 T17–T21**: a pluggable provider layer (local subscription CLIs or API keys in the Keychain), per-task overrides, usage and cost per run. Output passes the tie-out gate. |
| AI Filter (Beta) | Plain-English text becomes a typed filter (chips and URL params), never SQL. Recents, suggestions, thumbs feedback. | Filters > AI Filter > type "incoming over …" > chips appear. (W§2, HOW§3.4) | **NONE** in a plan (BP§4.10 only). |
| Command (agent chat) | Q&A on revenue and margin with tables and CSV; drafts journal entries; bulk-categorizes; restructures the CoA; first-line support. Confirms every action; can schedule tasks. | Command > prompt chip or question > review answer > copy/CSV/PDF. (W§13, PF§2.19) | **DEFERRED** (S1§3: "planned next"). Design-lab "Ask your books" concept (LAB §5). **NONE** in a plan. |
| Books MCP + API | About 20 read and 15 write tools; OAuth; writes post immediately. | Add the MCP server to Claude, ChatGPT or Cursor. (PF§2.20, API§1) | **NONE** in a plan (BP§4.10, BP§7 P3: Books-compatible tool names). |
| Shadow evaluation | n/a | n/a | **BRANCH**: daily comparison of our categories with Mercury Books'. Shows agreement rate and the disagreements, each with Use Mercury's / Keep ours / Make a rule (P3 T13, S2§7.13). |

## 5. Rules

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Rules page | List, create, delete. No edit endpoint in the API. | Rules (from the gear above the grid) > Create. (PF§2.5, W§7) | **BRANCH** core and routes (P3 T7). **PLANNED P3 T25**: Rules screen with priority order, hit count, last applied, and an enabled switch. |
| Conditions | AND of 1–10 conditions: amount (≤, ≥, =, between), description contains; Mercury-only: counterparty, card, team member, spend category. | "If" builder > add condition. (W§7, PF§2.5) | **BRANCH**: description contains (any of several terms), direction, account, amount range. Counterparty, card and team-member conditions: **NONE** (S1§10 listed them; P3 T7 did not keep them). |
| Actions | Exactly one: set ledger. | "Then" > ledger picker. | **BRANCH**: set ledger. Split, tag and mark-personal actions (S1§10, BP§4.4): **NONE** in a plan. |
| Priority | By specificity; first match wins. | Implicit. | **BRANCH**: explicit priority with move up/down (P3 T7, T25). |
| Retroactive apply | Future transactions only. | n/a | **BRANCH**: preview ("matches N unreviewed, uncategorized") and "Save and apply to those". Never touches reviewed, locked or categorized entries (P3 T7, T25). |
| Create from a correction | Not offered. | n/a | **BRANCH**: "Make a rule" from the Mercury comparison. **PLANNED P3 T25**: a toast after a manual categorization offers "Create a rule for '<payee>'". |

## 6. Cleanup / review

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| "To review" queue | Filter for unreviewed transactions; mark reviewed with a key. | Transactions > Review: To review > sort by amount > mark. (W§2) | **BUILT**. |
| Uncategorized count | Home shows the count with a link. | Home > link. (PF§2.12) | **BUILT** (Home "Needs attention"). |
| Clearing balances not zero | Not surfaced; persistent balances observed live (W§11). | n/a | **BUILT**: `clearingBalanceNonZero` cleanup task. |
| Automation-chosen balance-sheet categories | Not surfaced. | n/a | **BUILT**: equity auto-categorization task; balance-sheet categories are never auto-accepted (S1§10). |
| Cleanup tasks screen | None. | n/a | **BUILT**: tasks with resolve, reopen, prior-period correction, a nav badge and auto re-detection (P2o #11, #13). Design-lab proposes merging it with the review queue into one keyboard **Inbox** (LAB §5). |
| Duplicate / held-row review | Not documented (PF§2.4: CSV dedupe undocumented). | n/a | **BRANCH**: probable duplicates need a decision; closed-period rows are held, then dismissed or turned into a correction (P3 T4–T5). |
| Mercury change after posting | Silent. | n/a | **BRANCH**: a review task, never a silent edit (P3 T11, S2 #26). |

## 7. Journal entries

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Manual JE list | Tabs by ledger type; export to XLSX. | Journal Entries > tab > filter. (W§6) | **BUILT** (CSV, not XLSX). |
| Create JE | Date, description, 2+ lines; save only when balanced; paste rows from a spreadsheet. | Journal Entries > Create > lines > Save. (PF§2.8) | **BUILT**: balanced-only save, enforced by a database constraint. |
| Import JEs (CSV) | Bulk import. | + Add > Import > Journal entries. (W§2) | **NONE** (S1§11 listed CSV import; no task). |
| Opening-balance JE | Flagged `isOpeningBalance` against 80100. | Manual JE. (PF§3) | **BRANCH** (per-account opening balance, P3 T3). |
| Recurring / reversing JEs | Not offered (PF§2.8). | n/a | **NONE**. |
| Prior-period corrections | Not offered: delete the reconciliation and redo it. | n/a | **BUILT**: a correcting entry in the open period, flagged and linked to the original (S1§13). Report: **PLANNED P4 T7**. |
| Audit trail | `modifiedBy` in the API; no UI (PF§2.22). | n/a | **BUILT**: an audit row for every change. Audit-log UI: **NONE**. |

## 8. Invoices / bills (AR/AP)

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Invoices list and detail | Synced from Mercury Invoicing; per-line ledgers; Payments tab. | Invoices > row > Details / Payments. (W§3) | **BUILT**, read-only from the export (P2o). Live invoice sync from the API: **NONE** in Plan 3 (S1§9 mentioned it). |
| Default GL mapping | Default revenue and sales-tax ledgers for imported invoices. | Invoices > gear > Edit GL account mapping. (W§3) | **NONE**. |
| Payment matching | Auto for Mercury; manual otherwise: suggested by date and amount, multi-select, Applied/Remaining, partial pro-rata, overpayment, unmatch. | Panel > match icon > pick > resolve difference > confirm. (PF§2.7) | **BUILT** for matches imported from the export. A manual match/unmatch UI: **NONE** (S1§11 "unmatched-deposit suggestions": no task). |
| Customers | From Invoicing. | Invoices > Customers > Add. (W§3) | **BUILT** as a customer column and per-customer summary on Invoices (imported). There is no Customers screen and no adding customers: **NONE**. |
| Create invoice | In Mercury Invoicing (banking). | Create invoice. (PF§2.14) | **DEFERRED** (S1§3: no sending invoices). |
| Bills and vendors | Create-bill form (lines, attachment, draft); Bill Pay sync on cash basis only; vendors come from payment recipients. | Bills > Create bill > lines > Create. (W§4) | **DEFERRED** (S1§3; BP§4.6). |
| Aging reports | Flag `agingReportsEnabled` seen (W§9). | n/a | **NONE** in a plan (BP§4.8). |

## 9. Reports (and the Home dashboard)

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Home dashboard | Cash (net flow, coverage/runway, monthly build, by account), Expenses (margin, expense ratio, by ledger), Revenue (trend, by ledger), burn, runway, uncategorized count. | Home > pick a period > "view" links. (W§1, PF§2.12) | **BUILT**, plus a "Needs attention" card. Design-lab "Today" brief: a headline sentence, ranked "Needs you" and explained insights (LAB §5). |
| Balance sheet | Server-computed tree; virtual retained earnings; charts. | Reports > Balance Sheet > frequency > expand. (W§11) | **BUILT**, matching Mercury to the cent on parity tests. |
| Profit & loss | Revenue, COGS, gross profit, opex by parent, net income. | Reports > P&L. (W§11) | **BUILT**. |
| Cash flow | A direct "cash by counter-ledger" analysis, not GAAP. | Reports > Cash Flow Analysis. (W§11) | **BUILT** (same analysis). A GAAP indirect statement (BP§4.8): **NONE** in a plan. |
| General ledger | Every line, with contra accounts and vendor/customer. | Reports > General Ledger > date preset. (W§11) | **BUILT**. |
| Trial balance | Not offered. | n/a | **BUILT**. |
| Periods and comparison | Monthly, quarterly, annual, custom; multi-year; month timeline picker. | Frequency + year + month pills. (PF§2.11) | **BUILT**. |
| Drill-down | Click a cell > entry list > side panel. | (PF§2.11) | **BUILT**. |
| Export | XLSX only. | Download report. (PF§2.11) | **BUILT** as CSV. XLSX: **DEFERRED** (S2§9). |
| Tag filter | One tag at a time. | Report filter. (PF§2.5) | **DEFERRED** (S2§9). |
| Custom reports | None. | n/a | **NONE**. |

## 10. Close & periods (reconciliation and month-end)

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| **Reconciliation screen** | Account picker; month pills; Reconciled vs Ending balance vs Difference; running-balance register; download statement. | Reconciliation > account > month > compare > Complete. (W§10) | **NONE.** Listed in S1§11 and moved to Plan 3 by Plan 2's scope note, but **no Plan 3 task builds it**. The nearest pieces are the import tie-out gate (BRANCH, P3 T4) and a monthly Mercury statement check that raises a cleanup task on a mismatch (BRANCH, P3 T11, S2 #25). |
| Auto-reconcile (Mercury accounts) | When the monthly statement is generated, the month is marked reconciled with a sparkle. | Automatic. (PF§2.9, HOW§3.7) | **BRANCH** in effect: sync batches post only when a closed statement ties out, otherwise they're labelled "not verifiable" for the current month (S2 #25). No per-month "reconciled" record or UI. |
| Manual reconcile (external) | Start from a PDF statement or type the ending date and balance; complete; delete cascades to later months. | Reconciliation > Start > statement or manual > resolve > Complete. (PF§2.9) | **BRANCH** as the import gate: a statement can't post unless beginning + Σ rows = ending, and there is no override. Running balances locate the first divergent row (P3 T4, S2§7.5). The review UI that shows this is **PLANNED P3 T23**. |
| Close date / period lock | Settings > Books Details > Close date > the "Ready to close the books…?" modal. Entries on or before the date lock. Not available via API. | Edit > pick a date > confirm. (W§12, HOW§3.9; settles PF§7 #6) | **BUILT**: month close with a **checklist that blocks** while open-period tasks remain, reopen by typing the date, and a database trigger that rejects locked writes. Design-lab "hold to close" moment (LAB §5). |
| Close checklist | Help-center tips only: clear uncategorized, reconcile, review, match. | n/a (PF§2.10) | **BUILT** (P2o #14). |
| Reports "closed only" | `includeOnlyClosed` in reports. | API. (PF§2.10) | **NONE**. |
| Late transaction in a closed month | Not added; delete the reconciliation and redo it. | (PF§2.9) | **BUILT** (correction) / **BRANCH** (held rows, P3 T4). |
| Taxes-filed floor | None. | n/a | **BUILT**: "Taxes filed through" date. Reopen can't go below it, and imports never bypass it (S2 #10). |

## 11. Tax prep

Mercury Books has **no tax packet, no tax-line mapping, no year-end checklist and no filed-taxes flag**. Books "is not a tax product" (PF§2.16). The only tax feature is **1099 filing in Mercury banking**, which is not Books. Its closest relative to our taxes-filed floor is the close date (§10).

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| 1099-NEC/MISC filing (banking) | Suggests eligible recipients from Mercury payments, collects W-9s, shows a filing summary with tasks, e-files federal and state, delivers copies (email consent, else mail), void and correct. Paid per form on the free plan; unlimited on paid plans. Only payments made through Mercury are pulled in. | Payments > Taxes > pick tax year > Get Started > pick recipients > NEC/MISC > request or upload W-9 > Filing Summary (fix tasks) > Start Filing (opens Jan 1) > track status. Source: [1099 Filing overview](https://support.mercury.com/hc/en-us/articles/41316640199444-1099-Filing-overview), [FAQs](https://support.mercury.com/hc/en-us/articles/41316677927060-1099-Filing-FAQs) | **PLANNED P4 T4–T5**, tracking only: payees, "Find contractors" from payment history, masked TIN with audited reveal, W-9 date, year-specific threshold ($600 before 2026, $2,000 for 2026), card and payment-app payments excluded with a reason, corporations exempt unless legal services, "missing: TIN, W-9" status, "file by Jan 31" line. **E-filing is a non-goal** (S2§3). |
| Tax-line mapping | None. | n/a | **PLANNED P4 T1, T3**: ledger > IRS form line by tax year (1120-S first, then Schedule C, 1065, 1120), suggested from each ledger's tax category, editable and audited, "Based on the <year> form" fallback, a "not tax advice" disclaimer. |
| Tax summary | None. | n/a | **PLANNED P4 T2–T3**: totals per form line, meals at 50% with the cited rule, drill-down, CSV. |
| Year-end checklist | None. | n/a | **PLANNED P4 T6**: reviewed, no uncategorized, clearing zero, 1099s complete, business details complete, closed through Dec 31, every active ledger mapped. |
| CPA / tax packet | None. Viewers get an XLSX export (PF§2.17). | n/a | **PLANNED P4 T7**: a zip with P&L, balance sheet, trial balance, tax summary, GL, 1099 list, business details, prior-period corrections, optional receipts and a README. EIN and TINs are always masked (S2 O2). |
| Estimated tax dates | None. | n/a | **PLANNED P4 T8**: a Home card with IRS due dates by classification and no calculation. |
| Sales tax | Only a default sales-tax ledger on invoices (W§3). | n/a | **NONE**. |

## 12. Collaboration / accountant access

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Invite accountant / bookkeeper | Uses Mercury team roles. A "Mercury Books" toggle grants four permissions. All or nothing; no read-only role; unlimited seats. | Settings > Team > invite by email with a Books-enabled role. (PF§2.17) | **DEFERRED** (S1§3: single user; hosting plan). The CPA package (P4 T7) is the interim hand-off. |
| Advisor Portal | Firms add clients by the client admin's email; Manager and Staff roles; an All Accounts view; "Open Books"; one client per browser session. | Advisor Portal > Clients > Open Books. (PF§2.17) | **NONE**. |
| Bookkeeper marketplace | "Request to be matched"; intro within 1–2 business days; the firm bills the client. | Settings > Work with an accounting partner. (W§12) | **NONE**. |
| Comments / questions | On the **pre-Books** banking Accounting page, accountants can tag the owner in transaction comments ([blog, Nov 2025](https://mercury.com/blog/cleaner-books-without-the-busywork)). Not documented in Books (W§2 shows a "comment(?)" icon only). | Comment on a transaction > @mention. | **NONE**. |
| Multi-entity switching | One book per org; "Switch Books". | Org menu > Switch Books. (PF§2.18) | **BUILT/BRANCH**: a company switcher across businesses, the mirror and demo (P3 T2). No consolidation (**NONE**). |

## 13. Settings

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Books Details | Start date, basis (read-only), close date, subscription, users, accounting partner. | Settings > Books Details. (W§12) | **BUILT**: Company (start date, basis, taxes filed through, business profile), Month close (checklist, close, reopen), Tags list. **BRANCH**: rename business. |
| Tags and tag groups | Create tags in groups (Department); disable, not delete. | Settings > Tags / Tag Groups > Create. (W§12) | **BUILT** list only; creating and editing: **DEFERRED** (S2§9). |
| Chart of accounts editing | Add, rename, renumber, parent; delete only with no activity; system ledgers protected. | Chart of Accounts > Add / row panel. (PF§2.3) | **BUILT**: add, edit, archive, protected system ledgers, structure lock on closed periods. |
| Source-account settings | Sync start date, opening balance, sign convention, pause, delete. | Accounts > ⋯ > settings. (PF§2.4) | **BRANCH** (P3 T3, T10); CSV mapping profiles **PLANNED P3 T15**. |
| Mercury connection | n/a (native). | n/a | **BRANCH**: token steps, masked token, import from `.env.local` once, test connection, Fill from Mercury, sync status (P3 T8–T12). |
| AI providers | No control over autocat ("no off toggle", PF§2.5). | n/a | **PLANNED P3 T20**: every provider off by default, connection status, "files are sent to <vendor>", per-task overrides, usage and cost. |
| API tokens | Settings > API tokens (bearer). | (PF§2.20) | **NONE** (no API or MCP planned). |
| Subscription | Manage subscription. | (W§12) | n/a (local app). |

## 14. Notifications

The evidence here is thin. Rows are marked OBSERVED (seen live) or DOC (help center).

| Feature | What it does (Mercury) | User flow (Mercury) | Maslow status (source) |
|---|---|---|---|
| Notification settings | `notificationStatuses[]` on the Books instance (OBSERVED, W§9); no UI seen. | Unknown. | **NONE**. |
| Receipt reminders | Weekly reminders and receipt-match failure emails with a retry link (DOC, PF§2.13). | Reply to the email or SMS with the receipt. | **NONE** (the Receipts inbox in P3 T24 is in-app only). |
| Connection / reconciliation alerts | Account statuses (Connection lost, Sync paused) (DOC, PF§2.4); an acknowledged Plaid reconciliation notice (OBSERVED, W§10). | Seen on the Accounts and Reconciliation pages. | **BRANCH**: sync status and errors in the header and Settings, and paused-card messages (P3 T10, T12). |
| Scheduled agent tasks | Command schedules (OBSERVED, W§13). | Command > schedule. | **NONE**. |
| In-app attention | Uncategorized count on Home. | (PF§2.12) | **BUILT**: open-tasks nav badge and Needs attention. Design-lab proposes undo toasts and a ranked "Needs you" list (LAB §5, §8). |

---

## Ideas to exceed Mercury

### A. Already in our docs (make them visible in the prototype)
1. **Clearing accounts must net to zero.** Unmatched transfer legs become tasks, not silent balances (BUILT; HOW§3.3).
2. **Accuracy gate.** No statement posts unless it ties out, with no override. Closed-period rows are held, never dropped (BRANCH, S2§7.5).
3. **Undo a whole import** while it is still in an open period (BRANCH, P3 T4).
4. **"Taxes filed through" floor** that close, reopen and import can't cross (BUILT).
5. **Tax-ready year:** form-line mapping, tax summary, year-end checklist, 1099 tracking with card exclusions, and a CPA package with masked IDs (PLANNED, Plan 4). Mercury has none of this in Books.
6. **Blocking close checklist** plus prior-period corrections with a report for the accountant (BUILT / P4 T7).
7. **Explainable categorization:** a Why tab with method, confidence and evidence, plus the shadow comparison that turns disagreements into rules (BUILT / BRANCH).
8. **Bring your own AI**, off by default, with per-task providers and a visible cost per run (PLANNED P3 T17–T20).
9. **Any bank by file** (CSV and PDF) without Plaid fees (PLANNED P3 T15–T16).
10. **Design-lab UX:** a keyboard Inbox that merges review and cleanup, a Today brief, hold-to-close, undo instead of confirm, and ⌘K (LAB §5).

### B. New ideas, each aimed at a documented Mercury gap
1. **Reconciliation that explains itself.** A month view per account showing statement vs ledger, with the first divergent day, likely duplicates and sign flips pre-highlighted. It also turns the existing tie-out and statement-check results into "reconciled" badges. *(Mercury: manual for external accounts, and deleting a month cascades; PF§2.9.)*
2. **A trustworthy autocat loop.** Vendor memory plus AI that auto-posts only above a threshold **and** when it agrees with history. The threshold is shown as a dial with live accuracy from the shadow comparison and the review history. *(Mercury: no threshold published, no off switch; PF§2.5.)*
3. **Richer rules:** counterparty, card and team-member conditions; split by % or amount; tag; mark personal; exclude from review; edit in place. *(Mercury: one set-ledger action, no edit, future only; PF§2.5.)*
4. **Recurring and auto-reversing journal entries**, for depreciation, accruals and prepaids. *(Mercury: "schedule them client-side"; PF§2.8.)*
5. **Percentage splits with remainder auto-fill.** *(PF§2.5.)*
6. **A read-only accountant role and per-transaction questions** that the owner answers in the Inbox. Questions block close until answered. *(Mercury: all-or-nothing access, no read-only role; PF§2.17.)*
7. **Multi-tag reports:** side-by-side columns per department or class, and required tags. *(Mercury: one tag at a time, tags can't be required; PF§2.5.)*
8. **A GAAP cash-flow statement and AR/AP aging** next to the direct cash analysis. *(PF§2.11, PF§2.22.)*
9. **An audit-log UI:** "who changed this, and from what", on every entry and as a filterable log. *(Mercury: API `modifiedBy` only; PF§2.22.)*
10. **"Ask your books" answers that always cite their entries,** with click-through to the transactions and preview → confirm on any write. *(Mercury MCP writes post with no approval step; PF§7 #4.)*
11. **Self-serve start-date and basis changes, previewed:** a dry-run diff of what would change before committing. *(Mercury: support ticket, one basis change ever; PF§2.3.)*
12. **Year-round tax readiness on Home.** A live "tax-ready" meter (checklist progress), the next estimated-tax date, and 1099 payees approaching the threshold. *(Mercury: no tax features in Books.)*
13. **Close notifications:** a month-end digest ("3 things block October"), statement-due reminders for file-fed accounts, and a stale-import warning. *(Mercury: thin notifications; BP§6 "last imported" reminder.)*
14. **A CoA import with a conversion preview** (QBO or Xero CSV) and a red-row fixer. That is Mercury's flow, done in-app before commit. *(PF§2.3.)*
