# LIVE: hands-on walk-through of Maslow Books (79c8cca)

**Summary**
1. A non-bookkeeper can set up, import a CSV, close a month and download a CPA package, but the app never catches a missing opening balance. A $12,500 gap rides through "✓ Ties out", month close and the CPA package, so the CPA gets the wrong cash figure.
2. The worst friction is the import and categorize loop. There are five ways to categorize, each saving differently. Categorized doesn't count as reviewed. Nothing is remembered between months. Staged or broken imports vanish from /import and can't be discarded.
3. The app still shows build leftovers: the 404 says "arrives in a later step of Plan 2", Settings mentions BOOKS_DATA_DIR, Invoices only works with the Mercury Books export, and setup promises a daily Mercury sync that is off by default.

**How this was run:** isolated worktree at 79c8cca on port 5291, temp data dir, memory secret store, Mercury base URL pointed at a closed port, scheduler off, AI providers left as shipped and never turned on. The test data was fictional synthetic CSVs from `books-core/src/synth`, with "today" at 2026-11-25/26. Playwright scripts are in `scripts/` (j1*–j6*, narrow.mjs; `lib.mjs` is the helper). Screenshots are in `shots/`. Note: the scripts import Playwright and the synth modules from the worktree path, which has since been removed, so they won't rerun as-is.

**Clicks per journey** (realistic path, typing not counted, script retries excluded)

| Journey | Clicks | Notes |
|---|---|---|
| J1 First launch → business set up → Home | 9 | Set up 1, Business step 3, Details "Skip for now" 1, Accounts 3 (tile, Save, Continue), Finish 1. Lands on a Home full of zeros, with "Getting started 3 of 5 left". |
| J2 Demo: this month / what needs me / tax set-aside | 8 | Businesses → Open demo 2, This month 1, Cleanup tasks card 1, To review card 1, "No amount entered" 1, Tax summary 1, Exit demo 1. **"How much tax should I set aside" has no answer**: the app needs a rate typed in from your CPA. |
| J3 Import CSV, review, post, categorize, undo | 28 (+3 detour) | Import+post 15: nav 1, kind 1, account 1, file 1, 3 payees × 3–4 = 10, Post 1. Find the staged import again after leaving it +3: Accounts → Import history → Continue review. Categorize 3 in Transactions 9: nav 1, This year 1, 3 × 2 picks, footer Save 1. Undo an import 4: Accounts, Import history, Undo, Undo import. There is no undo for a categorization. |
| J4 Close a month, year-end checklist, CPA package | 32 | Year end 1, link to Settings 1, Reconciliation 1, Close books through… 1, which is blocked. Prep 22: Review link 1, Select all 1, Mark reviewed 1, three bulk "Set category" rounds 19. Close 3: Settings, Close books through…, Close books. CPA 3: Tax summary, Download CPA package, Download. |
| J5 Settings: Mercury, AI, business details | 3 | Settings 1, Add token 1 (stopped at the field), Edit details 1. In AI, "Use" stays disabled until you press "Check again" on a provider that was never checked. |
| J6 Errors: bad CSV, wrong file type, duplicate, closed period, empty screens | 14 (+8 nav) | Bad CSV 4: dead end, no way out. .txt 4: clear message. Duplicate CSV 4. Closed-period edit 2. One nav click per empty screen, 8 screens. |

---

### LIVE-1: Missing opening balance passes every check and reaches the CPA wrong
- Where: /onboarding/accounts → /import/:id → /reconciliation → /settings close → CPA zip.
  - Code: `accounts/AccountForm.tsx:147` ("Optional: the account balance on that date"), `imports/TieOutPanel.tsx:44,93,118`, `settings/CloseDialog.tsx:130`.
  - Shots: `j1-05-add-checking`, `j3-04-after-upload`, `j3-18-feb-review`, `j4-01-reconciliation`, `j4-13-close-dialog-ready`.
- What the user sees:
  - The January import says "Beginning 12,500.00 + transactions 7,653.00 = 20,153.00 · Statement ending 20,153.00 · ✓ Ties out".
  - The February import then says "Your books show 7,653.00 on Feb 2; this statement starts at 20,153.00", with no button.
  - Reconciliation says "The books and the statement differ by -12,500.00".
  - Close books shows "! Accounts reconciled 1 unreconciled month · Doesn't block closing".
  - The CPA package `balance-sheet-2026-12-31.csv` says "Business Checking, 7653.00". The bank says 20,153.00.
- Why it doesn't make sense now: wrong info / dead end. The first statement already carries the beginning balance (12,500), but the books start at 0 because setup marked the balance optional. Every later screen sees the gap, and none offers "Use 12,500.00 as the opening balance". The tie-out's green tick measures the file against itself, not against the books.
- Who it hurts / when: first run, then month end and tax time.
- Severity: blocks a task (wrong numbers go to the CPA).
- Recommendation: default it. On the first import into an account with no opening balance, offer "Start Business Checking at 12,500.00 on Jan 1 (from this statement)" with one button. Make the "Your books show…" line a link that does the same. Have the CPA package README flag unreconciled accounts.
- Covered by: none.

### LIVE-2: A staged CSV import vanishes from Import; history lives under Accounts
- Where: /import and /accounts.
  - Code: `imports/ImportChooser.tsx` (no pending list), `accounts/AccountsScreen.tsx:21`, `imports/ImportHistory.tsx:14,70`.
  - Shots: `j3-05-import-page-with-batch`, `j3-06-accounts`, `j3-07-import-history`.
- What the user sees:
  - Leaving a review and clicking Import shows only "What are you bringing in?".
  - Accounts shows "Last import: No imports yet" while a file is "In review".
  - The only way back is Accounts → "Import history" → "Continue review".
- Why it doesn't make sense now: navigation / dead end. You hunt for what you just uploaded. "Import history" is an account action, not where an owner looks.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: link to Y. List "Waiting for your OK" imports at the top of /import and in Home's Needs attention, and count staged imports in "Last import". The planned rename must change both `ReviewScreen.tsx:257` and `ImportHistory.tsx:14`.
- Covered by: review-link fix covers Mercury batches only. CSV batches: none.

### LIVE-3: A non-statement CSV opens a column mapper with no way out
- Where: /import/:id for bad.csv. Code: `imports/ReviewScreen.tsx:289-290` (MappingStep with no onCancel), `imports/mapping.ts:83`. Shots: `j6-01-bad-csv`, `j6-05-history-stuck-batches`.
- What the user sees: "Which columns hold what?", with "hello / world" auto-mapped to Amount / Description. "Row 1's date "" doesn't fit this format". "Choose one Date column". A disabled "Read the file with these columns". There is no Discard or Back, and Import history keeps "bad.csv — In review — Continue review" forever.
- Why it doesn't make sense now: dead end / missing help. The user is asked to do column mapping on a file that isn't a statement, and can't remove the mistake.
- Who it hurts / when: first run (the wrong export is common).
- Severity: blocks a task. The junk import can't be cleared.
- Recommendation: add help "This doesn't look like a bank statement (no dates or amounts found). Download the CSV from your bank's statements page." Add a Discard button on the mapping step and a Discard action on staged rows in Import history.
- Covered by: none.

### LIVE-4: Re-uploading the same file starts a full review of 17 "held" rows
- Where: /import/:id for a duplicate file. Code: `imports/ReviewScreen.tsx:264`, `imports/RowsTable.tsx:17`, `imports/HeldRows.tsx:63,108-111`. Shot: `j6-03-duplicate-jan`.
- What the user sees: "You uploaded this file on Nov 25, 2026. Open that import" sits above 17 rows of "Held: closed period … Dismissed" and "0 rows to post · 0 duplicates · 0 possible duplicates · 17 held", with "Post 0 transactions" enabled. The batch stays "In review".
- Why it doesn't make sense now: redundant / wrong info. It is a duplicate, but the counts say "0 duplicates". The user is left to decide what to do with a file that is already in the books.
- Who it hurts / when: monthly.
- Severity: confuses / slows.
- Recommendation: stop at "Already imported on Nov 25 — nothing new in this file." Offer one "Open that import" button and discard the new batch automatically.
- Covered by: none.

### LIVE-5: Setup and Settings promise a daily Mercury sync that is off by default
- Where: /onboarding/data and Settings → Mercury connection.
  - Code: `onboarding/StepBringData.tsx:81`, `settings/mercury/TokenSteps.tsx:20`, `apps/books-local/server/mercury-scheduler.ts:49-50` (on only when `BOOKS_MERCURY_SCHEDULER=on`), `server/main.ts` ("Off unless BOOKS_MERCURY_SCHEDULER=on").
  - Shots: `j1-07-bring-in-data`, `j5-03-mercury-token-dialog`.
- What the user sees: "If you bank with Mercury, connect it to bring transactions in every day." and "Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use."
- Why it doesn't make sense now: wrong info. With a normal `npm start`, nothing syncs daily. An owner who trusts this copy could have the token expire.
- Who it hurts / when: first run, then about 45 days later.
- Severity: confuses / slows (risk of silent token loss).
- Recommendation: default it. Turn the schedule on once a token is saved and the first sync is approved. Until then, the copy should say "Sync when you open Maslow Books, or press Sync".
- Covered by: one-button Sync (only if it also turns the schedule on).

### LIVE-6: "Post correcting entry" is a debit/credit form with wrong copy
- Where: Transactions panel on a locked row → /cleanup-tasks?correct=…. Code: `tasks/CorrectionDialog.tsx:14,184`, `transactions/EntryPanel.tsx:253`. Shots: `j6-08-closed-panel`, `j6-09-correcting-entry`.
- What the user sees: "Your 2026 books stay unchanged; this entry is dated Feb 1, 2026 and flagged for your accountant." Below that are "Ledger account / Debit / Credit", "Choose the correct ledger" and "Debits 1,386.75 · Credits 1,386.75 Balanced". The page also jumps from Transactions to Cleanup tasks.
- Why it doesn't make sense now: wrong info / jargon.
  - The copy takes the year from the close date. After closing only January, a Feb 1, 2026 entry does change the 2026 books.
  - The user wanted to change a category, and gets a two-line journal.
- Who it hurts / when: month end.
- Severity: confuses / slows.
- Recommendation: rename to "Fix category in a later month" and show one picker, "Move 1,386.75 from Shipping and Postage to: [category]", dated the first open day. Fix the copy to "January stays as closed; the fix is dated Feb 1, 2026". Keep the user on Transactions.
- Covered by: none.

### LIVE-7: Home opens on last month; Needs attention mixes scopes; empty Transactions gives no hint
- Where: Home and /transactions.
  - Code: `components/shell/period.ts:31` (`DEFAULT_PRESET = "lastMonth"`), `home/HomeScreen.tsx:133-141`, `transactions/TransactionsScreen.tsx:186`.
  - Shots: `j2-03-demo-home`, `j2-04-demo-this-month`, `j3-11-home-after-post`, `j3-12-transactions-default`.
- What the user sees:
  - In the demo, Last month shows "Transactions to review 32" and This month shows "0". "Uncategorized balance 4,286.11" doesn't change, because it covers all time.
  - After posting January, Home says "Transactions to review 0" while 17 January rows wait.
  - Transactions (Oct) says "No transactions match these filters".
- Why it doesn't make sense now: wrong info / navigation. "What needs me" depends on which month happens to be selected, and the empty list blames "filters" when the real cause is the date.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: make "Needs attention" counts all-time, like Uncategorized already is. The empty state should say "No transactions in Oct 2026. Your latest are in Jan 2026 — Show them".
- Covered by: Coach redesign (Needs you), for Home. The empty state: none.

### LIVE-8: Home's "compared with" period reads like a bug
- Where: Home header. Code: `home/HomeScreen.tsx:43,50`. Shots: `j1-08-home-after-setup`, `j2-04-demo-this-month`.
- What the user sees: "Oct 1, 2026 – Oct 31, 2026, compared with Aug 31, 2026 – Sep 30, 2026". "This month" (Nov 25) shows "-100% vs prior" on every card.
- Why it doesn't make sense now: wrong info. An owner compares with September, not "Aug 31 – Sep 30". A half-finished month against a full one always looks like a crash.
- Who it hurts / when: daily.
- Severity: polish.
- Recommendation: rename to "vs September". For a month in progress, compare the same days ("Nov 1–25 vs Oct 1–25") or hide the %.
- Covered by: Coach redesign (likely, Home rebuilt).

### LIVE-9: "Unreconciled months" counts months that have no statement
- Where: Home card and /reconciliation. Code: `home/HomeScreen.tsx:118`, `reconciliation/ReconciliationScreen.tsx:233`. Shots: `j3-11-home-after-post`, `j4-01-reconciliation`, `j1-08-home-after-setup`.
- What the user sees: "Reconciliation 10 unreconciled months" after one import. Reconciliation then explains: "A month with no statement counts as unreconciled… That's expected; nothing is wrong with the books." In the card, "8 unreconciled months" overlaps its label at 1280 px.
- Why it doesn't make sense now: wrong info / redundant. Home raises an alarm that the next screen says to ignore.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: count only months with a statement whose difference isn't zero. Show "Statements missing for Feb–Oct" separately, as a link to Import. Fix the card layout.
- Covered by: one-button Sync (Mercury, zero-difference months only). CSV users: none.

### LIVE-10: The same uncategorized rows show up three times, with three buttons each
- Where: Home, /cleanup-tasks, Transactions. Code: `home/HomeScreen.tsx:133-141`, `tasks/TasksScreen.tsx:103,204-206`. Shots: `j2-03-demo-home`, `j2-05-cleanup-tasks`.
- What the user sees:
  - Demo Home: "Transactions to review", "Uncategorized balance 4,286.11" and "Open cleanup tasks 7". All 7 cleanup tasks are the same 7 uncategorized rows, which add up to 4,286.11.
  - Each row has "Fix / Dismiss / Mark resolved", and there's a "Re-check now" button.
  - The Period column is empty.
- Why it doesn't make sense now: redundant / leftover.
  - "Dismiss" and "Mark resolved" are not explained, and look the same to an owner.
  - "Re-check now" is a builder's control.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: merge into one list. Drop the "Uncategorized transactions" task type, since Transactions → Uncategorized already covers it. Keep one action per row. Remove "Re-check now" (re-check on load).
- Covered by: Coach redesign (Needs you, cleanup table).

### LIVE-11: Categorizing doesn't mark a row reviewed, and close needs both
- Where: /transactions and the Close books dialog. Code: `books-core/src/close/checklist.ts:182-184`. Shots: `j3-17-after-save`, `j4-05-close-dialog-filled`.
- What the user sees: after choosing a category, every row still shows "To review". Close books lists "✗ Transactions to review 17" and "✗ Uncategorized balance 2 · 18,002.72" as separate blockers.
- Why it doesn't make sense now: redundant. When an owner picks a category, they've reviewed the row. A second pass to tick "Reviewed" is busywork.
- Who it hurts / when: month end.
- Severity: confuses / slows (+3 clicks per month at best, one per row at worst).
- Recommendation: default it. Saving a category marks the row reviewed, and "To review" means only rows the app categorized on its own (rule or auto).
- Covered by: Coach redesign (review flow), partly.

### LIVE-12: Five ways to categorize, each saving differently
- Where:
  - Import review "Apply": saves now.
  - Grid inline pick: footer "1 pending · Save".
  - Bulk "Set category…": "Stages a category for 2 of 2 selected. Save from the footer."
  - Panel "Splits … Save splits".
  - Cleanup "Fix".
  - Code: `imports/GroupsPanel.tsx:31-67`, `transactions/TransactionsScreen.tsx:812`, `transactions/SplitEditor.tsx:59,116`, `tasks/TasksScreen.tsx:204`.
  - Shots: `j3-16-after-inline-category`, `j4-08-bulk-set-category`, `j3-14-txn-panel`.
- What the user sees: a "Set category" dialog that doesn't set anything until a second Save in the footer. "Mark reviewed", next to it, applies at once.
- Why it doesn't make sense now: redundant. Two save models side by side. In my run, staged bulk categories were lost when the page reloaded, while "Mark reviewed" had already applied. (The in-app nav guard "Discard 2 unsaved changes?" works.)
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: make every category pick save at once, with an Undo toast. Remove the footer staging and "Save splits" for the single-split case.
- Covered by: Coach redesign (decisions with an Undo toast), partly.

### LIVE-13: Last month's categories aren't remembered on the next import
- Where: /import/:id (February). Code: `imports/GroupsPanel.tsx:36` (prefill only from `suggestion`, i.e. AI or a rule). Shots: `j3-09-after-categorize`, `j3-18-feb-review`.
- What the user sees: I set "Corner Bistro" to Meals in January. In February it shows up again as "Corner Bistro · 2 transactions" with an empty "Search code or name", like every other payee.
- Why it doesn't make sense now: redundant. Unless "Save as a rule" was ticked (or an AI provider is on), the owner re-categorizes the same vendors every month.
- Who it hurts / when: monthly.
- Severity: confuses / slows.
- Recommendation: default it. Prefill each group with the category last used for that payee, marked "Same as last time". Tick "Save as a rule" by default after the second time.
- Covered by: none.

### LIVE-14: Payee groups use the first two words ("Wire In", "Caf Rouge")
- Where: /import/:id Categorize panel. Code: `books-core/src/rules/suggest.ts:33-35`. Shots: `j3-04-after-upload`, `j3-18-feb-review`.
- What the user sees: "Wire In", "Client Payment", "Deposit Larkspur" and "Refund Bluebird" as payee names, and "Caf Rouge" (the "é" dropped). "Wire In · 3 transactions · 21,158.04" would lump every client's wire together.
- Why it doesn't make sense now: wrong info. "A category applies to every new, uncategorized row of that payee" is risky when the "payee" is the bank's prefix. A rule saved from "Wire In" would categorize every incoming wire.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: skip bank prefixes (WIRE IN, DEPOSIT, CLIENT PAYMENT, REFUND) the way STOP_WORDS already does for PAYMENT/TRANSFER. Keep non-ASCII letters.
- Covered by: none.

### LIVE-15: The category picker opens on balance-sheet accounts with codes
- Where: every category picker. Code: `components/LedgerPicker.tsx:79`. Shot: `j3-08a-category-picker-open`.
- What the user sees: placeholder "Search code or name". For a money-out payee, the list opens on "ASSET 10000 Cash and Cash Equivalents, 13000 Prepaid Expenses, … 16645 Accumulated Depreciation, 19300 Credit Card Payments in Transit".
- Why it doesn't make sense now: jargon. An owner looking for "Software" scrolls past 20 accounting buckets first.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: rename the placeholder to "Search categories". For money out, list Expenses first (Revenue first for money in). Move balance-sheet accounts under "More…" and hide the codes.
- Covered by: none.

### LIVE-16: The transaction panel speaks ledger; "Receipts in Mercury" on a non-Mercury business
- Where: /transactions?entry=…. Code: `transactions/SplitEditor.tsx:59,116`, `transactions/MercuryReceipts.tsx:76`. Shot: `j3-14-txn-panel`.
- What the user sees: tabs "Transaction / Journal entry / Why"; "Splits — Ledger account: 59900 Uncategorized Cash… — Remaining 0.00 — Save splits"; and a "Receipts in Mercury" expander on a business that has never connected Mercury.
- Why it doesn't make sense now: jargon / leftover. There's no plain "Category" field. Recategorizing means editing a split.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation:
  - rename to "Category" with one picker, and put "Split across categories" behind a link;
  - hide "Journal entry" behind "Details";
  - show "Receipts in Mercury" only when Mercury is connected.
- Covered by: none.

### LIVE-17: The Amount column is cut off at 1280 px
- Where: /transactions. Code: `transactions/TransactionsScreen.tsx:489-494` (Tags gets `minmax(120px,0.7fr)` before Amount's 132 px). Shots: `j2-06-to-review`, `j3-13-transactions-this-year`.
- What the user sees: amounts clipped to "-2", "6", "11" at the right edge on a normal laptop width.
- Why it doesn't make sense now: wrong info. The most important number in the row is hidden unless you scroll sideways.
- Who it hurts / when: daily.
- Severity: confuses / slows.
- Recommendation: put Amount right after Description, and drop Tags (or collapse it) when no tags exist.
- Covered by: none.

### LIVE-18: The year-end checklist contradicts itself and Home
- Where: /taxes/year-end and Home. Code: `books-core/src/tax/year-end.ts:145-149`, `onboarding/GettingStartedCard.tsx:51`. Shots: `j4-02-year-end`, `j1-08-home-after-setup`.
- What the user sees:
  - "✓ Done — 1099 contractors complete — Every contractor who needs a 1099 has its details. 3 payees paid $2,000.00 or more not checked yet".
  - "$18,002.72 on 2 uncategorized accounts" alongside "$6,705.38 of money out this year isn't categorized yet" on the same page.
  - Home's Getting started says "Business details — Done", while Year end says "Business details complete ✗ To do — Missing: EIN, address".
- Why it doesn't make sense now: wrong info.
  - "Done" sits beside unchecked payees.
  - The two uncategorized totals measure different things (in + out vs out only) without saying so.
  - "Done" on Home means only that a name and tax form were given.
- Who it hurts / when: tax time.
- Severity: confuses / slows.
- Recommendation:
  - Mark 1099 "Needs a look" while any payee over the threshold is unchecked.
  - Label the uncategorized amount "18,002.72 in and out, not categorized".
  - Make Getting started's "Business details" require EIN and address, the same rule Year end uses.
- Covered by: none.

### LIVE-19: The app suggests giving "Uncategorized" a tax line
- Where: /taxes/summary and /taxes/year-end. Code: `taxes/TaxSummaryScreen.tsx:275`, `books-core/src/tax/year-end.ts:217-222`. Shots: `j2-08-tax-summary`, `j4-02-year-end`.
- What the user sees: under "Unmapped", "These ledgers have no tax line yet. Choose their lines in Tax mapping — 59900 Uncategorized Cash Outflow 4,286.11 — Map". Year end: "2 accounts with activity in 2026 have no tax line: 43600 Uncategorized Cash Inflow, 59900 Uncategorized Cash Outflow".
- Why it doesn't make sense now: wrong info. The right fix is to categorize those rows, not to map "Uncategorized" to a tax line. The year-end item also double-counts the "No uncategorized balance" item.
- Who it hurts / when: tax time.
- Severity: confuses / slows.
- Recommendation: exclude the Uncategorized accounts from "Unmapped". Link them to "Categorize 7 transactions" (Transactions → Uncategorized).
- Covered by: none.

### LIVE-20: Month close is buried in Settings, and the checklist links to the top of Settings
- Where: /settings. Code: `books-core/src/tax/year-end.ts:185,199` (`link: "/settings"`, no anchor). Shots: `j4-02-year-end`, `j4-03-month-close-section`.
- What the user sees: clicking "Books closed through Dec 31" (or "Business details complete") on Year end lands at the top of Settings. Month close is the 7th section down, below Business details, Tax money, Mercury, AI providers and Company.
- Why it doesn't make sense now: navigation. Closing the month is a monthly job, not a setting.
- Who it hurts / when: month end.
- Severity: confuses / slows.
- Recommendation: link to `/settings#month-close` and `#business`. Better, move "Close October" onto Home / Reconciliation when the month is ready.
- Covered by: Coach redesign ("Mark October done").

### LIVE-21: Two CPA download buttons; only one warns
- Where: /taxes/summary and /taxes/year-end. Code: `taxes/PackageDialog.tsx:79-85`. Shots: `j4-02-year-end`, `j4-17-after-cpa-click`.
- What the user sees: Year end shows "Download anyway (not ready)". Tax summary shows a plain "Download CPA package" for the same unready year. The zip's README then says "Year-end checklist: not ready".
- Why it doesn't make sense now: redundant / wrong info. The owner can send a "not ready" package without being told.
- Who it hurts / when: tax time.
- Severity: polish.
- Recommendation: merge into Year end, and have Tax summary link "Download CPA package (on Year end)". Or show the same readiness label in both places.
- Covered by: none.

### LIVE-22: The 404 page is a build placeholder
- Where: any unknown URL, e.g. /does-not-exist. Code: `screens/PlaceholderScreen.tsx:9`, `apps/books-local/src/routes.tsx:84`. Shot: `j6-17-404`.
- What the user sees: "Page not found is not built yet — This screen arrives in a later step of Plan 2."
- Why it doesn't make sense now: leftover.
- Who it hurts / when: rare (old bookmarks, typos).
- Severity: polish.
- Recommendation: rename to "Page not found — Go to Home".
- Covered by: none.

### LIVE-23: Settings shows a developer env var
- Where: Settings → Company. Code: `settings/SettingsScreen.tsx:18`. Shot: `j5-01-settings-full`.
- What the user sees: "Data folder — Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)".
- Why it doesn't make sense now: leftover / jargon.
- Who it hurts / when: rare.
- Severity: polish.
- Recommendation: show the real path with a "Show in Finder" button, or remove the row.
- Covered by: none.

### LIVE-24: Invoices is a dead end tied to the Mercury Books export
- Where: /invoices. Code: `invoices/InvoicesScreen.tsx:34,63`. Shot: `j6-11-invoices-empty`.
- What the user sees: "No invoices — Invoices from the Mercury Books export and from Mercury Invoicing appear here." There are no buttons.
- Why it doesn't make sense now: leftover / dead end. Mercury Books ends Dec 31. For anyone not on Mercury, this nav item can never do anything.
- Who it hurts / when: daily nav clutter. Rare use.
- Severity: polish.
- Recommendation: hide the nav item unless Mercury invoices exist (as is already done for "Mercury comparison").
- Covered by: Coach redesign (4-item nav).

### LIVE-25: The demo stays in the business switcher after "Exit demo mode"
- Where: header Company select. Code: `components/shell/CompanySwitcher.tsx:21-25`. Shot: `j3-01-import-chooser`.
- What the user sees: after exiting the demo, the Company dropdown lists "Kesh Test Studio LLC" and "Riverbend Studio (Demo)". A one-business owner now gets a switcher that wasn't there before.
- Why it doesn't make sense now: redundant. The demo already has its own entry under "Businesses → Open the demo business".
- Who it hurts / when: daily, after the first look at the demo.
- Severity: polish.
- Recommendation: remove demos from the select. Keep them only in the Businesses menu.
- Covered by: none.

### LIVE-26: Setup asks things twice and marks skipped steps "Done"
- Where: /onboarding/*. Code: `onboarding/StepDetails.tsx:11`, `onboarding/StepAccounts.tsx:78`. Shots: `j1-02-setup-dialog`, `j1-03-details-step`, `j1-04-accounts-step`, `j1-05-add-checking`, `j1-07-bring-in-data`.
- What the user sees:
  - Tax classification is asked in step 1 and again in step 2.
  - Step 2 says "Fill from Mercury appears once a Mercury token is saved (in the last step…)", which points to a later step.
  - After skipping Details, the left rail says "Details — Done".
  - Clicking the "Checking" tile opens a form that asks "Account type" again.
  - "Each one gets its own ledger."
  - Step 4 offers "Upload card statements" although no card account was added.
- Why it doesn't make sense now: redundant / jargon / wrong info.
- Who it hurts / when: first run.
- Severity: polish.
- Recommendation:
  - Drop tax classification from step 2.
  - Put "Connect Mercury" first, so it can fill Details.
  - Show "Skipped" for skipped steps.
  - Pre-select the tile's type.
  - Rename "ledger" to "its own list of transactions".
  - Show the card tile only when a card exists, or say "add a card first".
- Covered by: none.

### LIVE-27: "No closed periods" in the header from the first minute
- Where: every screen, including setup. Code: `components/shell/CompanySwitcher.tsx:66`. Shots: `j1-03-details-step`, `j1-08-home-after-setup`.
- What the user sees: "No closed periods" next to the business name.
- Why it doesn't make sense now: jargon. It's meaningless before the first month end, and stays on screen as permanent chrome.
- Who it hurts / when: first run, then daily.
- Severity: polish.
- Recommendation: remove it until a period is closed. Then show "Books closed through Jan 31".
- Covered by: none.

### LIVE-28: Home's cash and expense cards use unexplained terms and numbers that don't add up
- Where: Home. Code: `home/HomeScreen.tsx:29,177-178`. Shot: `j2-03-demo-home`.
- What the user sees:
  - "Cash coverage — Not burning" and "Monthly build +11,866.84".
  - "Uncategorized Cash Outflow 29.6%" listed as a top expense category.
  - "Money out 10,496.10" next to "Total expenses 14,468.55" in the demo. The gap is card spending, but nothing explains it.
- Why it doesn't make sense now: jargon / missing help.
- Who it hurts / when: daily.
- Severity: polish.
- Recommendation: rename to "Months of cash left: plenty" and "Saved this month". Show uncategorized as "Not yet categorized — 4,286.11 → Categorize". Add a one-line note: "Expenses include card spending not yet paid from the bank."
- Covered by: Coach redesign (Home), partly.

### LIVE-29: "How much tax should I set aside?" has no answer, and past due dates stay on Home
- Where: Home "Estimated tax dates" and Settings → Tax money. Code: `home/EstimatedTaxCard.tsx:44,94`, `settings/TaxMoneySection.tsx:133`. Shots: `j2-03-demo-home`, `j2-07-settings-tax-money`.
- What the user sees:
  - Four rows: "Apr 15, 2026 … No amount entered", "Jun 15, 2026 … No amount entered", "Sep 15, 2026 … No amount entered", "Next: Jan 15, 2027 … No amount entered".
  - Three paragraphs of disclaimers.
  - Settings: "Set-aside rate from your tax professional — Not set".
- Why it doesn't make sense now: missing help. The ICP's core question gets four "No amount entered" links and no number. Past dates take up the card.
- Who it hurts / when: tax time, and quarterly.
- Severity: confuses / slows.
- Recommendation: show only the next date. Add help: "Ask your CPA for a set-aside %; we'll show what to move each month," with one input on Home. Collapse the disclaimers into one line.
- Covered by: none.

### LIVE-30: The AI section shows unusable and never-checked options
- Where: Settings → AI providers. Code: `settings/ai/ProviderRow.tsx:12,20`, `settings/ai/TaskChoices.tsx:86`. Shot: `j5-01-settings-full`.
- What the user sees:
  - "Claude Code (your Claude subscription) — Not checked yet · Version 2.1.323" with "Use" disabled and a "Check again" button (it was never checked).
  - "Gemini CLI — Detected — not supported yet — Can't read files yet".
  - Then "Which provider does what: Default provider / Reading statements / Reading receipts / Suggesting categories", four selects.
- Why it doesn't make sense now: leftover / redundant.
  - "Check again" is the only way to enable "Use".
  - An unsupported provider is listed.
  - Four routing choices could default to whichever one provider is on.
- Who it hurts / when: first run.
- Severity: polish.
- Recommendation: rename "Check again" to "Check" (or check when "Use" is ticked). Hide unsupported providers. Hide "Which provider does what" until two providers are on.
- Covered by: none.

### LIVE-31: After posting, the import page goes stale, with no undo there
- Where: /import/:id after Post. Code: `imports/ReviewScreen.tsx:120`, `imports/ImportHistory.tsx:73`. Shots: `j3-10-after-post`, `j3-10b-posted-top`.
- What the user sees:
  - Right after posting: "Posted 17 — View these transactions". On revisit, that link is gone.
  - All 12 payee pickers stay on the page, greyed out.
  - Rows still say "Status: New".
  - Category cells mix "Meals (You)" and "Software and Subscriptions" for the same kind of manual pick.
  - Undo for the import exists only under Accounts → Import history.
- Why it doesn't make sense now: wrong info / navigation.
- Who it hurts / when: daily.
- Severity: polish.
- Recommendation: after Post, collapse to a summary ("17 added to Business Checking · View · Undo"). Show posted rows as "Added". Put Undo on this page.
- Covered by: none.

### LIVE-32: Import review row actions and counts are jargon
- Where: /import/:id. Code: `imports/RowsTable.tsx:16-17,144-147`, `imports/TieOutPanel.tsx:118`. Shot: `j3-04-after-upload`.
- What the user sees:
  - "Tie-out".
  - Per row: "Edit / Exclude / Skip".
  - "17 rows to post · 0 duplicates · 0 possible duplicates · 0 held".
  - The button "Post 17 transactions".
- Why it doesn't make sense now: jargon. "Exclude" and "Skip" look identical to an owner. "Post" and "held" are bookkeeping words.
- Who it hurts / when: daily.
- Severity: polish.
- Recommendation: rename to "Balance check", "Add 17 transactions" and "Don't import". Merge Exclude and Skip into one, with a tooltip. Show only the counts that are non-zero.
- Covered by: none.

### LIVE-33: Saving categories offers a rule for one payee only, and no Undo
- Where: /transactions toast. Code: `transactions/ruleOffer.ts:10`, `transactions/TransactionsScreen.tsx:289`. Shot: `j3-17-after-save`.
- What the user sees: "DONE 3 categories saved — Create a rule for 'Fernhill Florist Web Order' → Advertising". There's no Undo, and no rule offer for the other two.
- Why it doesn't make sense now: missing help. The J3 "undo one categorization" step had no undo at all, so the owner has to remember the old category and pick it again.
- Who it hurts / when: daily.
- Severity: polish.
- Recommendation: add "Undo" to the toast. Offer "Create rules for these 3 payees".
- Covered by: Coach redesign (Undo toast).

### LIVE-34: Import asks "Which account?" when there is only one
- Where: /import. Code: `imports/ImportChooser.tsx:62`. Shot: `j3-02-bank-upload`.
- What the user sees: "Which account? ○ Business Checking ••1234 / Add an account". You must pick the only option before the file picker appears.
- Why it doesn't make sense now: redundant. One extra click on every import.
- Who it hurts / when: monthly.
- Severity: polish.
- Recommendation: default it. Pre-select when there's exactly one account of that kind, and show the file picker right away.
- Covered by: none.

### LIVE-35: Narrow windows: the sidebar never collapses and text overlaps
- Where: all screens at 390 px. Shots: `j1-09-home-after-setup-390`, `n-01-transactions-390`.
- What the user sees: the 230 px nav takes half the width. "Business details" overlaps "Done" in Getting started. Transactions shows only the Date column.
- Why it doesn't make sense now: navigation. The server binds 127.0.0.1, so this is a narrow desktop window or split screen, not a phone.
- Who it hurts / when: rare.
- Severity: polish.
- Recommendation: collapse the nav to icons under ~900 px.
- Covered by: Coach redesign (phone home), partly.

---

## Things that work well
- **The Mercury token dialog** (`j5-03`): five numbered steps, "Read Only", what the token looks like, and why it's safe. That's the model for every setup step.
- **Closed-period handling on a row** (`j6-08`): "This period is closed (books closed through Jan 31, 2026)" with one action button, and the only change left open is tags ("Closed period: only tags can change"). It's clear, but it leads to the debit/credit dialog in LIVE-6.
- **The Close books dialog** (`j4-05`, `j4-13`): each blocker has a count and a direct link ("Review transactions", "View cleanup tasks"), and a non-blocking item says "Doesn't block closing". Keep the shape, and add the opening-balance check from LIVE-1.
- **Safety nets:**
  - Leaving with staged edits asks "Discard 2 unsaved changes?".
  - A .txt upload fails with "Only CSV and PDF statements can be imported here".
  - A re-uploaded file is recognised ("You uploaded this file on Nov 25, 2026").
  - EIN validation is inline ("EIN must be 9 digits, written NN-NNNNNNN").
- **The CPA package** (`kesh-test-studio-llc-2026-cpa-package.zip`): a plain README with the checklist state, masked tax IDs, and a file list a CPA can follow.
- **Bulk "Mark reviewed"** with select-all, done in 3 clicks for a month.
