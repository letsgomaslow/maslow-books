# Maslow Books: feature inventory (parity checklist)

Snapshot of the current web app (branch `feature/plan-3-onboarding-import`, Nov 2026), for a redesigned prototype to reach full parity. Organised by screen. Paths are relative to the repo root; `ui/` = `packages/books-ui/src/`, `core/` = `packages/books-core/src/`, `server/` = `apps/books-local/server/`.

Contents: 0. Cross-cutting behaviour · 1. AppShell · 2. Home · 3. Transactions (+ EntryPanel, SplitEditor, filters, pending edits) · 4. Mercury comparison (+ MakeRuleDialog) · 5. Accounts (+ AccountForm) · 6. Cleanup tasks (+ CorrectionDialog) · 7. Journal entries · 8. Invoices · 9. Chart of accounts (+ LedgerForm, archive) · 10. Reports (BS, P&L, CF, GL, TB, DrillDrawer, CSV) · 11. Settings (business, Mercury, company, month close, tags) · 12. Welcome / Onboarding / 404 placeholders · 13. API endpoints · 14. Data model · 15. Backend-ready, no UI yet · 16. Stubs and placeholders · 17. Critical workflows (acceptance list)

---

## 0. Cross-cutting behaviour

### 0.1 Money, dates, numbers
- All amounts are integer cents as strings (`CentsString`), arithmetic in `BigInt` only (`ui/api/types.ts:7`). Entry lines are **debit-positive**; the sum of an entry's lines must be 0.
- Amount inputs accept dollars with up to 2 decimals (`parseDecimalCents`). Negatives render with a minus sign. Tabular figures use class `mb-num`.
- Dates are `YYYY-MM-DD` and compared as strings. Display formats are `grid` (short) and `long` (e.g. "Jan 5, 2026") (`ui/format/date.ts`).
- Accounting basis is always **Cash**. The fiscal year end is always Dec 31 (both shown as fixed facts in Settings).

### 0.2 Companies: working books, Mercury mirror, demo
- `Company.kind` is `working | mirror`. The **mirror** is a read-only copy of Mercury Books, kept for comparison. Every write control is hidden or disabled when `readOnly` (`ui/api/provider.tsx`: `readOnly = company === null || kind === "mirror"`). The server also refuses writes with `READ_ONLY_COMPANY`.
- A mirror shows the banner "Mercury mirror — read-only copy for comparison" with a lock icon (`ui/components/shell/AppShell.tsx:15,55-60`).
- **Demo** businesses (`isDemo`) are never opened by default. Demo mode is stored per browser. While it is on, only demos are listed, and a banner reads "Demo business — sample data, not real books" with an **Exit demo mode** button (`ui/components/shell/DemoBanner.tsx`).
- The selected company is stored in `localStorage` as `maslow-books.companyId`, and demo mode as `maslow-books.demoMode="on"`. If storage is blocked, the choice lasts for the session only.
- Default company pick (`pickCompany`, `provider.tsx`):
  - In demo mode: the stored demo, else the first demo.
  - Otherwise: the stored non-demo company, else the first non-demo working company, else the first non-demo company, else null.
  - Null redirects to `/welcome`.
- Switching company passes through a **leave guard** (any screen with unsaved edits can block it). The switch then drops company-specific URL params, replacing the history entry: `entry, correct, category, account, ledger, page` (`ui/components/shell/companySwitch.ts:10`). The period, tabs and other filters are kept.

### 0.3 URL state (everything shareable is in the query string)
| Param | Where | Meaning |
|---|---|---|
| `from`, `to` | shell period, all period screens | Selected range; nav links carry them over (`AppShell.tsx:121-131`) |
| `entry` | Transactions, Journal entries | Opens the entry side panel |
| `correct` | Cleanup tasks | Opens the CorrectionDialog for that entry |
| `ledger` | Chart of accounts (`new` or id), General ledger | Opens the ledger panel or filters the GL |
| `page` | General ledger | 1-based page |
| `tab`, `review`, `method`, `account`, `category`, `q`, `min`, `max`, `sort` | Transactions | Filters (§3.2) |
| `status` | Cleanup tasks | `resolved` / `dismissed` tab (open is the default and has no param) |
| `freq` | BS / P&L / CF | `quarterly`, `yearly` or `total` (monthly is the default and has no param) |
| `asOf` | Trial balance | Single date; defaults to today |

- Tabs on Journal entries, Chart of accounts and Invoices are **local state, not in the URL**.
- Mercury comparison's "Show" filter is also local state.

### 0.4 Period defaults per screen (`ui/components/shell/period.ts`)
- Presets: This month, Last month, This year (Jan 1–Dec 31). Custom = From/To date inputs. Clicking a timeline month selects that month.
- If the URL has no valid range, the default is **Last month**.
- Home writes its default (last month) into the URL with `useUrlPeriod("lastMonth")`.
- Transactions reads `usePeriod()` (default last month) but does not write it.
- Journal entries and the reports (BS/P&L/CF/GL) default to **This year** and write it into the URL.
- On BS/P&L/CF/GL, `asOf` = today caps the last column while the range runs past today. The trial balance has its own `asOf` and no period picker.
- The period picker is shown only on nav items flagged `usesPeriod`: Home, Transactions, Journal entries, Balance sheet, P&L, Cash flow, General ledger (`ui/components/shell/nav.ts`).

### 0.5 Closed-period lock (the central business rule)
- `companies.closeDate`: entries dated **on or before** it are immutable. The UI shows `locked: true` rows/entries with a lock icon or the note "This period is closed (books closed through <date>)" (`ui/components/ClosedPeriodNote.tsx`).
- Locked entries cannot be recategorized, split, reviewed or unreviewed, edited or deleted. The only fix is a **correcting entry** dated after the close date (§6.2), which never modifies the original.
- New and edited manual entries must be dated after the close date. Ledgers with closed-period activity have their structure locked (`LEDGER_LOCKED`, §9).
- The server enforces the lock in TypeScript (`CLOSED_PERIOD`), backed by a database-level period lock (a violation from a race is mapped to `CLOSED_PERIOD`, `core/ledger/edit.ts:160`).
- **Taxes filed through** (`taxesFiledThrough`) is a floor under the close date: reopening cannot go before it (`TAXES_FILED`). It can only be set on or before the close date (`TAXES_FILED_AFTER_CLOSE`).
- There is **no periods table**. A "period" is just `closeDate` plus `taxesFiledThrough` on the company.

### 0.6 Leave guards / unsaved changes
- Transactions shows "Discard N unsaved changes?" before:
  - navigating to another screen,
  - switching company,
  - closing the tab (`beforeunload`).
- The split editor shows "Discard unsaved split changes?" before:
  - the panel closes,
  - Prev/Next or j/k,
  - a tab switch,
  - Back/Forward or a URL edit that changes `entry`.
- Both dialogs offer **Cancel** and **Discard changes** (`ui/screens/transactions/usePendingEdits.tsx`, `EntryPanel.tsx:104-138`).
- Create business: while the request is pending, Cancel and Esc do nothing.

### 0.7 Feedback patterns
- **Toasts** (`ui/components/Toast.tsx`) sit in a polite live region. Tones are success, info and error. Errors stay until dismissed; the others auto-close after 5 s. At most 3 show at once.
- **Inline `ErrorAlert`** shows server refusals inside forms and dialogs with the server's message (e.g. a refused close, an archive refusal, TAXES_FILED).
- **Loading** text: "Loading…", "Loading transactions…", "Checking…", "Asking Mercury…", "Pulling…", "Syncing…", "Re-checking…", "Saving…", "Posting…", "Closing…", "Reopening…".
- **EmptyState** component: a title, an optional description and an optional action.
- **Document title**: `<Screen> · <Business> · Maslow Books` (`ui/components/shell/PageHeader.tsx:22`). The page `h1` is portalled into the shell header with optional `meta` text and actions (at most one primary).

### 0.8 Keyboard and focus (consolidated)
| Where | Keys |
|---|---|
| Global | "Skip to content" link → `#main` |
| DataGrid (`ui/components/DataGrid.tsx`) | ↑ ↓ Home End PageUp PageDown move focus by row · Enter activates (opens) · Space selects (when selectable) · header click sorts · select-all checkbox (indeterminate state) |
| Transactions rows | `r` toggles reviewed / to review · `c` opens the category picker · `x` or Space selects · `?` shows the shortcuts dialog · ignored with Cmd/Ctrl/Alt (`TransactionsScreen.tsx:355-382`) |
| Entry side panel | `j` next, `k` previous (ignored in text fields) · Esc closes · on close, focus returns to the grid row last shown |
| LedgerPicker combobox | Type to filter · ↑/↓ moves (opens if closed) · Enter chooses · Esc closes (without closing the parent dialog) |
| Category popover | Esc closes and refocuses the row; focus leaving the popover closes it |
| Period picker | Shift+click a month extends the range to include it · Esc cancels the custom-range popover |
| Businesses menu | ↑/↓ cycle items · Esc closes and refocuses the button · Tab closes |
| Dialog / SidePanel | Focus trapped · Esc or scrim click closes · focus returns to the trigger (or to the page `h1` if the trigger is gone) |
| Report table | Parent rows have an expand/collapse button with `aria-expanded` · ledger cells are buttons that drill · scroll regions are focusable |
| Profile form states | One native checkbox per state (Tab / Space) |

---

## 1. AppShell (`ui/components/shell/*`)

### 1.1 Layout
- **Left sidebar**:
  - Brand mark "Maslow Books".
  - Nav `aria-label="Books"`, in Mercury's order (`nav.ts:18-46`): Home · Transactions · Mercury comparison (conditional) · Accounts · Cleanup tasks (badge) · Journal entries · Invoices · Reports group (Balance sheet, Profit & loss, Cash flow, General ledger, Trial balance) · Chart of accounts · Settings.
  - "Mercury comparison" shows only for a working, non-demo company that is connected to Mercury or already has a comparison (`AppShell.tsx:84-90`).
  - The Cleanup tasks badge reads "N open" and is hidden at 0 (`AppShell.tsx:147-152`).
  - The active item is the most specific path match (`activeNavItem`). `/reports` redirects to `/reports/balance-sheet`. The Reports group label is not a link.
- **Banners** (above the header): the mirror banner or the demo banner.
- **Header**: page title slot (h1 + meta + actions) · SyncIndicator · CompanySwitcher.
- **Period bar** under the header, on `usesPeriod` screens only.
- If the company list has loaded and is empty, the shell redirects to `/welcome` (except `/welcome` and `/onboarding/*`).

### 1.2 CompanySwitcher (`CompanySwitcher.tsx`), which is also the "mirror vs working books" picker
- A `<select>` when there is more than one option, otherwise plain text with the name.
- Labels: "`<name>` (Mercury mirror, read-only)", "`<name>` (Demo)", or just the name.
- Order: real businesses A→Z, then the mirror, then demos. In demo mode only demos are listed.
- Meta text: "Closed through <long date>" or "No closed periods".
- **Businesses** menu button (`aria-haspopup=menu`):
  - Normal mode: "Create a business…", plus "Open the demo business" only if a demo already exists.
  - Demo mode: "Exit demo mode" only.
  - Exiting goes to the first real working business, else any real one, else `/welcome`.
- **CreateBusinessDialog** (`CreateBusinessDialog.tsx`):
  - Description: "It starts with a standard chart of accounts; you can change it later."
  - Fields: Business name (trimmed 1–120 chars; errors "Enter a business name" / "Use at most 120 characters"; input maxLength 200; autofocus) and Books start date (default Jan 1 of the current year; error "Choose the date your books start").
  - Validation shows after the first submit attempt. Enter submits.
  - On success: switch to the new company, then navigate to `/onboarding/details` (a placeholder). Server: `POST /companies` with the 61-ledger starter chart.
  - Pending state: the buttons read "Creating…", and the dialog cannot be closed.

### 1.3 SyncIndicator (`SyncIndicator.tsx`, text from `screens/settings/mercury/syncText.ts`)
- Shown only for a connected, working, non-demo business. It is a link to `/settings`.
- Text, in priority order:
  1. "Sync paused — see Settings"
  2. "Sync needs review — see Settings" (an account awaiting a statement check)
  3. "Sync stopped — see Settings" (the last run failed)
  4. "Synced <just now | N min ago | N h ago | N d ago>"
  5. "Not synced yet"

### 1.4 PeriodPicker (`PeriodPicker.tsx`)
- Preset chips (`aria-pressed`): This month / Last month / This year / Custom.
- Custom opens a popover with From and To date inputs plus Cancel / Apply. Apply is disabled unless both dates are valid and From ≤ To.
- A horizontally scrolling **month timeline** runs from the books start month to the current month, with a year label at January and at the first month.
  - Click selects that whole month. Shift+click extends the range.
  - Months in range are highlighted. A month is `aria-pressed` when it exactly equals the range.
  - The view auto-scrolls to the end of the range.
- A live text line shows "<from long> – <to long>".

### 1.5 LedgerPicker (`ui/components/LedgerPicker.tsx`), the chart-of-accounts combobox used everywhere
- ARIA combobox. Typeahead matches a **code prefix** or a **name substring**, case-insensitive.
- Options are grouped Asset → Liability → Equity → Revenue → Expense, indented by depth, and show the code and the name.
- **Archived ledgers are never offered** (their active children move up a level). `selectedLabel` keeps an archived current value visible as text.
- Empty result: "No matching ledger accounts". Default placeholder: "Search code or name".
- Used in: the grid category popover, bulk Set category, the Category filter, SplitEditor lines, CorrectionDialog lines, JournalEntryForm lines, LedgerForm parent, and the GL ledger filter.

---

## 2. Home (`/`, `ui/screens/home/HomeScreen.tsx`)

- **Purpose**: what needs attention, then cash, expenses and revenue for the period, compared with the equal-length prior period.
- **Header meta**: "<from> – <to>, compared with <prior from> – <prior to>".
- **States**: "Loading…"; an error alert "Could not load the dashboard: …"; no explicit empty state (cards render zeros).
- **Needs attention** card (wide). Each row is a link with a value:
  - "Transactions to review" → `/transactions?review=unreviewed&from&to`.
  - "Open cleanup tasks" → `/cleanup-tasks` with the period.
  - "Uncategorized balance" (money) → `/transactions?method=uncategorized`, with **from = books start** to the period end (it is a balance to date).
  - For a connected Mercury business, "Mercury sync" with its status text → `/settings`. Text: "Paused: N accounts" / "Waiting for a statement check: N accounts" / "Stopped" / "Synced …" / "Not synced yet".
  - "Mercury batches to review: N" → `/settings`, shown only when N > 0.
- **Cash** card:
  - Headline "Net cash flow" (always signed) with its change against the prior period.
  - Facts: Money in, Money out, Cash coverage ("N months" or "Not burning"), Monthly build (signed).
  - "Weekly net cash flow" line chart.
  - "Cash by account" list plus "Total cash".
- **Expenses** card:
  - Headline "Total expenses" with its change.
  - Facts: Net margin, Expense ratio (each a % or "No revenue").
  - Top categories: the top 5 of up to 15, each with amount, share % and a bar. Each links to `/reports/general-ledger?ledger=<id>` for the period. Empty: "No expenses in this period".
- **Revenue** card:
  - Headline "Total revenue" with its change.
  - "Weekly revenue" line chart.
  - Top categories, same as Expenses. Empty: "No revenue in this period".
- **Change text**: "+12% vs prior" (always a sign plus a word, never colour alone), or "No prior-period activity to compare" when there is nothing to compare.
- **LineChart** (`charts.tsx`):
  - An SVG polyline with a baseline at zero (or at the bottom edge) and the latest point marked.
  - Caption: "Week of <first>" … "Week of <last>".
  - Accessible summary: "<title>, N weeks, from X to Y; latest Z". With no data, the text "<title>: no data".
- **Metric rules** (`core/dashboard/metrics.ts`):
  - Weeks are ISO weeks (Monday start) clipped to the period.
  - Weekly in/out are netted per counter-ledger per week, so only the weekly **net** reconciles to the period net.
  - Monthly build = net ÷ months spanned, where months = max(1, round(days/30.4375)).
  - Coverage = ending cash ÷ |monthly build|, only when net < 0.
  - Net margin = (rev − exp)/rev. Expense ratio = exp/rev.
  - Top ledgers rank by their own (leaf) activity.
  - "Unreviewed" counts unreviewed bank-feed entries in the period. "Open tasks" counts all open tasks. "Uncategorized" is the |balance| of the uncategorized ledgers at the period end.

---

## 3. Transactions (`/transactions`, `ui/screens/transactions/*`)

- **Purpose**: the bank and card feed (Mercury §2). Inline staged categorization, bulk review and categorization, keyboard-first, entry side panel at `?entry=`.
- **Header**: title, meta "N transactions", and a ghost **Keyboard shortcuts** button (`aria-keyshortcuts="?"`).

### 3.1 Grid (`TransactionsScreen.tsx`)
- Virtualized DataGrid with infinite paging, **200 rows per page** (`ui/api/hooks.ts:75`), loaded at the end of the list.
  - A failed page shows "Could not load more transactions: … [Retry]". It does not retry automatically on scroll.
- **Columns**:
  - **Date** (sortable).
  - **Account**: the source account name.
  - **Category**: see the next sub-list.
  - **Description**: the main text, plus the counterparty as secondary text when it differs.
  - **Amount**: end-aligned, sortable; the bank line is debit-positive, so money in is positive.
- **Category cell** contents:
  - The ledger name, "Split (N)", or "Uncategorized".
  - A method badge: Auto/Rule (info), Manual (neutral), Matched (positive), Uncategorized (warning). Staged rows show "Pending" (warning), or "Not saved" (negative) with the error as a tooltip.
  - A review marker: "To review" or "Reviewed".
  - A lock icon on closed-period rows.
  - It is a button (picker) only when editable: not read-only, not locked, and at most 1 category.
- **Sort**: date desc (the default, no param), date asc, amount desc, amount asc. A header click cycles the direction.
- **Selection**: checkboxes plus select-all. Selection resets when the filters or the company change. Selection and Prev/Next span all loaded pages.
- **States**: "Loading transactions…" / "Could not load transactions: …" / "No transactions match these filters".
- **Rule**: splits and closed-period rows are never edited inline (panel or correction only).

### 3.2 Filters (`TransactionsFilters.tsx`). All live in the URL (replace, not push) and are combined with the shell period.
- **Tabs**: All / Bank / Credit card (`tab`).
- **Search** "Search description or counterparty" (`q`). Commits 250 ms after typing stops, or immediately on Enter.
- **Review** select: All / To review / Reviewed (`review`).
- **Categorization method** toggle chips: Auto, Rule, Manual, Matched, Uncategorized (`method`, comma-separated, stable order).
- **Account** select: "All accounts" plus the source accounts *seen in loaded rows* (there is no list call here).
- **Category** LedgerPicker "Any category" with a clear (×) button (`category`). An archived ledger keeps its label taken from the rows.
- **Amount** Min / Max. Dollars, compared against the **absolute** amount, validated as decimals (`aria-invalid`), debounced.
- **Clear filters** appears when any filter is active (the period and sort are not cleared).

### 3.3 Inline categorization and pending edits (`usePendingEdits.tsx`)
- Click the category cell, or press `c`, to open the **CategoryPopover** (a LedgerPicker positioned at the cell, kept on screen).
  - Choosing a ledger **stages** one split for the full amount, opposite the bank line.
  - Choosing the current ledger unstages it.
- **Bulk "Set category…"** dialog:
  - It stages for the eligible rows only (not split, not locked, not read-only). The description reads "Stages a category for E of N selected. Save from the footer."
  - Skipped rows are toasted: "K split or closed-period rows skipped".
- **Action bar** (bottom):
  - Selection group: "N selected" · **Mark reviewed** · **Mark to review** · **Set category…** · **Clear selection**.
  - Pending group: "N pending · **Save** · **Discard**".
- **Save**:
  - Sends one `PUT /entries/:id/categorization` per staged entry, in parallel, then refreshes once.
  - Failures stay staged, marked "Not saved" with the error. Successes clear.
  - Toast: "N categories saved", or "F not saved (marked in the grid); S saved".
- **Bulk review**:
  - Locked rows are left out and counted, because review is all-or-nothing on the server.
  - Toast: "N marked reviewed; K in a closed period skipped". If every row is locked: "Entries in a closed period can't be changed."
- `r` on a locked row toasts "This entry is in a closed period and can't be changed."
- Pending edits are cleared on a company switch. A save in the panel unstages that entry's grid edit.

### 3.4 Shortcuts dialog
- ↑↓ move · Enter open · r review toggle · c category · x/Space select · j k next/previous in the panel · Esc close the picker or panel · ? show the shortcuts.

### 3.5 EntryPanel (`EntryPanel.tsx`, SidePanel 520px, `?entry=`)
- **Title**: the description, or "Loading entry" / "Entry not found".
- **Subtitle**: "<long date> · <account>".
- **Toolbar**: Prev (k) / Next (j) chevrons, disabled at either end. The order is grid order over the unique entries loaded.
- **Tabs**: Transaction / Journal entry / Why. Switching tab goes through the split guard.
- **Transaction tab**:
  - The absolute amount, with a "Money in" or "Money out" badge.
  - If locked: ClosedPeriodNote and a primary **Post correcting entry** button (not on the mirror). It navigates to `/cleanup-tasks?correct=<id>`.
  - Facts (only those present): Account, Date, Description, Counterparty, Type (humanized method kind), Card "••1234", Team member, Mercury category, Note.
  - The editable **SplitEditor** when unlocked, writable and bank-linked. Otherwise a read-only "Line items" table (Ledger account / Amount / Memo).
  - A **Reviewed** switch (`role=switch`) when unlocked and writable.
- **Journal entry tab**: a Ledger account / Debit / Credit / Memo table with Total debits and credits (shared `JournalTab`).
- **Why tab**:
  - Categorization source: "Categorized by you" / "Not categorized yet" / "<Source> · <method> · NN%" / "No categorization record", plus "Suggested: <ledger>".
  - **History** list of audit events: Category changed / Review status changed / Entry posted / Entry edited / Entry deleted, each with "<date> HH:MM UTC · <actor|system>". Empty: "No changes since import."

### 3.6 SplitEditor (`SplitEditor.tsx`)
- **Rows**: LedgerPicker ("Choose ledger account"), an amount (shown positive in the transaction's own direction), a memo, and a remove (×) button (hidden when only one row is left).
- **Footer**:
  - **Add split** prefills the remaining amount when it is > 0.
  - A live "Remaining <amount>" readout, styled when it is 0.
  - **Discard** (only when dirty).
  - **Save splits**.
- **Rule: split must balance.** Save is enabled only when the editor is dirty, every row has a ledger and a valid amount, the remainder is **exactly 0** (computed in bigint), and no request is pending.
  - On save, the amounts get the stored sign so that Σ splits = −Σ bank lines. The server enforces the same rule (`SPLITS_DO_NOT_BALANCE`).
- New server lines replace the rows only while there are no unsaved edits. Toasts: "Categories saved" / "Could not save: …".

---

## 4. Mercury comparison (`/transactions/mercury-comparison`, `MercuryComparisonScreen.tsx`)

- **Purpose**: a shadow comparison of our categorization against Mercury Books' for synced transactions.
- **Visibility**: the nav item shows only for a working, non-demo company that is connected or already has a comparison.
- **Headline**: "We agree with Mercury Books on NN% of N transactions", or "Nothing to compare yet".
  - When frozen: "Mercury Books ended on <date>; this comparison is final."
  - Otherwise any paused message.
- **Pull again** button (writable only, and only when paused or frozen). Results:
  - "Pulled N categorizations from Mercury Books."
  - "Mercury Books has ended; …" / "…didn't answer (404)…" / "…refused access (403)…".
- **Agreement by method** table: Mercury's method / Ours (Rule, You, Transfer, Uncategorized, AI suggestion) / Transactions / Agree.
- **Show** select (local state): All / Disagreements / Agreements / Only in Mercury Books.
- **Rows table** columns: Date, Description, Amount, Ours, Mercury's, Agree.
  - Ours = "<ledgers> (Rule: name | You | …)". Mercury's = "<ledgers> (<method>, NN%)".
  - Agree reads "Agrees" or "Disagrees", plus " · Used Mercury's" or " · Kept ours" once decided.
- **Row actions** (not on the mirror; only for rows with an `entryId`):
  - Unlocked rows: **Use Mercury's**. Locked rows: a **Post correcting entry** link (→ `/cleanup-tasks?correct=`).
  - **Keep ours**.
  - **Make a rule**.
  - Toasts: "Used Mercury's: …" / "Kept ours: …".
- **MakeRuleDialog** (`MakeRuleDialog.tsx`):
  - Fields: Rule name and Description contains, both prefilled from `GET /entries/:id/rule-suggestion`.
  - "Categorize as" radios: Mercury's ledger (only if it exists in our chart) or Ours (only if categorized).
  - **Save rule** → `POST /rules` with a single `descriptionContains` term. Toast: "Rule saved: <name>".
  - Rule creation rules (server): at least one non-empty term (`RULE_EMPTY`); the ledger must exist; a new rule's priority is max + 10; staged statements are re-categorized.

---

## 5. Accounts (`/accounts`, `ui/screens/accounts/*`)

- **Purpose**: the source accounts the books are kept for (bank, card, loan). Each has its own ledger.
- **Header action**: **Add account** (primary; not on the mirror).
- **Table** columns:
  - Name (with "(archived)" when archived).
  - Type: the user's kind, else the class Bank account / Credit card / Loan.
  - Institution or "—".
  - Account "••1234" or "—".
  - Balance, in statement terms (a bank balance, or the amount owed on a card or loan).
  - Last import date, or "No imports yet".
  - An **Import history** button per row.
- **States**: "Loading accounts…" / an error alert / the empty state "No accounts yet — Add the bank accounts, cards and loans you keep books for." with an Add account action.
- **Import history** panel: **stub**. It always shows "No imports yet — Statements you import into this account will be listed here."
- **AccountForm** (side panel "Add account", `AccountForm.tsx`):
  - Account type radios: Checking / Savings / Credit card / Loan / Cash / Other.
  - Account name: required, max 120.
  - Institution (hint "The bank or card issuer, e.g. Chase").
  - Last 4 digits: optional, exactly 4 digits (hint "never the full number").
  - Opening balance: optional. The hint switches to "the amount owed on that date" for card and loan.
  - Opening balance date: required if an amount is given, and vice versa.
  - Buttons: Cancel / **Save account**. Toast: "Added <name>".
- **Server rules**: the kind is not editable after creation; last 4 is exactly 4 digits; the name is 1–120 characters.

---

## 6. Cleanup tasks (`/cleanup-tasks`, `ui/screens/tasks/*`)

- **Purpose**: the detectors' findings, by status, grouped by kind, each with a plain-language explanation.
- **Header action**: **Re-check now** (not on the mirror) → `POST /tasks/refresh`. Toast: "Re-checked: N new, N auto-resolved, N reopened".
- **Tabs** (`?status=`): Open / Resolved / Dismissed, each with a count. Empty: "No open tasks" (etc.).
- **Groups**: one per kind present, known kinds first in a fixed order. Each has a heading and an explanation (`taskCopy.ts`):

| Kind | Heading | Meaning |
|---|---|---|
| `cardPaymentToCardPayable` | Card payments posted to the card liability | A bank payment was booked straight to the card liability instead of as a transfer |
| `clearingBalanceNonZero` | Clearing balances not zero | Transfers should net to zero; the clearing account has an unmatched balance (ledger task) |
| `uncategorizedBalance` | Uncategorized transactions | The transaction has no category yet |
| `debtWithoutOrigination` | Debt with no recorded borrowing | Loan repayments recorded but the borrowing never was (ledger task) |
| `automatedEquityCategorization` | Equity categorized automatically | Automation categorized it as owner equity; this needs a human decision |
| `mercuryChangedAfterPost` | Mercury changed a transaction after it was booked | A different amount, date or status in Mercury; apply the change, or correct it if the period is closed |
| `mercuryStatementMismatch` | Mercury statement doesn't match the books | The ledger balance at a closed statement's end differs from the statement (ledger task) |

  - An unknown kind still renders, using its id as the heading.
- **Row columns**:
  - Date (the task's period date).
  - Description: the entry description, else the ledger name, else the title.
  - Amount (from `detail.amountCents`).
  - Period: a "Prior period" warning badge when `priorPeriod` (judged live by the server against the current close date).
  - Actions.
- **Actions** (`taskActions`, `TasksScreen.tsx:184-195`):
  - **Open**: for ledger tasks, locked tasks, inactive tasks, or the mirror.
    - An entry opens via `useOpenEntry` (to Transactions or Journal entries).
    - A ledger opens the **General ledger** filtered to that ledger, from books start to the task date.
  - **Apply Mercury's change**: open period, an entry, and `detail.mercuryId` present → `POST /mercury/changes/:id/apply`.
  - **Fix**: open-period entry; opens its panel.
  - **Post correcting entry**: prior-period entry; sets `?correct=`.
  - **Dismiss** / **Mark resolved**: open tasks → PATCH the status.
  - **Reopen**: resolved or dismissed tasks.
  - Toasts: "Dismissed: …" / "Resolved: …" / "Reopened: …".
- **Lifecycle rules** (`core/cleanup/*`):
  - Detection upserts the tasks. Tasks that no longer apply **auto-resolve**; auto-resolved tasks **reopen** if they apply again.
  - The user's status always wins: user-resolved or dismissed tasks are never reopened, and a user-reopened task is never auto-resolved (`detail.userSet`).
  - Entries with a posted correction are not detected again.
  - Detection (`server/redetect.ts`) re-runs only after these writes: categorization, review, manual entry post/edit/delete, correction, close and reopen. It also runs on **Re-check now** and inside the close checklist and close. It does **not** run after ledger, rule, source-account, profile, taxes-filed, company, task-status or Mercury writes, so the task badge does not update after those (for example, archiving a ledger).

### 6.1 Mirror
- The mirror lists tasks with **Open** only. It has no writes and no correction dialog.

### 6.2 CorrectionDialog (`CorrectionDialog.tsx`, opened by `?correct=<entryId>`, size lg)
- **Title**: "Post correcting entry".
- **Description**: "Your <year> books stay unchanged; this entry is dated <date> and flagged for your accountant."
- **Shows**: "Corrects "<desc>", dated <date>."
- **Correction date**: defaults to the first open day (close date + 1). Its min is the same. It must be **after the close date**; otherwise "Choose a date after <close>, the close date."
- **Prefilled lines**: each non-bank line of the original becomes two lines:
  - a **reversal** on its own ledger, shown as fixed text on the opposite side;
  - the same amount on a **correct ledger** still to be chosen (LedgerPicker "Choose the correct ledger").
  - The bank side is untouched.
  - Amounts are editable positive decimals in Debit or Credit columns.
- **Balance line**: "Debits X · Credits Y", plus a live status: "Balanced", "Out of balance by Z", or "Enter a positive amount on every line".
- **Note**: textarea, **required**.
- **Hints**: "Choose the correct ledger and add a note to post." / "Choose the correct ledger to post." / "Add a note to post."
- **Post** is enabled only when every amount is > 0, debits = credits, every ledger is chosen, the note is present and the date is valid.
- **On post**:
  - Toast "Correcting entry posted".
  - Then the tasks are re-checked (a failed re-check only toasts).
  - The dialog closes, and focus goes to the page heading.
- **Non-correctable states**: "Loading entry…", a load error, "This entry is in an open period: edit it directly instead of posting a correction.", "This entry has no category lines to correct."
- **Server**:
  - `creationSource: "correction"`, `priorPeriodCorrection: true`, `correctsEntryId`.
  - Description: `Correction of <date> "<desc>": <note>`.
  - The original's open tasks become resolved (user-set) in the same transaction.
  - `NO_CLOSED_PERIOD` if the original is not in a closed period.

---

## 7. Journal entries (`/journal-entries`, `ui/screens/journal/*`)

- **Purpose**: manual entries and prior-period corrections (`creationSources=manual,correction`) for the period. Imported and bank entries live on Transactions. `?entry=<id>` opens **any** entry's panel; reports and tasks link here.
- **Header**: meta "N entries". Action **New journal entry** (primary; not on the mirror).
- **Tabs** (local): All / Assets / Liabilities / Equity / Revenue / Expenses. These filter by `ledgerType` of any line.
- **Table** columns:
  - Date.
  - Description: a button that opens the panel. "(no description)" fallback. A "Correction" warning badge when it is a correction.
  - Debit accounts, Credit accounts (name lists).
  - Amount (Σ debits).
- **Limit**: 500. Note: "Showing the newest N of M entries; narrow the period to see the rest."
- **States**: loading / error / "No journal entries in this period".

### 7.1 EntryDetailPanel (`EntryDetailPanel.tsx`; 560px, 820px while editing)
- **Facts**: Date, Description, and Source. Source labels: Manual entry, Prior-period correction, Bank transaction, Accrual, Scheduled accrual, Invoice payment, Imported, Legacy entry.
- **Correction**: a "Correction" badge and a **View corrected entry** link (opens the original).
- **Locked**: ClosedPeriodNote. The only action is **Post correcting entry** (→ `/cleanup-tasks?correct=`).
- **Unlocked manual entry**:
  - **Edit** switches the panel to the form; focus moves to the first control.
  - **Delete** opens the confirmation "Delete this journal entry?" — "It is removed from the books and every report. This cannot be undone." with Cancel / **Delete entry**. Esc closes only the confirmation. Toast: "Journal entry deleted".
- Any other source is read-only. The mirror is read-only everywhere.
- **Lines**: the debit/credit table (JournalTab).

### 7.2 JournalEntryForm (`JournalEntryForm.tsx`, `entryDraft.ts`)
- **Fields**:
  - Date: default today for a new entry.
  - Description.
  - A lines table with Ledger account (LedgerPicker) / Debit / Credit / Memo / **Remove**. Typing on one side clears the other.
  - **Add line**. A new entry starts with 2 blank lines.
- **Totals**: "Debits X · Credits Y" and "Difference Z".
- **Save blockers**, shown as a hint in this order:
  1. "Enter the entry's date."
  2. "Books are closed through <date>: pick a later date."
  3. "Add at least two lines."
  4. "Choose a ledger account on every line."
  5. "Enter a positive debit or credit on every line."
  6. "Debits and credits must be equal."
- Save sends debit-positive cent strings with the memo only when given.
- Toasts: "Journal entry posted" / "Journal entry saved".
- **Server**: `TOO_FEW_LINES`, `ZERO_LINE`, `UNBALANCED`, `CLOSED_PERIOD`, `UNKNOWN_LEDGER`, `UNKNOWN_TAG`. Edit and delete are allowed only on `manual` entries (`NOT_MANUAL`). Edits keep line tags by ledger.

---

## 8. Invoices (`/invoices`, `ui/screens/invoices/*`)

- **Purpose**: invoices imported from Mercury, **read-only**. Header meta: "Read-only: imported from Mercury".
- **Tabs** (local), with counts:
  - All.
  - Open (includes overdue).
  - Paid.
  - Overdue.
  - Draft, cancelled and void invoices appear under All only.
- **Table** columns: Number, Customer, Issue date, Due date, Amount (gross), Paid, Balance (remaining), Status badge (text plus tone).
- **Status rule** (`invoiceStatus.ts`):
  - A stored draft, cancelled or void invoice is inactive and keeps its own label.
  - Otherwise: balance 0 means Paid; due date before today means Overdue; else Open.
  - A non-plain stored status (e.g. `processing`) keeps its tab but shows its own label.
- **Customers** summary: Customer / Invoices count / Open balance (only live invoices), sorted by most owed.
- **Empty states**: "No invoices — Invoices imported from Mercury Books appear here."; per tab "No invoices here".
- There are no actions: no create, edit, record payment or filters beyond the tabs. The API supports `status` and `customerId` query params, which the UI does not use.

---

## 9. Chart of accounts (`/chart-of-accounts`, `ui/screens/chart/*`)

- **Purpose**: the ledger tree, by type, with today's balances. Add and edit ledgers in a side panel at `?ledger=new|<id>`.
- **Header action**: **Add account** (primary; not on the mirror). The new ledger's type defaults to the active tab, or Asset.
- **Tabs** (local): All / Assets / Liabilities / Equity / Revenue / Expenses. The tree is pruned to the type at every level.
- **Table** columns:
  - Code.
  - Name: a button, indented by depth, with an "Archived" badge when archived.
  - Type, Subtype (humanized), Normal side.
  - Balance: today's balance on the normal side, so a credit-normal ledger with credits reads positive.
  - Clicking anywhere on the row opens it.
  - Sort: by type in report order, then by code.
- **States**: "Loading accounts…" / an error / "No accounts of this type". Panel: "Loading account…" / "This account was not found."
- **LedgerForm** (`LedgerForm.tsx`, panel 480px; title "Add account" or "<code> <name>"):
  - **Fields**:
    - **Code**: required on add, fixed once created.
    - **Name**.
    - **Type**: Asset / Liability / Equity / Revenue / Expense. Changing it resets the subtype, the normal side and the parent.
    - **Subtype**, by type (`ledgerOptions.ts:15-21`):
      - asset: currentAssets, nonCurrentAssets, transfersBetweenAccounts, uncategorizedAssets
      - liability: currentLiabilities, nonCurrentLiabilities
      - equity: equity, retainedEarnings
      - revenue: operatingRevenues, otherIncome
      - expense: operatingExpenses, costOfGoodsSold, otherExpenses
      - An imported subtype outside this map stays selectable.
    - **Normal side**: Debit / Credit. The default is debit for asset and expense, credit otherwise.
    - **Parent account**: a LedgerPicker over the same type only, excluding the ledger itself and its subtree. On add, **Clear parent** is available. A stored parent can be changed but **never cleared**. The parent is sent by its code (`parentKey`).
  - **Facts** (when editing): Balance today; Opening balance (if non-zero, read-only); Status Archived.
  - **Rules**:
    - Save requires a name, a subtype, and a code on add.
    - A type change is blocked when the ledger has active sub-accounts ("…keeps its type: move or archive them first"), or when it is nested and no new-type parent was chosen ("…a parent can be changed but not removed").
    - **LEDGER_LOCKED** (closed-period activity): the Type, Subtype, Normal side and Parent fields revert and disable, with the note "Locked: this account has activity in a closed period". Name edits are still allowed.
    - `LEDGER_EXISTS` when the code is taken.
    - Opening balance and `financialAccountType` are settable at creation via the API only (not in this form) and are never editable.
  - **Archive** (`ArchiveLedgerButton.tsx`):
    - Offered only on non-required, non-archived ledgers.
    - Confirmation "Archive <code name>?" — "It leaves the pickers; reports keep its history. Only accounts with a zero balance and no active sub-accounts can be archived."
    - Server refusals show inline: `LEDGER_REQUIRED`, `LEDGER_HAS_CHILDREN`, `LEDGER_HAS_BALANCE`.
    - A zero-balance ledger with closed-period lines *can* be archived.
    - There is **no unarchive** in the UI or the API.
  - Buttons: [Archive] Cancel **Save**. On the mirror only **Close** is shown, and the fields are disabled.
  - Toasts: "Account added" / "Account saved" / "Archived <label>".

---

## 10. Reports (`/reports/*`, `ui/screens/reports/*`)

### 10.1 Balance sheet / Profit & loss / Cash flow (`ReportScreen.tsx`, keyed by kind)
- **Range**: the shared period, defaulting to **This year** and written to the URL. When the range includes today, `asOf` = today caps the last column (a partial column gets a sublabel such as "Nov 1 – Nov 22").
- **Header**: meta "<from> – <asOf|to>" and an **Export CSV** button (disabled with no columns).
- **Controls**:
  - Frequency chips: Monthly (default) / Quarterly / Annual / Total (`?freq=`).
  - **Expand all** / **Collapse all**.
- **Table** (`ReportTable.tsx`):
  - A sticky name column. Parent rows have an expand/collapse toggle.
  - One end-aligned column per period. Labels: "Jan 2026", "Q1 2026", "2026", "Total".
  - Summary and computed rows are bold. Zero cells show a dash.
  - Ledger cells are drill buttons.
- **States**: "Loading report…"; error "Could not load the <report>: …"; "No periods in this range — Choose a period that has started."
- **Balance sheet**:
  - Sections Assets → Liabilities → Equity; each row shows its rolled-up total.
  - The **Retained earnings** (80200) and **Current year earnings** (80300) lines are *computed* net income. They are not drillable and carry the notes "Computed: net income before this year" / "Computed: net income from Jan 1 to the column end".
  - A footer check row "Check: Assets − (Liabilities + Equity)" should read 0.00.
  - There is no Total column. Drill mode: `balanceEnd`.
- **Profit & loss**:
  - Mercury's section order. Adds a summed **Total** column unless the frequency is Total.
  - Drill mode: `activity`.
- **Cash flow**:
  - **Starting balance** (per cash ledger) → **Movement** (inflow-positive, by counter-ledger) → **Ending balance**.
  - In the Total column, a balance takes the first column's start or the last column's end; movement is summed.
  - Drill modes: `balanceStart` / `cash` / `balanceEnd`. Cash drills list only cash-moving lines (`cashMovement=true`).
- **CSV export** (`csv.ts`):
  - Header row: `Account` plus the column labels. Rows depth-first, indented 2 spaces per level. Plain decimals with no thousands separators (e.g. `-1234.50`). RFC 4180 quoting, CRLF line ends.
  - The BS check footer is included.
  - File name: `<kind>_<from>_<to>.csv`.
  - Generated client-side via a Blob; nothing leaves the machine.

### 10.2 DrillDrawer (`DrillDrawer.tsx`, SidePanel 900px)
- **Opened by** clicking a ledger cell. Focus returns to the cell on close.
- **Header**: the title is the row name; the subtitle is "<column> · <from> – <to>".
- **Summary**: Report amount, plus the Opening balance (balance modes, non-zero only).
- **Range** (`model.ts:247-255`):
  - Balance modes run from **books start** to the column end (or the day before the column for a starting balance).
  - Activity and cash modes use the column's own dates.
  - The ledger and its sub-ledgers are included (`includeDescendants`).
- **Grid**: Date · Description · Contra accounts · Debit · Credit · **Running balance** (computed so that the last line equals the cell).
  - Enter or click on a line **opens its entry**: bank-linked entries on Transactions, others on Journal entries (`useOpenEntry.ts`).
- **Limit**: 500. Past that it requests the latest page and notes "Showing the latest N of M lines. **Open in General ledger**".
- **Integrity note**: "The lines end at X, not Y." This is shown, never hidden, if the running balance doesn't match the cell.
- **States**: "Loading lines…" / "Could not load lines: …" / "No lines in this period".

### 10.3 General ledger (`/reports/general-ledger`, `GeneralLedgerScreen.tsx`)
- **Range**: the shared period (default This year).
- **Header**: meta with the range. There is **no CSV export**.
- **Ledger filter**:
  - LedgerPicker "All accounts" (`?ledger=`, sub-ledgers included).
  - **Show all accounts** clears it.
  - When a ledger is chosen, its Opening balance is shown.
- **Columns**: Date · Ledger account (code name) · Description (or memo) · Contra accounts · Debit · Credit, plus **Balance** (running) only when a ledger is chosen.
- **Paging**: 100 per page. Pager "a–b of N" with Previous / Next (`?page=`).
- A row opens its entry (useOpenEntry).
- **Linked from**: Home top categories, Cleanup ledger tasks and DrillDrawer overflow.

### 10.4 Trial balance (`/reports/trial-balance`, `TrialBalanceScreen.tsx`)
- **As of**: a single date (`?asOf=`, default today). There is **no period picker**.
- **Note**: "P&L accounts show activity since books start (not closed into retained earnings)."
- **Columns**: Code · Account · Debit · Credit. The footer shows the Total debits and credits.
- An alert "Out of balance by X" appears if the totals differ.
- **Export CSV** → `trial-balance_<asOf>.csv` (Code, Account, Debit, Credit, Total).
- There is no drill-down.

---

## 11. Settings (`/settings`, `ui/screens/settings/*`)

- **Section order**:
  1. Business details.
  2. Mercury connection (working, non-demo, writable only).
  3. Company.
  4. Month close.
  5. Tags.
- On the mirror every section is view-only. The Month close section then offers only **View close checklist**.

### 11.1 Business details (`BusinessSection.tsx`)
- **Facts** (each "Not set" when empty):
  - Legal business name.
  - Trade name (DBA).
  - Legal structure: Sole proprietorship / LLC (one owner) / LLC (multiple owners) / Corporation / Partnership / Other.
  - Tax classification: Schedule C / Form 1065 / Form 1120-S / Form 1120 / Not sure. While it is unset or Not sure, the nudge "Set this to get tax-ready reports." shows.
  - **EIN**, masked as "••-•••1234" with a **Show / Hide** toggle (the full number is not in the DOM while hidden).
  - State of formation, Date formed.
  - Registered to do business in (a list of states).
  - Business activity code (NAICS).
  - Business address (street, city, state, ZIP).
  - Fiscal year end: fixed "Dec 31 (calendar year)".
- **Actions** (writable): **Edit details**, **Rename business**, and **Fill from Mercury** (only while connected).
- **BusinessProfileForm** (side panel 560px, `BusinessProfileForm.tsx`):
  - **Groups**:
    - Identity: legal name, trade name, legal structure, state of formation, date formed.
    - Tax: tax classification (with a hint about the form), EIN (hint "9 digits, as NN-NNNNNNN"), NAICS (hint).
    - Address: street, city, state select, ZIP.
    - "Registered to do business in": 51 checkboxes (50 states plus DC) with a hint.
  - **Validation**, client-side and mirrored by the engine:
    - Text is at most 200 characters.
    - EIN matches `NN-NNNNNNN` (the dash is optional on input and added on save).
    - NAICS is 6 digits.
    - ZIP is `NNNNN` or `NNNNN-NNNN`.
    - The date is a real date.
    - Blank is always fine (it clears the field).
  - Save is enabled once something has changed and nothing is invalid. Only the changed fields are sent.
  - A server 400 maps errors to their fields; otherwise the message shows above the buttons. Toast: "Business details saved".
- **RenameBusinessDialog**: the name is prefilled with the legal name (else the current name), with the same 1–120 rule. **Save name** → `PUT /companies/:id/name` (audited). Toast: "Renamed to …".
- **FillFromMercuryDialog** (`mercury/FillFromMercuryDialog.tsx`):
  - Shows "Asking Mercury…" while loading.
  - A table with columns Use (checkbox) · Field · Current · From Mercury, for: legal name, trade name, EIN (masked), street, city, state, ZIP. Fields that are currently empty start checked.
  - Option: "Also rename this business to '<Mercury name>'".
  - A "Fill these yourself" list of the fields Mercury doesn't share.
  - Save is disabled when nothing is chosen. If nothing differs: "Your business details already match Mercury."
  - The EIN goes through a server-held one-time `einToken`; if it expires: "The EIN from Mercury expired. Open Fill from Mercury again."

### 11.2 Mercury connection (`mercury/MercurySection.tsx`)
- **Status line**: "Not connected" / "Connected to <org> · token ••••1234" / "Token saved · token ••••1234", plus a status message when the token is unauthorized, forbidden or unreachable.
- **Actions**:
  - **Add token** / **Replace token**.
  - **Import token from .env.local** (only if that file exists). On success it advises deleting the file after the export run.
  - **Test connection**.
  - **Remove token**: no confirmation.
- **TokenDialog** "Connect Mercury" (`TokenDialog.tsx`, `TokenSteps.tsx`):
  - Steps: Mercury Settings → API Tokens → create a **Read Only** token → it starts with `secret-token:` → paste it.
  - Note: "Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use."
  - A password field, never prefilled. The token is cleared from memory after the attempt; only the last 4 characters come back.
  - The token is stored in the **macOS Keychain** (server-side secret store). Toast: "Token saved · ••••1234".
- **Account mapping** (`mercury/AccountMapping.tsx`), shown while connected:
  - Table columns: Mercury account · Last 4 · **Maps to** (select) · Status.
  - **Maps to** options:
    - Existing source accounts of the matching class (bank for Mercury deposit accounts, card for credit) that are not archived and not taken by another Mercury account.
    - "Create new checking account" / "Create new savings account" for deposit accounts, or "Create new card account" for credit.
    - "Don't sync".
    - "Choose…" while unmapped.
  - **Status** is the server text:
    - "Not mapped yet"
    - "Not synced"
    - "Mapped; amounts not checked yet"
    - The paused text: "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted…"
    - "Amounts confirmed against N transactions already in your books" / "…your latest closed card statement" / "Ready to sync"
  - Also in the Status cell:
    - "Suggested: <account>" with a **Confirm** button.
    - The evidence list when paused.
    - **Check again**, which re-runs sign detection, when paused or unchecked.
  - **Refresh accounts from Mercury** → refresh, propose mappings, check signs.
  - **Rule**: only accounts in `ready` sync state are posted by the sync.
- **Daily sync** (`mercury/SyncStatus.tsx`):
  - Headline: "Not synced yet" / "Syncing…" / "Last synced <today|yesterday|Mon D> at h:mm · N new transactions" / "The last sync stopped: <message>".
  - Per account: "<name>: Synced | Needs mapping | Paused: card sign | Error | Waiting for first statement check: review N staged".
  - "N synced batches need your review".
  - **Sync now** → result line "Synced: N new transactions[. message]" or "The sync stopped: …". `SYNC_RUNNING` when a run is already in flight.
  - **Schedule**: there is **no UI control**. The daily schedule runs only when the server env has `BOOKS_MERCURY_SCHEDULER=on`: at startup, then an hourly check that runs any connected business whose last good sync is 24 h old (±5 min jitter) (`server/mercury-scheduler.ts`).
  - **Gap**: the "batches need your review" lines (Home, Settings) have nowhere to go yet. The review UI for synced batches is not built (see §15).

### 11.3 Company (`SettingsScreen.tsx:70-105`)
- **Facts**:
  - Name.
  - Books start.
  - Accounting basis: "Cash".
  - Data folder: a descriptive note about `BOOKS_DATA_DIR` (no path is exposed).
  - Books closed through (or "Not closed yet").
  - **Taxes filed through** (or "Not set"), with the note "Years up to this date can't be reopened. Update this each year after you file your taxes." and a **Change** button. Change shows only when writable *and* a period is closed.
- **TaxesFiledDialog** (`TaxesFiledDialog.tsx`):
  - The date defaults to the last Dec 31 on or before the close date. Its max is the close date ("Choose a date on or before the close date, …").
  - A "Clear the date" checkbox (only when a date is already set).
  - Moving the date **later** needs no confirmation.
  - Moving it **earlier**, or clearing it, shows a warning ("Moving it earlier lets the books after X be reopened." / "Clearing it lets every closed year be reopened.") and requires typing the **current** date (`Type YYYY-MM-DD to confirm`).
  - Save is disabled when the date is unchanged.
  - Server refusal `TAXES_FILED_AFTER_CLOSE` shows inline.

### 11.4 Month close (`SettingsScreen.tsx:113-135`, `CloseDialog.tsx`, `ReopenDialog.tsx`)
- **Section text**: "Entries dated on or before <date> are locked; fix them with a correcting entry." or "No period is closed yet."
- **Buttons**: **Close books through…** (primary) and **Reopen period** (only when something is closed). On the mirror: **View close checklist**.
- **CloseDialog** ("Close books" / "Close checklist" on the mirror):
  - Description: "<Books are closed through X. | No period is closed yet.> Closing locks every entry up to the date you choose."
  - **Close books through** date: defaults to the end of the previous month.
  - The **checklist** is fetched live for that date. The window runs from the current close + 1 (or books start) to the chosen date. Each item shows ✓/✗, a label, a count and, for balance items, an amount:
    1. Transactions to review → link "Review transactions" (`/transactions?review=unreviewed&from&to`).
    2. Open cleanup tasks → link "View cleanup tasks".
    3. Uncategorized balance → link "View uncategorized" (`?method=uncategorized`).
    4. Transfer clearing balance → link "View cleanup tasks".
  - **Carry-over**: "Carried over from closed periods: X — fix with a correcting entry" plus a link. It is shown but **never blocks**: only activity in the window being closed blocks, and prior-period corrections are excluded.
  - **Close books** is enabled only when the server says `canClose` (all four items ok).
  - Server checks, in order: `READ_ONLY_COMPANY`; `CLOSE_NOT_FORWARD` (the date must be after the current close); `CLOSE_BLOCKED` (with the items). Cleanup tasks are re-detected in the same transaction first.
  - Toast: "Books closed through <date>".
- **ReopenDialog** ("Reopen period"):
  - Description: "Books are closed through X. Entries after the date below become editable again."
  - **Keep books closed through** date: defaults to the end of the month before the close date, raised to the floor if needed. Its min is the taxes-filed date and its max is the close date.
  - Validation: "Choose a date before <close>." / "Choose a date on or after <floor>."
  - **Safeguard**: the user must **type the chosen date exactly** (`Type YYYY-MM-DD to confirm`) before Reopen enables. There is **no free-text reason field**; reopen is audited as `close.reopen` with before and after dates.
  - Taxes floor note: "Taxes are filed through X; earlier years stay locked."
  - If the floor is at or after the close date: "…so nothing can be reopened. To reopen, change "Taxes filed through" first." The date field is hidden and Reopen is disabled.
  - Server: `NO_CLOSED_PERIOD`, `CLOSE_NOT_BACKWARD`, `TAXES_FILED` (shown inline).
  - Toast: "Books reopened: now closed through <date>".

### 11.5 Tags (`SettingsScreen.tsx:137-168`)
- Read-only: "tags come from the Mercury import".
- Tag groups, each with its tags. A disabled tag is marked "(disabled)".
- Empty states: "No tags yet." / "No tags in this group."
- There is no tag assignment UI. The split and manual-entry APIs accept `tagIds`, and edits carry tags over, but no picker exists.

---

## 12. Welcome / Onboarding / 404 (placeholders, `ui/screens/onboarding/placeholders.tsx`, `PlaceholderScreen.tsx`)

- **`/welcome`** sits outside the shell and is shown when there are no businesses.
  - Title "Welcome to Maslow Books".
  - EmptyState "No business yet — Create a business to start its books. Guided setup arrives in a later update."
  - The **Create a business** button opens the CreateBusinessDialog.
  - The real welcome screen is deferred (Plan 3 Task 26).
- **`/onboarding/*`** sits inside the shell.
  - Title "Set up your business".
  - EmptyState "Guided setup is coming — The setup steps (business details, accounts, first import) arrive in a later update…"
  - Nothing else. `POST /companies/:id/onboarding/complete` exists but is **never called**, so `onboardedAt` stays null.
- **`*`** shows PlaceholderScreen "Page not found", with the body "Page not found is not built yet — This screen arrives in a later step of Plan 2." (generic placeholder copy).

---

## 13. API endpoints (`server/app.ts`, `server/routes/*`, request schemas in `server/schemas.ts`)

- **Mounting and access**:
  - Everything is under `/api`. Company-scoped routes live under `/api/companies/:companyId/…`.
  - The server listens on **loopback only** (`host-guard.ts`), so there is no auth layer.
  - The JSON body limit is 1 MB. Bigints are sent as strings.
- **Writes and re-detection**: cleanup detection (`redetect.ts`) re-runs before answering only on these routes: `PUT /entries/:id/categorization`, `POST /entries/review`, journal-entry POST/PUT/DELETE, `POST /corrections`, `POST /close` and `POST /close/reopen`. `POST /tasks/refresh` and the checklist also detect. No other write does.
- **Errors** (`server/errors.ts`): the body is `{ error: { code, message, details? } }`.

| Status | Codes |
|---|---|
| 400 | `VALIDATION_ERROR` (zod issues; profile field errors) |
| 404 | `NOT_FOUND`, `ENV_TOKEN_NOT_FOUND`, `UNKNOWN_MERCURY_ACCOUNT` |
| 409 | `CLOSED_PERIOD`, `CLOSE_BLOCKED` (with items), `CLOSE_NOT_FORWARD`/`BACKWARD`, `TAXES_FILED`, `LEDGER_*`, `READ_ONLY_COMPANY`, `NOT_CONNECTED`, `SYNC_RUNNING`, `ALREADY_MAPPED`, `EIN_TOKEN_EXPIRED`, `NO_MERCURY_CHANGE`, import-batch errors |
| 422 | Other entry validation (`UNBALANCED`, `SPLITS_DO_NOT_BALANCE`, …), `RULE_*`, `INVALID_TOKEN`, `INVALID_MAPPING` |
| 502 | `MERCURY_*` (Mercury API down, unauthorized, rate-limited) |
| 503 | `SECRET_STORE_FAILED` |
| 500 | `INTERNAL_ERROR`, `TOKEN_SAVE_FAILED` |

Endpoints, by area. "UI" names the caller; "none" = backend-ready, no UI.

**Companies** (`/api/companies`)

| Method · path | Body / query | UI |
|---|---|---|
| GET `/` | — | CompanyProvider |
| POST `/` | `{name, booksStartDate}`; seeds the starter chart | CreateBusinessDialog |
| PUT `/:id/name` | `{name}` | RenameBusinessDialog |
| POST `/:id/onboarding/complete` | — | **none** |

**Company-scoped** (`/api/companies/:companyId`)

| Method · path | Body / query | UI |
|---|---|---|
| GET `/transactions` | `tab, review, badges, from, to, ledgerId, sourceAccountId, search, minCents, maxCents, sort, limit (≤500, default 100), offset` | Transactions |
| GET `/entries/:id` | — | EntryPanel, EntryDetailPanel, CorrectionDialog |
| PUT `/entries/:id/categorization` | `{splits:[{ledgerId, amountCents, memo?, tagIds?}]}` (≥1) | grid Save, SplitEditor |
| POST `/entries/review` | `{entryIds[], status}`, all-or-nothing | `r`, bulk review, switch |
| GET `/entries/:id/rule-suggestion` | — | MakeRuleDialog |
| GET `/journal-entries` | `creationSources (csv), ledgerType, from, to, limit, offset` | Journal entries |
| POST `/journal-entries` | `{date, description, reviewStatus?, lines[]}` | JournalEntryForm |
| PUT `/journal-entries/:id` | same, with line `tagIds` | JournalEntryForm (edit) |
| DELETE `/journal-entries/:id` | manual only | EntryDetailPanel |
| POST `/corrections` | `{correctsEntryId, date?, lines[], note}` | CorrectionDialog |
| GET `/ledgers` | tree with today's `balanceCents` | many |
| POST `/ledgers` | `{sortCode, name, type, subType, normalSide, parentKey?, reportCashFlow?, financialAccountType?, openingBalanceCents?}` | LedgerForm |
| PUT `/ledgers/:id` | partial `{name, type, subType, normalSide, parentKey, reportCashFlow}` | LedgerForm |
| POST `/ledgers/:id/archive` | — | ArchiveLedgerButton |
| GET `/reports/{balance-sheet\|profit-and-loss\|cash-flow}` | `start, end, period (monthly\|quarterly\|yearly\|total), asOf?` | ReportScreen |
| GET `/reports/trial-balance` | `asOf` | TrialBalanceScreen |
| GET `/line-entries` | `from, to, ledgerId?, includeDescendants?, cashMovement?, limit, offset` | GL, DrillDrawer |
| GET `/dashboard` | `from, to` | Home |
| GET `/tasks` | `status?` | Tasks, nav badge |
| POST `/tasks/refresh` | `{asOf?}` | Re-check now, CorrectionDialog |
| PATCH `/tasks/:id` | `{status}` | Task actions |
| GET `/close/checklist` | `date` | CloseDialog |
| POST `/close` | `{date}` | CloseDialog |
| POST `/close/reopen` | `{date}` | ReopenDialog |
| PUT `/taxes-filed-through` | `{date \| null}` | TaxesFiledDialog |
| GET `/invoices` | `status?, customerId?` | Invoices (no params used) |
| GET `/tags` | — | Settings → Tags |
| GET / PUT `/business-profile` | patch, null clears | BusinessSection / Form |
| GET `/source-accounts` | — | Accounts, AccountMapping |
| POST `/source-accounts` | `{name, kind, institution?, last4?, openingBalance?{date, amountCents}}` | AccountForm |
| PUT `/source-accounts/:id` | `{name?, institution?, last4?, archived?, openingBalance?}` | **none** |
| GET `/rules` | — | **none** |
| POST `/rules` | `{name, priority?, enabled?, match:{descriptionContains[] (≤50 × ≤120 chars), direction?, sourceAccountId?, minCents?, maxCents?}, ledgerId}` | MakeRuleDialog only |
| PUT `/rules/:id`, DELETE `/rules/:id` | — | **none** |
| POST `/rules/reorder` | `{ids[]}` | **none** |
| POST `/rules/preview` | `{match}` → count + 10 sample rows | **none** |
| POST `/rules/:id/apply` | → `{updated}` | **none** |
| POST `/imports/:batchId/groups` | `{payeeKey, ledgerId, saveRule}` | **none** (import screens deferred) |
| GET `/mercury/connection` | — | MercurySection, nav, header, Home |
| PUT `/mercury/token` | `{token}` | TokenDialog |
| POST `/mercury/token/import-env` | — | MercurySection |
| DELETE `/mercury/token` | — | MercurySection |
| POST `/mercury/connection/test` | — | MercurySection |
| GET `/mercury/profile-suggestion` | EIN masked, plus `einToken` | FillFromMercuryDialog |
| POST `/mercury/profile-suggestion/apply` | `{fields[], renameCompany, einToken?}` | FillFromMercuryDialog |
| GET `/mercury/accounts` | — | AccountMapping |
| POST `/mercury/accounts/refresh` | — | AccountMapping |
| PUT `/mercury/accounts/:id/mapping` | `{sourceAccountId}` \| `{create:{name, kind}}` \| `{ignore:true}` | AccountMapping |
| POST `/mercury/accounts/:id/detect-sign` | — | Check again |
| POST `/mercury/sync` | — | Sync now |
| GET `/mercury/sync/status` | — | SyncStatus, header, Home |
| POST `/mercury/changes/:mercuryId/apply` | — | Task "Apply Mercury's change" |
| GET `/mercury/comparison` | `from?, to?, filter?` | Mercury comparison (filter only) |
| POST `/mercury/comparison/:entryId/use-mercury` and `/keep-ours` | — | Comparison row actions |
| POST `/mercury/books-pull` | `{from?, to?}`; default window: sync start − 14 days to today | Pull again |

---

## 14. Data model (`core/db/schema.ts`; UI mirrors in `ui/api/types.ts`)

- **companies**:
  - `id, name, booksStartDate, accountingBasis (cash), closeDate, taxesFiledThrough, timezone, kind (working|mirror), isDemo, onboardedAt, mercuryRole, createdAt`.
  - The period lock lives here; there is no periods table.
- **business_profiles**: `legalName, tradeName, legalStructure, taxClassification, ein, formationState, dateFormed, registeredStates[], naicsCode, addressStreet/City/State/Zip` (all optional).
- **ledgers** (the chart of accounts):
  - Columns: `sortCode, name, type (asset|liability|equity|revenue|expense), subType, normalSide (debit|credit), parentId, requiredPurpose, isRequired, financialAccountType, reportCashFlow, archived, extBooksId, openingBalanceCents, taxCategory`.
  - The starter chart has 61 ledgers (`core/chart/starter.ts`).
  - **System (required) ledgers**, which cannot be archived:

| Code | Name | `requiredPurpose` |
|---|---|---|
| 19000 | Transfers Between Accounts | `accountTransfers` |
| 19300 | Credit Card Payments in Transit | `cardPaymentsInTransit` |
| 43600 | Uncategorized Cash Inflow | `uncatInflow` |
| 59900 | Uncategorized Cash Outflow | `uncatOutflow` |
| 80100 | Opening Balance Retained Earnings | `openingBalances` |
| 80200 | Retained Earnings | `retainedEarnings` (computed on the BS) |
| 80300 | Current Year Earnings | `currentYearEarnings` (computed on the BS) |

  - 21000 Credit Cards Payable counts as a card liability for the detectors.
- **source_accounts**: `name, ledgerId, origin (mercury|plaid|rutterCommerce|csv|ofx|manual), kind (checking|savings|creditCard|loan|cash|other), institution, normalSide, invertAmounts, businessPersonal, archived, lastSyncedAt`. The UI derives `accountClass` (bank|card|loan), `last4`, `balanceCents` and `lastImport`.
- **bank_transactions**: `sourceAccountId, amountCents, postedAt, postedStatus, description, counterparty, merchantType, methodKind, teamMember, mercuryCategory, note, personal, raw, importBatchId, fingerprint`.
- **journal_entries**:
  - Columns: `entryDate, entryAt, description, creationSource, isOpeningBalance, reviewStatus (reviewed|unreviewed), categorizationMethod, priorPeriodCorrection, correctsEntryId, importBatchId, extBooksId`.
  - `creationSource` values: manual, transaction, accrual, paymentApplication, legacy, scheduledAccrual, import, correction.
  - Badge (derived): auto, rule, manual, matched, uncategorized.
- **journal_lines**:
  - Columns: `journalEntryId, ledgerId, amountCents (debit-positive), memo, bankTransactionId, sortOrder`.
  - Rules: lines sum to 0; at least 2 lines; no zero lines.
  - **line_tags** links lines to tags; **tag_groups** / **tags** have `enabled`.
- **autocat_results**: source, method, confidence and suggested ledger (the panel's Why tab).
- **tasks**:
  - Columns: `kind, status (open|resolved|dismissed), periodDate, title, detail (json: amountCents, mercuryId, priorPeriod, userSet, autoResolved, resolvedByCorrection), journalEntryId, ledgerId, createdAt, resolvedAt`.
  - The API adds `entryDescription`, `ledgerName` and a live `priorPeriod`.
- **rules**:
  - Columns: `name, priority (lower is tried first), enabled, match {descriptionContains[] whole-word case-insensitive, direction in|out, sourceAccountId, min/max absolute cents}, ledgerId, hitCount, lastAppliedAt`.
  - The first matching enabled rule wins.
  - Applying a rule only touches unreviewed, open-period, fully uncategorized bank entries.
- **customers** (`name, email`) / **invoices** (`referenceNumber, customerId, effectiveDate, dueDate, status, grossCents, remainingCents`) / **invoice_lines** / **payment_applications**. All are import-only.
- **import_batches**:
  - Columns: `sourceAccountId, statementKind (bank|card), format (csv|pdf|mercuryApi), extractor, status (staged|posted|discarded|undone), periodStart/End, beginningCents, endingCents, balanceSource, warnings, postedAt, undoneAt`.
  - **import_rows**: `date, description, amountCents, runningBalanceCents, status (new|duplicate|probableDuplicate|held), decision (post|skip), categorySource (rule|user|transfer), ruleId, transfer, postedEntryId, dismissed`.
  - **transfer_matches**.
  - There is no UI for any of these yet.
- **Mercury tables**:
  - `mercury_connections`, `mercury_accounts` (mapping, cardSign, evidence, syncState), `mercury_transactions`, `mercury_sync_runs`, `mercury_sync_state`, `mercury_statements`, `mercury_books_categorizations`.
  - `shadow_decisions` (`entryId, decision useMercury|keepOurs, decidedAt, actor`).
  - The token itself is only in the secret store (Keychain), never in the DB or the browser.
- **audit_log**: `actor, action, entityType, entityId, before, after, at`. Every write is audited, e.g. `entry.recategorize`, `entry.review`, `entry.post/update/delete`, `close.reopen`, `company.set_taxes_filed_through`, `task.status`, `rule.save/delete/reorder/apply`. The entry history (Why tab) reads it.
- **files**: stored statement files.

---

## 15. Backend-ready, no UI yet (parity decisions for the redesign)

| Capability | Backend | Current UI |
|---|---|---|
| Rules management (list, edit, enable/disable, reorder, delete, preview, apply to existing) | `/rules*` complete | Only "Make a rule" from Mercury comparison; no rules screen, no rule creation from Transactions |
| Edit or archive a source account, change its opening balance | `PUT /source-accounts/:id` | Accounts is add-only (`useUpdateSourceAccount` unused) |
| Statement import (upload, review rows, duplicates, held rows, transfers, group-categorize, post, undo) | core `import/*`, `POST /imports/:batchId/groups` | None; "Import history" is a stub |
| Review of Mercury-synced batches ("N batches need your review", "awaitingStatement") | sync stages batches | Only counts and text; no review surface |
| Finish onboarding | `POST /onboarding/complete` | Never called |
| Demo business creation / seeding | deferred (Plan 3 Task 27) | Only opens an existing demo |
| Invoice filters | `status`, `customerId` query | Tabs filter client-side only |
| Tags on lines | `tagIds` on splits and manual lines | No tag picker; tags are view-only in Settings |
| Ledger opening balance / account type edit | create-only via the API | Not in LedgerForm; edit deferred |
| Unarchive ledger | not supported | — |
| Comparison date range | `from`, `to` on `/mercury/comparison` | Filter select only |
| Scheduler on/off | env `BOOKS_MERCURY_SCHEDULER` | No setting |

---

## 16. Stubs and placeholders (what is not real yet)

- `/welcome` is a placeholder with only "Create a business" (`placeholders.tsx:8-25`).
- `/onboarding/*` is a "Guided setup is coming" empty state. Creating a business lands on `/onboarding/details` (`placeholders.tsx:28-38`).
- The `*` 404 uses the generic "not built yet" PlaceholderScreen copy.
- Accounts → Import history always shows the empty state (`AccountsScreen.tsx:52-59`).
- The Businesses menu offers "Open the demo business" only when a demo already exists (`CompanySwitcher.tsx:76`).
- Invoices and Tags are read-only by design for now.
- Company facts "Accounting basis: Cash" and "Fiscal year end: Dec 31" are hard-coded. "Data folder" is a description, not a path.
- The Transactions Account filter only lists accounts seen in loaded rows (there is no list call there, although `/source-accounts` exists).

---

## 17. Critical workflows (acceptance list, from `apps/books-local/e2e/workflows.spec.ts`)

1. Inline categorize, then Save, shows the new category with the **Manual** badge.
2. Splitting into two categories posts a balanced three-line journal entry.
3. Bulk-selected rows marked reviewed leave the **To review** filter.
4. A closed-year entry is corrected from its cleanup task and then shows as a **Correction**.
5. A close blocked by a transaction to review succeeds once it is reviewed. Filed taxes then floor a reopen.
6. Every report opens, and a balance-sheet drill ties out to the clicked cell.
7. The Mercury mirror is read-only: the banner shows, and there are no save or review controls.
8. Keyboard only: Tab to the grid, ArrowDown, Enter opens the panel, Esc returns to the row.
9. Create a business from the keyboard: Enter submits, and Esc returns focus to the Businesses button.

Unit tests worth reading for exact behaviour:
- `packages/books-ui/test/transactions.test.tsx`: paging, pending edits, split guard, company switch.
- `tasks.test.tsx`: actions matrix, correction dialog.
- `settings.test.tsx`: close, reopen, taxes filed.
- `reports.test.tsx`: drill ranges, CSV, cash-flow totals.
- `chart.test.tsx`: LEDGER_LOCKED, parent rules, archive.
- `company-switcher.test.tsx`: demo mode, create, rename.
