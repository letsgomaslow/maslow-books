# Mercury Books: Public Feature Inventory

> Research date: 2026-11-21. Sources are public only: mercury.com, the support.mercury.com help center, docs.mercury.com, press, and third-party reviews. Wording is paraphrased.
> Companion doc: the live-app exploration from the other agent. Section 7 lists discrepancies for that agent to verify.
> Note: the help center HTML (`/hc/en-us/articles/...`) returns 403 to bots. The Zendesk JSON API at `https://support.mercury.com/api/v2/help_center/en-us/articles/<id>.json` does work, and that is how the 36 Books articles were read. The citations below use the human-readable URLs.

---

## 1. Product summary

| Item | Detail |
|---|---|
| What it is | Full double-entry accounting (general ledger) built into the Mercury business banking dashboard. Mercury positions it as a **replacement** for QuickBooks Online, Xero, or NetSuite, not something that syncs with them. |
| Launch | Announced **Sept 16, 2026** ("Introducing Mercury Books", release notes and blog). |
| Follow-up release | **Nov 18, 2026**: Books MCP and Books API ("Connect Books to your agents via MCP"). At launch these were listed as "coming soon". |
| Entry points | Left nav "Books" in the dashboard, or `app.mercury.com/books`. A product switcher at top left toggles between Banking and Books. A demo is at `demo.mercury.com/books/signup`. |
| Who can use it | Mercury **business** account holders only. Not standalone. Every business with a Mercury business banking account is eligible. |
| Currency | **USD only.** Non-USD accounts, invoices, and PayPal activity are not supported. |
| Positioning claims | Mercury says it was co-designed with accountants, reconciles in real time, and needs no imports or exports. The beta partner, RidgeWood CPA (200+ monthly clients), reports cutting manual time per client "at least in half". Mercury has about 300k business customers. |
| Help center | Category "Mercury Books", with 6 sections and 36 articles: Getting Started (6), Connecting Your Accounts (6), Working With Transactions (8), Closing the Books (4), People & Access (4), Support & Resources (8). |

### Pricing

| Plan / add-on | Price | Notes |
|---|---|---|
| **Mercury Books** | **$35/mo** add-on | Free through **Dec 31, 2026**; billing starts **Jan 1, 2027**. Subscribe on or before Dec 1, 2026 for the waiver through year-end. Subscribing on or after Dec 2, 2026 *may* get a one-month waiver. Billing auto-starts unless cancelled. Books is a **separate subscription, not included in Plus or Pro**. Unlimited advisor seats. API and MCP are included at no extra cost. Bookkeeping services are **not** included. |
| Mercury (base) | $0/mo | Banking, unlimited free invoices, Bill Pay, QBO/Xero enriched sync. 1099 filings cost $5 each. |
| Mercury Plus | $29.90/mo | Recurring invoices, unlimited 1099s, priority support, 6 months free Xero. |
| Mercury Pro | $299/mo | Relationship manager, NetSuite enriched categorization. |
| Mercury Payroll (add-on) | $100/mo + $50/person | Also waived until Dec 31, 2026. |

The pricing page is internally inconsistent: Plus is shown at $29.90, but the FAQ says paid plans start at "$35/mo".

Sources: [Books page](https://mercury.com/books), [launch blog](https://mercury.com/blog/introducing-mercury-books), [perks terms](https://mercury.com/perks/mercury-books), [pricing](https://mercury.com/pricing), [Getting started](https://support.mercury.com/hc/en-us/articles/53480926332052-Getting-started-with-Mercury-Books), [release notes](https://mercury.com/releases?category=Books).

---

## 2. Feature inventory

### 2.1 Onboarding / setup
**What it does:** A wizard sets up a new Books instance (one per organization).

**Workflow:**
1. Choose the **accounting basis**: cash or accrual. This is locked once chosen.
2. Choose a **chart of accounts**: a Books template for your entity type, or "Import custom chart of accounts" from a CSV.
3. Books sets the **entry start date** automatically. The default is the later of the incorporation date and Jan 1, 2025 (see discrepancies). It can be edited later in Settings > Books Details.
4. Choose a bookkeeper path: **Get matched** with a partner firm, **Bring your own**, or **Do it yourself**.
5. Work through the **setup checklist** on the home page: connect external banks and cards through Plaid, Stripe, PayPal, and Gusto.

**Requirements:** The user needs the permissions "all accounts", "accounting", "invoice creation", and "recipient management".

**Recommended migration approach:** a clean **cutover**, not a historical migration. Close the last period in the old system, set the start date, import the CoA, enter opening balances as a manual journal entry or per-account opening balances, and import unsupported accounts by CSV.

Sources: [Getting started](https://support.mercury.com/hc/en-us/articles/53480926332052-Getting-started-with-Mercury-Books), [Working with a bookkeeper](https://support.mercury.com/hc/en-us/articles/53486084907796-Working-with-a-bookkeeper-in-Mercury-Books).

### 2.2 Entry start date
- **Controls:** which transactions sync from every source (Mercury, Plaid, Stripe, PayPal, Gusto). CSV imports also skip rows dated before it. It also controls which report periods appear: periods that fall entirely before the date are hidden from the period selector.
- **Changing it:** In Settings > Books Details. Moving it **earlier** is self-serve, and Books backfills older transactions. During the backfill, completed reconciliations may temporarily show as out of balance. Moving it **later** requires support.
- **Guidance:** Align it to the start of a month, quarter, or year, because reconciliation runs in monthly windows. It is independent of the fiscal year.

Source: [Setting your entry start date](https://support.mercury.com/hc/en-us/articles/53481125551124-Setting-your-entry-start-date).

### 2.3 Chart of accounts ("Ledger accounts")
- **Page:** Chart of Accounts in the left nav. Columns: **Ledger code** (numeric, used for sorting and grouping, e.g. 1000 = assets, 4000 = revenue), **Ledger account name** (shown in the category dropdown), **Type** (Asset / Liability / Equity / Revenue / Expense), and **Opening balance** as of the start date.
- **Add:** Click "Add ledger account", enter code, name, and type, then save.
- **Edit:** Click the row. A rename applies retroactively everywhere. Renumbering is allowed.
- **Delete:** Only allowed if no line entries are posted to the account. Otherwise you get the error "Can not delete ledger with line entries".
- **System ledger accounts:** Always present. They cannot be deleted, renamed, or renumbered (per the help article). The API says required ledgers *can* have name, sortCode, and parentId changed, so verify which is true.
- **Hierarchy:** Parent/child nesting is supported through the API (`parentId`). A child must share its parent's type and subType.
- **Source accounts:** Bank, card, and processor accounts are created and managed automatically. Mercury-linked ledgers are read-only.
- **Import:** CSV at onboarding. Mercury publishes a "Chart of Account Conversion Tool" spreadsheet for QBO exports. Existing numbers become 5-digit codes, and accounts without a number are auto-numbered. Import errors are highlighted in red: missing or duplicate numbers, numbers reserved for required accounts (e.g. AR, Retained Earnings), and unknown types.
- **Replacing the whole CoA, or changing basis:** Support only. This rebuilds the books: journal entries are regenerated, transactions are recategorized and need review, reconciliations must be redone, and manual journal entries must be rechecked. Only one basis change is allowed.
- **Command and MCP** can bulk-add or restructure accounts and convert an uploaded CoA.

Sources: [Understanding your chart of accounts](https://support.mercury.com/hc/en-us/articles/53569720880788-Understanding-your-chart-of-accounts), [Requesting a change](https://support.mercury.com/hc/en-us/articles/53486358235924-Requesting-a-change-to-your-accounting-basis-or-chart-of-accounts), [QBO migration](https://support.mercury.com/hc/en-us/articles/53484970591892-Moving-from-QuickBooks-Online-QBO-to-Mercury-Books), [createBooksLedgers API](https://docs.mercury.com/reference/createbooksledgers.md).

### 2.4 Connected accounts and data sources (Accounts page)
- **Mercury accounts:** Checking, savings, and Mercury credit sync automatically, **including closed accounts**. Individual Mercury accounts cannot be excluded. Transactions appear within seconds and arrive with **notes and receipts** from the banking dashboard. **Treasury is excluded from Books**, so transfers to Treasury need a manual journal entry.
- **Link flow:** Accounts > link button. Options:
  - **Bank account** (Plaid)
  - **Credit or other account** (Plaid)
  - **Payroll or payment processor** (Stripe, PayPal, Gusto)
  - **Add account** (manual or CSV)
- **Permissions:** Linking external accounts needs the external-account permission. Connecting payroll needs team-management permission. Greyed-out options show a tooltip explaining the missing permission.
- **Per-account settings:** **sync start date** and **opening balance**. For a Plaid account, use the closing balance from the day before the start date.
- **Statuses:** Auto-synced / Setup needed / Sync paused / Connection lost. Filter tabs: All, Mercury, Bank, Credit, Payroll.
- **Row actions (⋯ menu):** Reconnect; stop syncing (pause); Account settings > Delete account. Deletion is irreversible and removes the account's transactions and reconciliations.
- **History import limits:** Plaid banks, 2 years. Stripe and PayPal, 2 years. Gusto, back to Jan 1 two years ago.
- **Sync cadence:** Mercury in seconds. Plaid and processors several times a day or on event. Payroll every 15 minutes or hourly (the articles conflict).
- **Other limits:** No limit on the number of linked accounts. A Books Stripe connection is separate from the Stripe connection used for Invoicing card payments.
- **Unsupported:** Other payroll providers (manual journal entries instead), other processors, Stripe Connect and Express, Stripe subscription or revenue-recognition records, and Ramp, Brex, or Shopify (not addressed).

Sources: [Connecting accounts and integrations](https://support.mercury.com/hc/en-us/articles/53485259689364-Connecting-accounts-and-integrations), [Integrations Mercury Books supports](https://support.mercury.com/hc/en-us/articles/53485331881364-Integrations-Mercury-Books-supports), [Why some transactions are missing](https://support.mercury.com/hc/en-us/articles/53486915350292-Why-some-transactions-are-missing-from-Books).

#### Stripe
1. Accounts > Link account > Payroll or payment processor > Stripe, then OAuth with **read-only** access.
2. Map a **revenue**, **fee**, and **refund** ledger (choose existing accounts or create new ones).
3. Set a start date.

**Behavior:**
- Books auto-creates a **Stripe balance clearing account**.
- On a charge: gross amount to revenue, fee to expense, net amount held in the clearing account.
- On a payout: clearing account to bank, linked as a **transfer** so it isn't counted as income twice.
- Payout linking only works for payouts after the connection is made. Older deposits must be categorized as transfers by hand.
- A deposit can show as revenue for up to a day before the payout event arrives and relinks it.
- Taxes are imported.
- Stripe payments can be matched to invoices.
- The Stripe account reconciles monthly against the Stripe balance.
- Nothing syncs until the mapping step is complete.

Source: [Using Stripe](https://support.mercury.com/hc/en-us/articles/53485499772308-Using-Stripe-with-Mercury-Books).

#### PayPal
Works the same way as Stripe: mapping, a PayPal-balance account, payouts recorded as transfers, and a monthly reconciliation. Do not also link PayPal through Plaid, or activity is duplicated. USD only. Source: [Using PayPal](https://support.mercury.com/hc/en-us/articles/53485559565460-Using-PayPal-with-Mercury-Books).

#### Gusto (payroll)
- **Connect:** Authorize, then pick a start date. Books backfills completed and paid runs only, with a **read-only** connection.
- **Posting:** Each run becomes a balanced journal entry with wages (gross), employer taxes, employee withholdings, and reimbursements, mapped to required payroll ledgers. Expenses post on the **payroll run date**, on both cash and accrual.
- **Payroll section:** Lists runs by pay period. Each run has three tabs: **Details**, **Payment matching**, **Journal entries**.
- **Bank-debit matching is always manual.** Gusto takes several debits per run (net pay, taxes, sometimes reimbursements or benefits). Open the debit, choose match payroll, select the run(s), and confirm.
  - **Cash basis:** match the expense lines.
  - **Accrual basis:** match the payable lines (wages payable, payroll tax payable).
  - Only the lines in the **Payroll Cash Requirement** must be matched before the run shows "Fully Matched".
- An adjustment can be recorded during matching and cleared later with a manual journal entry.

Source: [Using Gusto](https://support.mercury.com/hc/en-us/articles/53569754929556-Using-Gusto-with-Mercury-Books).

#### CSV import (manual accounts)
1. Accounts > Add account > manual account.
2. Transactions > **Import transactions**, then pick the account.
3. Upload the CSV or paste rows.
4. Map columns to **date, description, amount**, review, and import.

**Rules and limits:**
- The file needs one row per transaction and a header row, with no running balances or subtotal rows.
- **Amounts are not editable after import.** To fix one, delete the transaction and re-import it.
- Descriptions and categories can be edited.
- Starting from the Reconciliation page pre-selects the account.
- Sign convention, date formats, and duplicate handling are not documented.

Source: [Importing transactions with a CSV](https://support.mercury.com/hc/en-us/articles/53487024997652-Importing-transactions-with-a-CSV).

#### Mercury Invoicing and Bill Pay sync
- **Invoicing:** Syncs invoices and customers in near real time once ledger mapping is done. Invoice details are editable in Books. A match made in either product shows in both.
- **Bill Pay:** Syncs bills and vendors with two-way payment matching, but **on cash basis only**. On accrual, bills must be recorded directly in Books (UI or API `POST /books/bills`).

Source: [Integrations Mercury Books supports](https://support.mercury.com/hc/en-us/articles/53485331881364-Integrations-Mercury-Books-supports).

### 2.5 Transactions and categorization
- **Transactions page:** A grid with a **Ledger account** column (hover to pick), a **Tags** column (drag the cell corner to fill, or copy and paste, then save from the bottom action bar), and filters, including filtering for uncategorized items. Sorting by amount is recommended for review.
- **Side panel (edit mode):**
  - Ledger account per line
  - Memo per line
  - Tags on the whole transaction or on a line
  - **Split** (add line items with account, memo, and amount; amounts must be entered manually because there is no remainder auto-fill, and lines must sum to the total; no percentage splits)
  - Match to an invoice, bill, or payroll run
  - "Linked transfer" link
  - Link out to the original banking transaction
  - Notes and receipts from banking appear automatically
- **Matched transactions** take their categories from the invoice or bill lines. To recategorize them, edit the source document or unmatch first.
- **Bulk categorization:** Through **Command**, which groups transactions by proposed ledger and asks for approval per group. The API and MCP accept up to 100 per call, all or nothing.
- **Review status:** Transactions and journal entries carry `reviewed` / `unreviewed` (API).
- **Personal flag:** Transactions have a `personal` boolean (API).

Source: [Categorizing and splitting transactions](https://support.mercury.com/hc/en-us/articles/53569779512724-Categorizing-and-splitting-transactions).

#### Auto-categorization (3-layer pipeline)
1. **Rules.** User rules always win.
2. **Similarity matching.** Compares merchant, description pattern, and account against transactions coded before.
3. **AI model.** Reads the description and amount together with the chart of accounts and suggests a ledger.

If none of these is confident, the transaction stays **uncategorized**. No confidence threshold is published.

- **Learning:** Corrections improve future suggestions, and the article says learning is shared with the banking dashboard.
- **Stability:** Books never overrides a category the user set, except to relink **transfers** when the other side arrives.
- **Controls:** There is no off toggle in Books. It is weaker on large historical backfills and vague descriptions.
- **API field `categorizationMethod`:** `ai | rules | similarity | transferBetweenAccounts | user | uncategorized`.

Source: [How auto-categorization works](https://support.mercury.com/hc/en-us/articles/53569783164948-How-auto-categorization-works-in-Books).

#### Categorization rules
- **UI:** The Rules page, reached from the settings icon above the transactions grid. Create, edit, and delete. **Edits and new rules apply only to future transactions**, with no retroactive application. Users should keep conditions narrow so only one rule matches.
- **Exact API schema** (`POST /books/rules`):
  - **Conditions:** 1–10, combined with AND only.
  - **Condition types:**
    - `amount` with operator `lessThan | lessThanOrEqualTo | greaterThan | greaterThanOrEqualTo | equalTo` and a signed amount (in > 0, out < 0). A range is two amount conditions.
    - `description` contains (case-insensitive)
    - `counterparty` name (exact; Mercury transactions only)
    - `debitCard`
    - `creditCard`
    - `user`
    - `customCategory` (a banking spend category)
  - **Outputs:** exactly one `setLedger`.
  - **No priority field.** Books orders rules by **specificity**, and the first match wins.
  - **Statuses:** `active | inactive | invalid`. Each rule also has a `lastApplied` timestamp.
  - There is no update endpoint (delete and recreate). Duplicate conditions are rejected.

Sources: [Managing categorization rules](https://support.mercury.com/hc/en-us/articles/53569801101844-Managing-categorization-rules), [createBooksCategorizationRule](https://docs.mercury.com/reference/createbookscategorizationrule.md).

#### Tags (dimensions / "classes")
- **Scope:** Tags can go on transactions, journal entries, and individual lines. They are managed under Settings > Tags (create, rename, delete).
- **Groups:** Per the help center, only the **Department** tag group exists. The MCP docs mention groups like "Client or Contractor" (verify).
- **Reports:** Every report can be filtered by **one** tag at a time. There is no side-by-side comparison of departments.
- **Limits:** Tags can't be made required, and they don't affect the GL category.

Source: [Tagging transactions in Books](https://support.mercury.com/hc/en-us/articles/53485690417556-Tagging-transactions-in-Books).

#### Three different "category" concepts
Mercury keeps three separate systems:
- **Mercury spend categories** (banking, used for Insights)
- **Books ledger accounts**
- **ERP GL codes** (QBO/Xero/NetSuite, used by the legacy sync)

They are **not linked**. Command needs to be told explicitly to use a "ledger account".

Source: [Understanding categories, ledger accounts, and ledger codes](https://support.mercury.com/hc/en-us/articles/53486566643988-Understanding-categories-ledger-accounts-and-ledger-codes-across-Mercury).

### 2.6 Transfers between accounts
- **Auto-pairing:** Books pairs the two legs by amount and date (within a few days) and posts both to the system ledger **"Transfer Between Accounts"** (asset subType `transfersBetweenAccounts`).
- **Credit card payments** are treated as transfers.
- **Transfers to external accounts** link only if the other account is in Books.
- **Unmatched legs:** Causes include the other account not being connected, legs settling too far apart, or a fee or FX difference. Fix by categorizing manually, or record a fee with a manual journal entry.
- **UI:** The grid doesn't show link status. Open the side panel and look for "Linked transfer".

Source: [Matching transfers between accounts](https://support.mercury.com/hc/en-us/articles/53485764869396-Matching-transfers-between-accounts).

### 2.7 Invoices, bills, AR/AP, payment matching
- **Automatic matching:** Mercury Bill Pay payments and Mercury Invoicing payments received into Mercury accounts are matched automatically.
- **Manual matching** covers external accounts, invoices and bills tracked from another tool, and anything Mercury couldn't match.
- **Match flow:**
  1. Open the transaction panel and click the match icon.
  2. Books **suggests** invoices or bills by date and amount, with the closest one preselected.
  3. Multi-select is allowed. Watch the **Applied / Remaining** amounts.
  4. Resolve any difference and confirm.
- **After matching:** The transaction's journal entry takes on the document's line items. Matching is one transaction at a time.
- **Partial payment:** The amount is allocated **pro-rata across lines**. The balance can stay open, be closed, or the document can be adjusted.
- **Overpayment:** The excess goes to another ledger, or the payment amount is adjusted.
- **Unmatch:** Reverses the journal entry, restores the open balance, and leaves the transaction uncategorized. It affects every document linked to that payment.
- **Payments Books can't see:** For external accounts, connect or import the account. For cash payments, create an account and add the transaction. For payments before the start date, clear AR or AP with a journal entry.
- **Status labels seen:** "Paid — Needs Action" and a matching banner. Books' matching rules are stricter than Invoicing's.
- **API model:**
  - Accrual source `type`: `invoice | bill | payroll`
  - `status`: `open | paid | draft | cancelled | processing`
  - `displayStatus` adds `overdue | partiallyPaid`
  - Payment application `status`: `proposed | confirmed | rejected`; `sourceType`: `bankTransaction | customerCredit | manual`
  - Bills need a vendor (Books counterparty or Mercury recipient). Invoices need an Invoicing customer ID and a `referenceNumber`.
  - Lines may be negative, but the total must be positive.
  - Cancelled documents can't be edited. Paid documents allow only line-ledger changes.
  - You cannot mark a document paid without a matching transaction.

Sources: [Matching payments to invoices and bills](https://support.mercury.com/hc/en-us/articles/53569831754772-Matching-payments-to-invoices-and-bills), [Books API use cases](https://docs.mercury.com/reference/books-api-use-cases.md).

### 2.8 Journal entries
- **Origins:** Every transaction is backed by a journal entry. On **accrual**, invoices and bills create a journal entry when posted; on **cash**, when the payment is matched. Each Gusto run is a journal entry.
- **Manual entry:**
  1. Open Journal Entries and click **Create Journal Entry**.
  2. Set the date and description.
  3. Add at least 2 lines, each with ledger, memo, and amount.
  4. Check that debits equal credits, then **Save**.

  Rows can be **pasted from a spreadsheet**.
- **Export:** Manual journal entries export to **XLSX** from the download icon.
- **API fields:** `datetime`, `description` (≤512), and lines with `amount`, `debitCredit`, `description` (≤4000), `ledgerId`, and `tagIds`. Also `isOpeningBalance`, `reviewStatus`, `creationSource` (`manual | transaction | accrual | paymentApplication | legacy | scheduledAccrual`), `categorizationStatus` (`pending | delayed | completed | notAttempted`), and `modifiedBy` for the audit log.
- **Not offered natively (per the API guide):** recurring entries (the guide suggests scheduling them client-side) and reversing entries.
- **Accrual adjustments:** Accruals, deferrals, prepaids, and depreciation are done with manual journal entries or Command.

Sources: [Creating and managing journal entries](https://support.mercury.com/hc/en-us/articles/53569866839700-Creating-and-managing-journal-entries), [bulkCreateBooksJournalEntries](https://docs.mercury.com/reference/bulkcreatebooksjournalentries.md).

### 2.9 Reconciliation
- **Windows:** Configured per account, sequential, contiguous, and non-overlapping. The user sets each end date, so a window can be a calendar month or the statement period.
- **Mercury accounts are automatic:** When the monthly statement is generated, Books creates the reconciliation, marks entries reconciled, and stores the ending balance.
- **External accounts** (Plaid, Stripe, PayPal, CSV) are reconciled manually:
  1. Open Reconciliation, pick the account, and click **Start reconciliation**.
  2. Either choose **Start from statement** (upload a **PDF**; Mercury extracts the ending date and balance), or choose **Manual** and enter the ending date and balance, then click Start.
  3. Compare and resolve differences, then click **Complete reconciliation**.
- **States:** In progress (can be cancelled from the gear icon), Completed (can be deleted from the gear icon). **Deleting a reconciliation also deletes all later ones.** Transactions are kept.
- **Late transactions:** A transaction dated in a completed window is **not** added automatically. Delete the reconciliation, add the transaction, and redo it.
- **Mismatch checklist:** missing transactions, duplicates (CSV plus linked feed), edge dates (Books uses the **authorization date**, statements use the posting date), opening balance, skipped entries, one-sided transfers.

Source: [Reconciling accounts](https://support.mercury.com/hc/en-us/articles/53569878635156-Reconciling-accounts-in-Mercury-Books).

### 2.10 Close process / month-end
No help article documents an explicit "close period" or "lock date" UI. This picture is **inferred**:
- The missing-transactions article says that after a period is "reconciled and closed", new transactions dated in it aren't added.
- The reports API has `includeOnlyClosed=true`, which excludes activity after the "latest close".
- The API and MCP list "closing periods" as unsupported, which implies a UI-only close action exists.
- The only documented way to redo a period is deleting its reconciliation, which cascades to later ones.
- The pre-report checklist is: clear uncategorized items, reconcile, review unreconciled entries, match invoices and bills.

**Verify in the live app.** Sources: [Why some transactions are missing](https://support.mercury.com/hc/en-us/articles/53486915350292-Why-some-transactions-are-missing-from-Books), [Books API use cases](https://docs.mercury.com/reference/books-api-use-cases.md).

### 2.11 Financial statements and reports
- **Four reports:**
  - **Profit & Loss**
  - **Balance Sheet** (includes Retained Earnings and Current Year Earnings)
  - **Cash Flow**: an *analysis* of per-account starting balance, ending balance, and net change. It is **not** a GAAP operating/investing/financing statement.
  - **General Ledger**: every line entry, read-only.
- **Period selector:** monthly, quarterly, and annual columns, a custom range, and multi-year ranges for comparison. Periods before the start date are hidden.
- **Filter:** one tag at a time.
- **Drill-down:** Click a cell to see the entry list, then open the source transaction, invoice, or journal entry in a side panel.
- **Export: XLSX only** (no CSV or PDF). The file carries an "as of" header.
- **Limits:** No custom report builder (use the GL export instead). The report basis can't be toggled. Zero-activity accounts still show.
- **API:** `amounts` (own) vs `totalAmounts` (including children). Report rows form a tree. Periods widen to full boundaries.

Source: [Understanding reports](https://support.mercury.com/hc/en-us/articles/53485892882452-Understanding-reports-in-Mercury-Books).

### 2.12 Home page (dashboard)
- **Date-range selector:** presets or custom. Chart granularity adapts (daily, weekly, monthly, quarterly).
- **Widgets:**
  - **Cash**: banks minus cards plus processor balances, with a chart.
  - **Burn rate**: average monthly net outflow over the last 3 *completed* months. It ignores the date range and is hidden if net cash flow was positive or there's less than 3 months of history.
  - **Runway**: cash divided by burn.
  - **Revenue**: trend plus a breakdown of revenue sources by revenue account.
  - **Expenses**: by category, each shown as a percentage of revenue with a bar scaled to the largest category. Categories under 1% show "<1%".
- **Other:** A count of uncategorized transactions with a link to them. Not customizable. Treasury is excluded.
- **Setup checklist:** Lives here, according to the migration article.

Source: [Understanding your Books home page](https://support.mercury.com/hc/en-us/articles/53485957148692-Understanding-your-Books-home-page).

### 2.13 Receipts and attachments (banking-side, flows into Books)
- **Upload channels:**
  - "Match Receipts" on the Transactions page (PDF, PNG, JPEG)
  - Email forward to `receipts@mercury.com` from a verified address
  - Reply to a reminder email
  - **Gmail** connection (auto-detects receipt emails)
  - **SMS** replies and texts
  - Mobile app
  - Reimbursements
- **Auto-matching:** If several transactions match, the one without a receipt wins. A second receipt is added as an extra attachment. A failure triggers an email with a retry link.
- **Limits:** Mercury cards only. Past year only. One charge per receipt. Invoices match only after payment.
- **Policies:** Admins set receipt policies (Team Spend > Policies). Reminders are weekly.
- **In Books:** Receipts and notes show on the transaction. The API exposes `attachments[]` (id, fileName, presigned `downloadUrl` valid for 1 hour) when `enrich=true`.

Source: [Automatically match receipts](https://support.mercury.com/hc/en-us/articles/32686065397012-Automatically-match-receipts-to-transactions).

### 2.14 Bill Pay (AP) and Invoicing (AR), the feeder products
- **Bill Pay:**
  - Bill inbox email per account (forward or auto-forward; unknown senders are flagged)
  - **OCR extraction** (click a field to highlight its source in the PDF)
  - Approval rules and a "Needs Approval" queue
  - Recipient matching
  - Payment by ACH, check, or domestic/international wire, including recurring payments
  - Multiple GL codes per bill
  - Duplicate detection
  - Free and unlimited
- **Invoicing:**
  - Unlimited free invoices and payment links
  - Card, Apple Pay, and Google Pay through the customer's own Stripe account (2.9% + $0.30)
  - Recurring invoices and ACH debit on paid plans
  - Customers and product catalog

Sources: [Bill Pay overview](https://support.mercury.com/hc/en-us/articles/28768945847316-Bill-Pay-overview), [Mercury invoicing overview](https://support.mercury.com/hc/en-us/articles/29647747304084-Mercury-invoicing-overview).

### 2.15 Legacy ERP integrations (QBO / Xero / NetSuite): the pre-Books "Accounting page"
- **Accounting page (banking):** Admin and Bookkeeper users review transactions, assign GL codes, classes, departments, and locations, attach receipts and notes, **mark them "Ready"**, then **Sync** manually or by the daily auto-sync. A Synced tab shows history, and failed syncs are not retried.
- **AI suggestions:** Marked with a sparkle icon and based on past behavior. Auto-categorization can be turned off under Accounting > Settings.
- **Banking rules:**
  - Attributes in priority order: custom category > counterparty > team member > card > merchant type.
  - Merchant rules apply to cards only.
  - A rule can also **exclude from review**.
  - The more specific rule wins.
  - Rules apply to future transactions only.
- **Classes, departments, and locations:** Imported from QBO or NetSuite. Xero tracking categories are not supported. Values are locked after sync.
- **QBO object mapping:**
  - Scheduled bill → Bill
  - Payment or card spend → Expense
  - Incoming payment → Deposit
  - Internal transfer → Transfer
- **Sync behavior:** One-way. QBO Desktop is not supported. NetSuite enriched sync requires a paid plan.
- **Xero:** Free. Connect from Settings > Integrations, choosing to sync history or start from today.
  - Flow: Mark as Ready, then Sync manually or by the daily auto-sync. Failures are not retried, and the Synced tab shows history.
  - Record mapping: scheduled bill → Bill (and again when paid); payments and card spend → Expense; incoming → Deposit; internal transfer → Transfer.
  - Fields: GL code, date, counterparty, amount, notes, attachments, memo, bank description, bill invoice details.
  - Tracking categories are not supported.
  - Mercury Credit transactions feed a "Mercury Credit" account in Xero.
- **NetSuite:** Connect, then map Mercury accounts to NetSuite GL accounts. Bank data lands on NetSuite's Match Bank Data page once a day. Enriched GL coding is Pro or paid only.
  - Record mapping:

    | Mercury transaction | NetSuite record |
    |---|---|
    | Scheduled bill | Bill, plus Bill Payment once paid |
    | Credit card purchase | Credit Card Charge |
    | Credit card refund | Credit Card Refund |
    | Other card credits | Journal Entry (single GL code) |
    | Debit card spend | Journal Entry |
    | Outgoing ACH, wire, or check | Journal Entry |
    | Incoming payment | Deposit |
    | Transfers, IO, Treasury | No record (bank feed only) |

  - Fields: class and department (a NetSuite-required department blocks sync until filled).
  - All Mercury accounts sync; you can't choose a subset.
  - Sources: [Xero](https://support.mercury.com/hc/en-us/articles/28777055778580-Integrating-with-Xero), [NetSuite](https://support.mercury.com/hc/en-us/articles/28743190951572-Integrating-with-NetSuite).
- **Exports:**
  - Transactions as CSV or XLSX (filtered)
  - Monthly statements as QBO- or NetSuite-formatted CSV
  - Bulk receipts and attachments (31-day windows, link valid 48 hours)
- **Books relationship:** Turning on Books **stops enriched sync** to the ERP (only one enrichment system at a time), but the plain bank feed (amount, date, description) keeps flowing. Books does **not** export or sync to QBO or Xero.

Sources: [Categorizing with GL codes](https://support.mercury.com/hc/en-us/articles/28768456064276-Categorizing-your-transactions-with-GL-codes), [Integrating with QBO](https://support.mercury.com/hc/en-us/articles/28775977522068), [Classes, departments, and locations](https://support.mercury.com/hc/en-us/articles/43275244012820-Using-classes-departments-and-locations-in-Mercury), [Bulk export](https://support.mercury.com/hc/en-us/articles/28768700685844-Bulk-export-statements-receipts-and-CSVs-from-Mercury-Business), [Using Books alongside another system](https://support.mercury.com/hc/en-us/articles/53486718418452-Using-Mercury-Books-alongside-another-accounting-system), [accounting automations](https://mercury.com/accounting-automations).

### 2.16 Tax prep and 1099s
- **Books is not a tax product.** Mercury does not prepare or file returns and does not certify the books.
- **1099 filing is a banking feature:** $5 per federal or state NEC/MISC filing on the free plan, unlimited on Plus and Pro. It includes W-9 auto-scan to pre-fill 1099s, corrections, and e-delivery or postal delivery.
- **Not documented for Books:** sales tax, tax mapping, and tax-line reports.

Sources: [What Books can and can't help with](https://support.mercury.com/hc/en-us/articles/53486433497620-What-Mercury-Books-can-and-can-t-help-with), [pricing](https://mercury.com/pricing).

### 2.17 Accountant and bookkeeper collaboration and permissions
- **Access comes from Mercury team roles.** Each role has a **"Mercury Books" toggle** that grants 4 permissions:
  - **All accounts** (required; Books spans every account)
  - **Accounting** (required)
  - **Invoice creation** (needed for payment matching)
  - **Recipient management** (needed to edit vendors)

  The toggle turns itself off automatically if any of the four is removed.
- **Invite:** Company name > Settings > Team > invite by email, with a role that has Books enabled. Roles are created under the Roles tab.
- **All-or-nothing access:** There are no internal Books permission levels and **no read-only or reports-only role**. Export XLSX for viewers instead. A role can have Books without send-money permission. Seats are **unlimited**.
- **Remove access:** Settings > Users, or move the person to a role without Books.
- **Bookkeeper paths:** Get matched (intro email within 1–2 business days, copying the firm and a Mercury partner manager; the firm bills the client directly), Bring your own, or DIY. The path can be changed later.
- **Advisor Portal (Mercury for Accountants partners):**
  - **Clients page:** Managers add a client by entering the client admin's email; the admin approves and invites the firm's managers.
  - **All Accounts view:** Balances and money movement across clients, plus bulk statement downloads.
  - **Users page:** Roles **Manager** (all clients, staffing, referrals and payouts) and **Staff** (assigned clients only).
  - **"Open Books"** next to a client's name opens that client's books.
  - Switching between clients is done from "Switch Books" in the org menu. **Only one client's books per browser session**; use separate profiles or incognito for more.
- **Partner program and referral bonuses** exist (help-center article titles only).
- **Client must subscribe first:** Only a client admin can add the Books subscription.

Sources: [Sharing access](https://support.mercury.com/hc/en-us/articles/53486200402196-Sharing-access-to-your-books), [Working with a bookkeeper](https://support.mercury.com/hc/en-us/articles/53486084907796-Working-with-a-bookkeeper-in-Mercury-Books), [Adding your clients](https://support.mercury.com/hc/en-us/articles/53486302522132-Adding-your-clients-to-Mercury-Books), [Advisor Portal](https://support.mercury.com/hc/en-us/articles/54633912036116-Using-the-Advisor-Portal), [Partner program](https://support.mercury.com/hc/en-us/articles/54633849619220-Joining-the-Mercury-for-Accountants-partner-program), [Referrals](https://support.mercury.com/hc/en-us/articles/54633993722388-Referring-clients-to-Mercury-and-earning-bonuses).

### 2.18 Multi-entity
- **One Books instance per Mercury organization** (`booksId`).
- **No consolidation, intercompany, or multi-entity reporting is documented.**
- Each entity can use a different accounting system.
- Accountants switch entities through "Switch Books" or the Advisor Portal.
- The API and MCP need **one token or connection per organization**.

Sources: [Adding your clients](https://support.mercury.com/hc/en-us/articles/53486302522132-Adding-your-clients-to-Mercury-Books), [Using the Books API and MCP](https://support.mercury.com/hc/en-us/articles/55709370504852-Using-the-Mercury-Books-API-and-MCP).

### 2.19 AI assistant: Command
- **What it is:** A chat agent in the left nav, shared between banking and Books.
- **Books uses:**
  - Q&A about spend, trends, and GL codes
  - **Bulk categorization** (grouped by proposed ledger, approved per group)
  - Drafting **journal entries** (accruals, adjustments)
  - Chart-of-accounts organization and bulk account creation
  - Recategorizing invoices and bills in bulk
  - First-line support with escalation to a human
- **Confirmation model:** "Every action requires user confirmation."
- **Limits:** Command gives no accounting, tax, or legal advice.

Sources: [Command](https://mercury.com/command), [CPA Practice Advisor](https://www.cpapracticeadvisor.com/2026/09/30/mercury-debuts-accounting-software-for-its-digital-banking-platform/190825/), [Getting help](https://support.mercury.com/hc/en-us/articles/53486536670484-Getting-help-with-Mercury-Books).

### 2.20 Books MCP and Books API (released Nov 18, 2026)
- **MCP server:** `https://mcp.mercury.com/mcp` (streamable HTTP, OAuth with scopes; the protected-resource metadata is at `/.well-known/oauth-protected-resource`). Setup instructions cover Claude.ai custom connectors, Claude Code, and Codex CLI. ChatGPT and Cursor are named. Writes **post immediately with no approval step**, so the docs advise previewing first.
- **REST API:**
  - Base `https://api.mercury.com/api/v1`, bearer token created in Settings > API tokens.
  - The token acts as the user who created it, and that user must have the Books permissions plus all-accounts visibility.
  - Error codes: 400 (nothing applied), 403, 409 (Invoicing still records the payment), 500 (may be partially applied).
- **Endpoints and MCP tools:**

| Area | Read | Write |
|---|---|---|
| Instances / sources | `GET /books/instances`, `GET /books/source-accounts`, `GET /books/transactions` (by source account, date, reviewStatus; `enrich`), `GET /books/transaction/{id}` | `POST /books/transactions/categorize` (≤100, splits) |
| Rules | `GET /books/rules` (ordered by priority) | `POST /books/rules`, `DELETE /books/rule/{id}` |
| Ledgers | `GET /books/ledgers`, `GET /books/ledger/{id}`, `GET /books/ledger-balances` (≤100 accounts; children don't roll up), `GET /books/line-entries` | `POST/PUT/DELETE /books/ledgers` (≤100, per-item results), `PUT /books/ledgers/opening-balances` |
| Journal entries | `GET /books/journal-entries` (filters: date, account, amount, keywords, tagIds, creationSource, categorizationMethod, reviewStatus), retrieve one | bulk create / `PUT` update / `DELETE` |
| Tags | `getBooksTagGroups`, `getBooksTags` | none (tags can't be created) |
| Bills / invoices | list and get | `POST /books/bills`, `POST /books/invoices`, `PATCH` with `lineChanges` |
| Payment applications | — | `POST` and `DELETE /books/line-entry/{lineEntryId}/payment-applications` |
| Reports | `GET /books/reports/profit-and-loss`, `/balance-sheet`, `/cash-flow` (`period` = monthly / quarterly / yearly; `includeOnlyClosed`) | — |

- **Not supported:** closing periods, reconciling, matching or unmatching transfers, editing rules, creating tags, connecting feeds, editing Mercury-linked ledgers, multi-org tokens.

Sources: [Using the Books API and MCP](https://support.mercury.com/hc/en-us/articles/55709370504852-Using-the-Mercury-Books-API-and-MCP), [Supported MCP tools](https://docs.mercury.com/docs/supported-tools-on-mercury-mcp), [Books API use cases](https://docs.mercury.com/reference/books-api-use-cases.md), [docs index](https://docs.mercury.com/llms.txt).

### 2.21 Support model
- **Order of help:** Command first, then a support specialist, who can escalate to a specialized team.
- **Changes that need support:** start date moved later, basis change, CoA replacement, opening-balance correction, batch GL account adds, bookkeeper matching.
- **Out of scope:** accounting, tax, or audit-readiness advice.

Sources: [Getting help](https://support.mercury.com/hc/en-us/articles/53486536670484-Getting-help-with-Mercury-Books), [What Books can and can't help with](https://support.mercury.com/hc/en-us/articles/53486433497620-What-Mercury-Books-can-and-can-t-help-with).

### 2.22 Explicitly absent or unconfirmed
Not documented anywhere in public material:
- inventory
- projects or job costing
- budgets or forecasting (in Books)
- multi-currency
- sales tax
- fixed-asset register
- revenue-recognition schedules
- recurring or reversing journal entries
- consolidation
- custom reports
- read-only roles
- required tags
- percentage splits
- audit-log UI (the API has `modifiedBy`)
- attachments on journal entries

---

## 3. Accounting method details

| Topic | Mercury Books behavior | Source |
|---|---|---|
| **Basis** | Cash **or** accrual, chosen at setup and fixed for the whole book. Reports can't be toggled between bases. Only one change is allowed, through support, and it triggers a full rebuild. | [Choosing your accounting method](https://support.mercury.com/hc/en-us/articles/53484888700948-Choosing-your-accounting-method) |
| **Cash basis** | Revenue when paid and expense when paid. Invoices and bills create no AR or AP. Payroll posts on the **run date**, even if cash leaves later. Bank, card, and processor activity posts on the transaction date. Adjustments are manual journal entries or Command. | [Cash basis](https://support.mercury.com/hc/en-us/articles/54805137387924-Using-Mercury-Books-on-cash-basis) |
| **Accrual basis** | An invoice creates AR on the invoice date; a bill creates AP on the bill date. A matched payment clears AR or AP. Unmatched bill payments risk double-counting the expense. **Bill Pay integration is unavailable on accrual**, so bills are entered in Books. Accrued expenses, deferred revenue, prepaids, and depreciation all use manual journal entries. | [Accrual basis](https://support.mercury.com/hc/en-us/articles/54804887205012-Using-Mercury-Books-on-accrual-basis) |
| **Transfers** | Auto-paired by amount and date within a few days to the "Transfer Between Accounts" asset (subType `transfersBetweenAccounts`). These are balance-sheet only. If one shows on the P&L, it is miscategorized. Treasury transfers stay one-sided (manual journal entry). | [Matching transfers](https://support.mercury.com/hc/en-us/articles/53485764869396-Matching-transfers-between-accounts) |
| **Credit card payments** | Recorded as a transfer between the bank and the card liability. Card charges are signed positive on the card source account. | Same, and the API use-cases page |
| **Processor payouts** | Stripe and PayPal clearing accounts. Payouts are transfers to the bank, and revenue is recognized at the gross charge in the clearing account. | [Stripe](https://support.mercury.com/hc/en-us/articles/53485499772308-Using-Stripe-with-Mercury-Books) |
| **Payroll** | Gusto runs post as balanced journal entries to required ledgers (wagesExpense, payrollTaxExpense, employerBenefitsExpense, wagesPayable, payrollTaxPayable, payrollClearing, etc.). Bank debits are matched manually: expense lines on cash, payable lines on accrual. Other providers need manual journal entries. | [Gusto](https://support.mercury.com/hc/en-us/articles/53569754929556-Using-Gusto-with-Mercury-Books) |
| **Owner draws / contributions** | **Not documented.** The API offers equity subTypes `equity` and `retainedEarnings`. Presumably the user categorizes to custom equity ledgers. | [createBooksLedgers](https://docs.mercury.com/reference/createbooksledgers.md) |
| **Loans** | **Not documented** as a workflow. `financialAccountType` includes `loan`, and the liability subType `nonCurrentLiabilities` exists. Principal vs interest splitting would be a manual split. | Same |
| **Fixed assets / depreciation** | No asset register. Use the `nonCurrentAssets` subType plus manual depreciation journal entries, or Command. The API guide suggests scheduling recurring depreciation entries client-side. | Accrual article, API use cases |
| **Opening balances** | Three mechanisms: (1) a per-ledger **Opening balance** field on the CoA (API `PUT /books/ledgers/opening-balances`; not allowed for Mercury-linked ledgers); (2) a manual journal entry flagged `isOpeningBalance`, against the required `openingBalances` ledger; (3) for Plaid accounts, an opening balance set at connect time (the day before the start date). Mercury accounts are skipped because they sync. For a mid-year cutover, YTD P&L account totals are also entered as opening balances. | [QBO migration](https://support.mercury.com/hc/en-us/articles/53484970591892-Moving-from-QuickBooks-Online-QBO-to-Mercury-Books) |
| **Retained earnings** | System ledgers `retainedEarnings` and `currentYearEarnings` appear on the balance sheet. | [Reports](https://support.mercury.com/hc/en-us/articles/53485892882452-Understanding-reports-in-Mercury-Books) |
| **Uncategorized** | Required ledgers `uncatInflow` and `uncatOutflow` (subType `uncategorizedAssets` exists). Every imported transaction appears to post a journal entry immediately against an uncategorized ledger until it is categorized (inferred from the API's required-ledger enums and `journalEntryId`; not stated in the docs). | API enums |
| **Transaction dating** | Linked-account transactions are dated by **authorization date**, not posting date. | [Reconciling](https://support.mercury.com/hc/en-us/articles/53569878635156-Reconciling-accounts-in-Mercury-Books) |

---

## 4. "How it works" implementation hints (for the rebuild)

1. **Data model (from the API):**
   - Organization → **Books instance** (one chart of accounts).
   - **Source accounts** (bank, card, commerce, manual) each post to one ledger.
   - **Transactions** are each backed by one **journal entry**, which has N **line entries**. Each line entry is one debit or credit to one ledger, with `opposingLedgerIds`, `tags`, `relatedLineEntryId`, and `sortOrder`.
   - **Accrual sources** (invoice, bill, payroll) carry lines and **payment applications** (a transaction line entry applied to a document).
   - Reports are trees of rows by columns.
   - IDs are base58 (≤22 characters).
   - Amounts are signed relative to the source ledger's natural `debitCredit`.
2. **Ledger schema:**
   - `name`, `sortCode` (digits, unique), `type`, `subType`, `debitCredit` (natural balance), `parentId`
   - flags `isRequired`, `editable`, `deletable`, `deleteBlockedReason` (`required | hasActivity | linkedSource | integrationMapped`)
   - `financialAccountType` (`bankAccount | creditCard | payments | payroll | loan | prepaidCard | accountsReceivable | accountsPayable | investment | treasury`)
   - `requiredLedgerPurpose`, which doubles as the **system-ledger inventory**: uncatInflow, uncatOutflow, accountTransfers, openingBalances, accountsReceivable, accountsPayable, wagesExpense, bonusExpense, commissionsExpense, contractorExpense, employeeReimbursements, severanceExpense, payrollTaxExpense, employerBenefitsExpense, healthInsuranceExpense, wagesPayable, payrollTaxPayable, employeeBenefitLiabilities, payrollLiabilities, payrollAdjustmentsClearing, retainedEarnings, currentYearEarnings, benefitsExpense, donationsExpense, benefitsPayable, payrollTaxAccruals, stockExerciseClearing, payrollClearing.
3. **SubType map:**
   - asset: currentAssets, nonCurrentAssets, transfersBetweenAccounts, uncategorizedAssets
   - liability: currentLiabilities, nonCurrentLiabilities
   - equity: equity, retainedEarnings
   - revenue: operatingRevenues, otherIncome
   - expense: costOfGoodsSold, operatingExpenses, otherExpenses
4. **Error codes worth mirroring:** duplicateName, duplicateSortCode, invalidLedgerParent, invalidLedgerReportCashFlow, deletingLedgerWithActivity, deletingParentLedger, modifyingRequiredLedger, integrationMapped, **invalidUnappliedPaymentsLedger** (implies an "unapplied payments" ledger concept), mercuryAccountLedger.
5. **Categorization is an asynchronous pipeline.**
   - The `categorizationStatus` values `pending | delayed | completed | notAttempted` suggest a queue: a transaction arrives, a journal entry posts to the uncategorized ledger, then the autocat job runs **rules → similarity (merchant, description pattern, account; past user codings) → model of undisclosed type (description + amount + CoA)**.
   - The result is stored as `autocatResult` and tagged with `categorizationMethod`.
   - Rules are matched by **specificity**, not by user-set priority.
   - Corrections feed similarity matching. The legacy banking-side suggestions were "based on past categorization behavior".
   - The model vendor is not disclosed.
   - **No human bookkeeper review is built in.** Human help comes only from optional partner firms billed separately.
6. **Transfer matcher:** Pairs legs by amount and a date window of a few days, and relinks when the second leg arrives. That relinking is the only case where the system changes a user-set category.
7. **Processor integrations:** Use a clearing-account pattern. Payout events carry the destination bank, which allows deterministic deposit-to-payout linking, and a later event recategorizes a provisional revenue deposit as a transfer.
8. **External data:** External banks and cards come through **Plaid** (2-year history), with sync cadence driven by the provider. Stripe, PayPal, and Gusto use direct **read-only OAuth** integrations. Gusto syncs every 15 minutes or hourly.
9. **Mercury-native data needs no aggregator.** Transactions appear within seconds, with notes, receipts, counterparty, card, team member, spend category, and `transactionMethodKind` (about 50 enum values) available for rules and categorization.
10. **Reconciliation:** Mercury accounts auto-reconcile when the monthly statement is generated. External accounts use **PDF statement extraction** to get the ending date and balance. Windows are a linked list, which is why deleting one cascades to later ones.
11. **Review status** (`reviewed / unreviewed`) exists on transactions and journal entries, separate from categorization.
12. **creationSource** includes `scheduledAccrual` and `legacy`. This suggests an internal scheduled-accrual feature, possibly unreleased, and a legacy import path. Worth watching.
13. **Payment application `sourceType: customerCredit`** suggests customer credits or overpayments are modeled.
14. **One enrichment system per organization:** turning on Books disables the enriched ERP sync to avoid two charts of accounts.
15. **Permissions** reuse the banking role system (4 flags). Books itself has no RBAC.
16. **Rule constraints** (API): AND only, at most 10 conditions, exactly one `setLedger` output, no update endpoint, future transactions only.

---

## 5. Comparison: Mercury Books vs QuickBooks Online / Xero / Pilot / Digits

Legend:
- **✓** documented
- **✗** documented as unsupported
- **?** not documented
- **(GK)** general knowledge, not verified in this research pass
- Pilot is a **done-for-you bookkeeping service** (human accountants on top of QBO/NetSuite), not self-serve software, so its row is a different category.

| Feature | Mercury Books | QuickBooks Online | Xero (US) | Pilot | Digits |
|---|---|---|---|---|---|
| Price | $35/mo (free through 2026); needs a Mercury account | Simple Start $38 / Essentials $85 / Plus $140 / Advanced $340 (after the Aug 2026 increase, per Poof) | Early $27 / Growing $59 / Established $97 (from Oct 1, 2026) | Service: third parties list Essentials at $99–199/mo, Core at $499–599/mo | Not confirmed; G2 lists an "Essentials" plan at $65/mo; outcome-based pricing for firms |
| Bank requirement | Mercury only | Any | Any | Any | Any |
| Double-entry GL, CoA hierarchy | ✓ | ✓ (GK) | ✓ (GK) | Via QBO/NetSuite (GK) | ✓ (GK) |
| Cash and accrual | ✓, one basis per book, no toggle | ✓, toggle per report (GK) | ✓ (GK) | ✓, accrual typical (GK) | ✓ (GK) |
| AI auto-categorization | ✓ rules → similarity → AI | Suggestions + bank rules | Suggestions + bank rules (GK) | Human + software | ✓ custom ML; vendor claims 95%+ auto-booked |
| Rules | ✓ (AND, 7 condition types, set ledger only) | ✓ (GK) | ✓ (GK) | n/a | ✓ (GK) |
| Native bank data without an aggregator | ✓ Mercury accounts | ✗ | ✗ | ✗ | ✗ |
| External bank feeds | Plaid + CSV | ✓ | ✓ | ✓ | ✓ |
| Reconciliation | Auto for Mercury; PDF statement for others | Manual (GK) | Manual matching (GK) | Done by staff | Automated (GK) |
| Receipts | ✓ (banking-side capture, shows in Books) | ✓ (GK) | ✓ (GK) | ✓ | ✓ (GK) |
| Invoicing / AR | Via Mercury Invoicing + AR in Books | ✓ built in | ✓ | n/a | ✓ (vendor) |
| Bill pay / AP | Mercury Bill Pay (cash basis only for sync); AP in Books | ✓ | ✓ | n/a | ✓ (vendor) |
| Journal entries | Manual, paste rows; no recurring or reversing | ✓ incl. recurring and reversing (GK) | ✓ incl. auto-reversing (GK) | by staff | ✓ (GK) |
| Reports | P&L, BS, cash-flow *analysis*, GL; XLSX only | Extensive + custom (GK) | Extensive + custom (GK) | Monthly package | P&L, BS, CF, dashboards (GK) |
| Statement of cash flows (GAAP) | ✗ | ✓ (GK) | ✓ (GK) | ✓ | ? |
| Classes / dimensions | Tags (Department group only), one-tag filter | Classes and locations on Plus+ | Tracking categories (GK) | n/a | Dimensional accounting on a higher tier (third-party review) |
| Close / lock | Inferred period close; reconciliation-based | Closing date + password (GK) | Lock dates (GK) | Monthly close by staff | AI close agents (third-party review) |
| Payroll integration | Gusto only | QB Payroll + many apps | Gusto + others (GK) | ✓ | ? |
| Multi-entity / consolidation | ✗ (one book per org) | ✗ native (GK) | ✗ native (GK) | ✓ service | ? |
| Multi-currency | ✗ USD only | ✓ Plus+ (GK) | ✓ Established (GK) | ✓ | ? |
| Inventory / projects / budgets | ✗ / ✗ / ✗ | ✓ Plus+ | Partial (GK) | n/a | ? |
| 1099 / tax | 1099 in banking; no tax prep | 1099 e-file (GK) | 1099 (GK) | Tax add-on (GK) | ? |
| Accountant access | Unlimited seats; Advisor Portal; all-or-nothing | QBO Accountant; granular roles (GK) | Advisor role (GK) | Your Pilot team | ✓ (GK) |
| AI assistant | Command (confirms each action) | Intuit Assist (GK) | JAX (GK) | ? | Agents (bookkeeping, finance, reporting, accounting) |
| MCP / API | ✓ Books MCP + REST (Nov 2026) | REST API (GK) | REST API (GK) | ✗ | ? |
| App ecosystem | Small (Stripe, PayPal, Gusto) | Very large | Large | n/a | Small |
| Migration import | CoA + opening balances only; no history | ✓ conversions (GK) | ✓ conversions (GK) | Done by staff | ? |

Comparison sources: [Poof comparison](https://www.poofai.com/blog/mercury-books-vs-poof), [Xero pricing](https://xero.com/pricing), [Pilot on Capterra](https://www.capterra.com/p/186313/Pilot/pricing/), [Pilot on G2](https://www.g2.com/products/pilot/pricing), [Digits](https://digits.com/), [Digits on G2](https://www.g2.com/products/digits), [Accounting Today on Digits](https://accountingtoday.com/news/digits-announces-outcome-based-pricing).

---

## 6. Third-party takeaways
- **Who it suits:** Reviewers agree it works for simple, Mercury-banked startups (P&L and balance sheet, no inventory or projects). They flag the Mercury lock-in, USD-only support, the small integration set, and the need for human review of AI categorizations ([The Rundown](https://www.therundown.ai/tools/mercury-books), [Poof](https://www.poofai.com/blog/mercury-books-vs-poof)).
- **Press:** Coverage repeats Mercury's claims: real-time AI categorization and reconciliation, every transaction traceable to its source, Command confirms each action, and free advisor seats. The CEO cites receiving books 15 days after month-end as the motivation ([CPA Practice Advisor](https://www.cpapracticeadvisor.com/2026/09/30/mercury-debuts-accounting-software-for-its-digital-banking-platform/190825/), [FinTech Global](https://fintech.global/2026/09/17/mercury-turns-banking-data-into-real-time-books/)).
- **Customer stories** (promotional):
  - RidgeWood CPA: live feed and auto-reconciliation are the biggest time savers.
  - Plantkind: the monthly close "just happens", invoice payment status flows through, and the company plans to use MCP ([RidgeWood](https://mercury.com/blog/ridgewood-mercury-books-story), [Plantkind](https://mercury.com/blog/plantkind-mercury-books-story)).

---

## 7. Discrepancies and items for the live-app agent to verify

| # | Conflict | Sources |
|---|---|---|
| 1 | Default entry start date: "incorporation date or Jan 1, **2025**, whichever is later" vs Books defaulting to "Jan 1, **2026**". | Start-date article vs QBO migration article |
| 2 | Payroll sync cadence: **every 15 min** vs **hourly**. | Connecting accounts vs Missing transactions |
| 3 | Tag groups: "only **Department**" vs MCP docs listing groups "such as **Client or Contractor**". | Tagging article vs MCP tools doc |
| 4 | Command requires confirmation for every action, but MCP and API writes **post immediately**. | Press/Command vs API article |
| 5 | Auto-categorization learning is "shared with banking", but categories and ledger accounts are "not linked". | Auto-cat article vs Categories article |
| 6 | Is there an explicit Close period or lock UI? The help center describes only reconciliations, but "closed period", `includeOnlyClosed`, and "closing periods unsupported via API" all exist. | Several |
| 7 | Can system ledgers be renamed? The help article says no; the API says required ledgers allow name, sortCode, and parentId edits. | Requesting a change vs createBooksLedgers |
| 8 | Bill Pay sync is **cash-basis only**. Confirm the accrual UI for entering bills in Books. | Integrations / Accrual articles |
| 9 | The help center says split percentages and a remainder auto-fill don't exist, and that rules can't have more than one output. Confirm in the UI. | Categorizing article |
| 10 | Rule condition types visible in the UI vs the 7 API condition types. Does the UI expose an "exclude" action like legacy banking rules? | Rules article vs API |
| 11 | CSV import sign convention, date formats, and duplicate detection are undocumented. | CSV article |
| 12 | Pricing-page FAQ says paid plans start at "$35/mo", but Plus is listed at $29.90. | Pricing page |
| 13 | Several search snippets claimed Books was "free through 2027". The primary sources say free through Dec 31, 2026. | Perks page (authoritative) |

---

## 8. Source URLs

**Mercury marketing, blog, and docs**
- https://mercury.com/books
- https://mercury.com/blog/introducing-mercury-books
- https://mercury.com/releases?category=Books
- https://mercury.com/perks/mercury-books
- https://mercury.com/pricing
- https://mercury.com/command
- https://mercury.com/accounting-automations
- https://mercury.com/blog/how-automated-transaction-categorization-works
- https://mercury.com/blog/ridgewood-mercury-books-story
- https://mercury.com/blog/plantkind-mercury-books-story
- https://docs.mercury.com/llms.txt
- https://docs.mercury.com/docs/supported-tools-on-mercury-mcp
- https://docs.mercury.com/reference/books.md
- https://docs.mercury.com/reference/books-api-use-cases.md
- https://docs.mercury.com/reference/createbookscategorizationrule.md
- https://docs.mercury.com/reference/createbooksledgers.md
- https://docs.mercury.com/reference/bulkcreatebooksjournalentries.md
- https://docs.mercury.com/reference/getbookstransactions.md

**Help center: Mercury Books category (id 53226214091028)**

Getting Started With Books:
- https://support.mercury.com/hc/en-us/articles/53480926332052-Getting-started-with-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53484888700948-Choosing-your-accounting-method
- https://support.mercury.com/hc/en-us/articles/53481125551124-Setting-your-entry-start-date
- https://support.mercury.com/hc/en-us/articles/53569720880788-Understanding-your-chart-of-accounts
- https://support.mercury.com/hc/en-us/articles/53486915350292-Why-some-transactions-are-missing-from-Books
- https://support.mercury.com/hc/en-us/articles/53484970591892-Moving-from-QuickBooks-Online-QBO-to-Mercury-Books

Connecting Your Accounts:
- https://support.mercury.com/hc/en-us/articles/53485259689364-Connecting-accounts-and-integrations
- https://support.mercury.com/hc/en-us/articles/53487024997652-Importing-transactions-with-a-CSV
- https://support.mercury.com/hc/en-us/articles/53485331881364-Integrations-Mercury-Books-supports
- https://support.mercury.com/hc/en-us/articles/53485499772308-Using-Stripe-with-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53569754929556-Using-Gusto-with-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53485559565460-Using-PayPal-with-Mercury-Books

Working With Transactions:
- https://support.mercury.com/hc/en-us/articles/53569779512724-Categorizing-and-splitting-transactions
- https://support.mercury.com/hc/en-us/articles/53569783164948-How-auto-categorization-works-in-Books
- https://support.mercury.com/hc/en-us/articles/54805137387924-Using-Mercury-Books-on-cash-basis
- https://support.mercury.com/hc/en-us/articles/54804887205012-Using-Mercury-Books-on-accrual-basis
- https://support.mercury.com/hc/en-us/articles/53569801101844-Managing-categorization-rules
- https://support.mercury.com/hc/en-us/articles/53485690417556-Tagging-transactions-in-Books
- https://support.mercury.com/hc/en-us/articles/53569831754772-Matching-payments-to-invoices-and-bills
- https://support.mercury.com/hc/en-us/articles/53485764869396-Matching-transfers-between-accounts

Closing the Books:
- https://support.mercury.com/hc/en-us/articles/53569878635156-Reconciling-accounts-in-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53569866839700-Creating-and-managing-journal-entries
- https://support.mercury.com/hc/en-us/articles/53485892882452-Understanding-reports-in-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53485957148692-Understanding-your-Books-home-page

People & Access:
- https://support.mercury.com/hc/en-us/articles/53486084907796-Working-with-a-bookkeeper-in-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53486200402196-Sharing-access-to-your-books
- https://support.mercury.com/hc/en-us/articles/53486302522132-Adding-your-clients-to-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53486358235924-Requesting-a-change-to-your-accounting-basis-or-chart-of-accounts

Support & Resources:
- https://support.mercury.com/hc/en-us/articles/55709370504852-Using-the-Mercury-Books-API-and-MCP
- https://support.mercury.com/hc/en-us/articles/53486433497620-What-Mercury-Books-can-and-can-t-help-with
- https://support.mercury.com/hc/en-us/articles/53486536670484-Getting-help-with-Mercury-Books
- https://support.mercury.com/hc/en-us/articles/53486566643988-Understanding-categories-ledger-accounts-and-ledger-codes-across-Mercury
- https://support.mercury.com/hc/en-us/articles/53486718418452-Using-Mercury-Books-alongside-another-accounting-system
- https://support.mercury.com/hc/en-us/articles/54633912036116-Using-the-Advisor-Portal
- https://support.mercury.com/hc/en-us/articles/54633849619220-Joining-the-Mercury-for-Accountants-partner-program (title only)
- https://support.mercury.com/hc/en-us/articles/54633993722388-Referring-clients-to-Mercury-and-earning-bonuses (title only)

**Help center: related banking and accounting features**
- https://support.mercury.com/hc/en-us/articles/28768456064276-Categorizing-your-transactions-with-GL-codes
- https://support.mercury.com/hc/en-us/articles/43275244012820-Using-classes-departments-and-locations-in-Mercury
- https://support.mercury.com/hc/en-us/articles/28775977522068 (Integrating with QuickBooks Online)
- https://support.mercury.com/hc/en-us/articles/28777055778580-Integrating-with-Xero
- https://support.mercury.com/hc/en-us/articles/28743190951572-Integrating-with-NetSuite
- https://support.mercury.com/hc/en-us/articles/46240197437844-Managing-accounting-integrations (title only)
- https://support.mercury.com/hc/en-us/articles/32686065397012-Automatically-match-receipts-to-transactions
- https://support.mercury.com/hc/en-us/articles/49751631019796-Automatically-match-receipts-with-Gmail (title only)
- https://support.mercury.com/hc/en-us/articles/28768945847316-Bill-Pay-overview
- https://support.mercury.com/hc/en-us/articles/29647747304084-Mercury-invoicing-overview
- https://support.mercury.com/hc/en-us/articles/28768700685844-Bulk-export-statements-receipts-and-CSVs-from-Mercury-Business

**Press and third party**
- https://www.cpapracticeadvisor.com/2026/09/30/mercury-debuts-accounting-software-for-its-digital-banking-platform/190825/
- https://fintech.global/2026/09/17/mercury-turns-banking-data-into-real-time-books/
- https://ffnews.com/news/mercury-launches-intelligent-accounting-with-mercury-books-995d09ef (search snippet only)
- https://www.therundown.ai/tools/mercury-books
- https://www.poofai.com/blog/mercury-books-vs-poof (competitor-authored)
- https://explainx.ai/blog/mercury-ai-books-quickbooks-challenger-2026 (speculative, low reliability)
- https://xero.com/pricing
- https://www.capterra.com/p/186313/Pilot/pricing/
- https://www.g2.com/products/pilot/pricing
- https://digits.com/
- https://www.g2.com/products/digits
- https://accountingtoday.com/news/digits-announces-outcome-based-pricing

**Re-pulling the help center:** use the Zendesk API at `https://support.mercury.com/api/v2/help_center/en-us/articles/<id>.json`, or `.../sections/<id>/articles.json` for a section.
