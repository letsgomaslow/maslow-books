# HELP review: words, help and navigation

1. There is no help layer anywhere: no glossary, no "what is this?", no help link; the only help is a keyboard-shortcut dialog on Transactions. Most screens drop an owner who doesn't know bookkeeping straight into jargon.
2. The nav is a 17-item bookkeeper's list in Mercury's order (Journal entries, General ledger, Trial balance, Chart of accounts), not an owner's "where do I stand / what needs me / send to my CPA". The CPA package is buried under Taxes > Year end.
3. User-visible jargon (ledger, clearing, staged, mirror, sign, prior-period, 5-digit codes) and internal error text ("Entry lines sum to 4200 cents, expected 0", ISO dates, ids, env-var names) reach the owner unexplained. "Account" means three different things.

All paths are under `/Users/kesh/Documents/CodeVault/maslow-books`. UI = `packages/books-ui/src`.

---

### HELP-1: No glossary, "what is this?" or help link anywhere
- Where: whole app — shell `UI/components/shell/AppShell.tsx:79-91` (sidebar has Settings as the last item, no Help); only "help" in the app is `UI/screens/transactions/TransactionsScreen.tsx:151` (keyboard shortcuts `?`)
- What the user sees: nothing. No Help item, no "?" beside terms, no glossary, no first-time hints on any screen except Home's "Getting started" checklist.
- Why it doesn't make sense now: missing help — the brief's goal is "all the information and additional help and guidance". The ICP meets Reconciliation, Cleanup tasks, Month close, Prior-period corrections and Tax mapping with zero explanation of what they are for or when to use them.
- Who it hurts / when: first run, month end, tax time
- Severity: confuses / slows
- Recommendation: add a "Help" item at the bottom of the nav opening one page: a short "Words we use" glossary (see HELP-9 for the term list) plus a "What do I do each month?" 4-step list (Sync, review transactions, clear Needs attention, close the month / send to CPA). Also add one-line `PageHeader` subtitles (a `meta`-style line already exists) on Reconciliation, Cleanup tasks, Rules, Chart of accounts, Journal entries, Year end, e.g. Reconciliation: "Check each month against your bank statement so your CPA can trust the numbers."
- Covered by: Coach redesign (partly; confirm it includes a glossary)

### HELP-2: Nav is organised by bookkeeping feature, not by owner question; 17 items, no grouping
- Where: left nav — `UI/components/shell/nav.ts:18-63`
- What the user sees: "Home, Transactions, Mercury comparison, Accounts, Reconciliation, Import, Receipts, Cleanup tasks, Journal entries, Invoices, Reports (6 subitems), Taxes (4 subitems), Chart of accounts, Rules, Settings". The comment says "in Mercury's order".
- Why it doesn't make sense now: navigation — the order is inherited from Mercury Books, which the owner is leaving. Day-to-day items (Transactions, Receipts, Cleanup tasks, Reconciliation) are mixed with set-once ones (Accounts, Chart of accounts, Rules) and accountant-only ones (Journal entries, Trial balance, General ledger). Nothing says "send to CPA". Reports has 6 children, 3 of which (General ledger, Trial balance, Prior-period corrections) are bookkeeper screens.
- Who it hurts / when: daily, tax time
- Severity: confuses / slows
- Recommendation: regroup into 4 labelled blocks: **Today** (Home, Transactions, Receipts, Invoices); **Month end** (Reconciliation, Fix-ups [was Cleanup tasks], Close the month); **Reports & taxes** (Profit & loss, Balance sheet, Cash flow, Taxes, "Send to my CPA" linking to Year end); **Setup** (Accounts, Categories, Rules, Settings). Tuck Journal entries, General ledger, Trial balance, Prior-period corrections under a collapsed "For your accountant" group. Move "Import" under Transactions as an "Add transactions" button (HELP-3).
- Covered by: Coach redesign (likely); confirm

### HELP-3: Three places to "bring things in": Import, Receipts upload, Accounts > Import history, plus sync
- Where: nav "Import" (`nav.ts:29`) vs "Receipts" (`nav.ts:30`); `UI/screens/imports/ImportChooser.tsx:38-42` lists "Receipts (photos or PDFs)" inside Import; `UI/screens/accounts/AccountsScreen.tsx:56,103-106` ("Import history" is reachable only from a row on Accounts)
- What the user sees: Import chooser: "What are you bringing in? Bank account statement / Credit card statement / Receipts (photos or PDFs)"; Receipts screen has its own "upload" button (`ReceiptsScreen.tsx:55`) pointing to `/receipts/upload`.
- Why it doesn't make sense now: redundant + navigation — receipts can be added from two screens that look unrelated; past imports (to undo one) live on a third screen with no nav entry; `/receipts/upload` and `/import/:batchId` have no nav item (fine as sub-pages, but the way back is only a Back link).
- Who it hurts / when: daily, first run
- Severity: confuses / slows
- Recommendation: one "Add transactions or receipts" entry. Show "Past imports" on the Import page itself (list all accounts, with Undo), not only per account on Accounts.
- Covered by: none (one-button Sync covers only Mercury)

### HELP-4: 404 page says "Page not found is not built yet — arrives in a later step of Plan 2"
- Where: any unknown URL — `apps/books-local/src/routes.tsx:84`, `UI/screens/PlaceholderScreen.tsx:9`
- What the user sees: "Page not found" heading, then "Page not found is not built yet" and "This screen arrives in a later step of Plan 2."
- Why it doesn't make sense now: wrong info / leftover — an internal build placeholder reused as the 404; nonsense sentence, mentions "Plan 2", no link home.
- Who it hurts / when: rare (mistyped URL, stale bookmark)
- Severity: polish (but embarrassing)
- Recommendation: replace with "We can't find that page" + a "Back to Home" button; delete PlaceholderScreen if no other user.
- Covered by: none

### HELP-5: Raw "ledger" / "ledger account" / "sort code" / 5-digit codes shown as the main label for a category
- Where: pickers everywhere — `UI/components/LedgerPicker.tsx:56` (`ledgerLabel` = `${sortCode} ${name}`); `UI/screens/chart/ChartOfAccountsScreen.tsx:93,151`; `UI/screens/reports/TrialBalanceScreen.tsx:123`; column "Ledger account" in `UI/screens/transactions/EntryPanel.tsx:335,390`, `SplitEditor.tsx:61,213-219`, `invoices/InvoicePanel.tsx:151`, `invoices/MatchDialog.tsx:158,184`, `tasks/CorrectionDialog.tsx:212`, `journal/JournalEntryForm.tsx:137`, `reports/GeneralLedgerScreen.tsx:26,171`
- What the user sees: picker rows like "19300 Clearing"; headings "Ledger account"; placeholders "Choose ledger account", "Choose the correct ledger", "Pick a revenue ledger below", "Revenue ledger for lines without one", "No ledger yet"; onboarding "Each one gets its own ledger."
- Why it doesn't make sense now: jargon + inconsistency — the same thing is "Category" on the Transactions filter and Home ("Top categories", "Uncategorized balance", placeholder "Any category"), "Ledger account" in panels, "Account" on the Chart of accounts screen ("Add account", "No accounts of this type"), and "Ledger" in errors. The owner cannot tell they are one thing. The numbers (19300, 21000) mean nothing to them.
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: rename to **"Category"** everywhere the owner picks one (columns, placeholders, dialogs: "Choose a category", "Revenue category for lines without one"); nav "Chart of accounts" becomes "Categories" with subtitle "The list of categories your CPA sees on your reports"; hide the sort code from pickers (show it only as small grey text on the Chart/Trial balance/General ledger screens). Reserve "Account" for bank/card accounts only.
- Covered by: Coach redesign (maybe); none for the rename

### HELP-6: "Account" means three things (bank account, ledger account, Chart of accounts)
- Where: nav "Accounts" (`nav.ts:27`) = bank/card accounts; nav "Chart of accounts" (`nav.ts:60`); `UI/screens/chart/LedgerForm.tsx:103` toast "Account saved"/"Account added"; `ArchiveLedgerButton.tsx:50` "Only accounts with a zero balance… can be archived"; Transactions filter "Account" (`TransactionsFilters.tsx:218`) vs "Category" (`:442`)
- What the user sees: "Add account" on the Accounts page (adds a bank) and "Add account" on Chart of accounts (adds a category).
- Why it doesn't make sense now: jargon / inconsistency — two buttons with the same name do different things.
- Who it hurts / when: first run, setup
- Severity: confuses / slows
- Recommendation: Accounts -> "Bank & card accounts" (button "Add bank or card account"); Chart of accounts -> "Categories" (button "Add category"). Fixes the toasts too.
- Covered by: none

### HELP-7: Cleanup task kinds are shown with internal/bookkeeping titles
- Where: Cleanup tasks groups — `UI/screens/tasks/taskCopy.ts:11-43`; nav name "Cleanup tasks" vs Home "Open cleanup tasks" vs nav badge "N open" (`AppShell.tsx:169`); toast `TasksScreen.tsx:96`
- What the user sees: group titles "Card payments posted to the card liability", "Clearing balances not zero", "Debt with no recorded borrowing", "Equity categorized automatically", "Mercury changed a transaction after it was booked", "Mercury statement doesn't match the books"; explanations "Transfers between your accounts should net to zero; this account has an unmatched balance." and "equity entries need a human decision"; toast "Re-checked: 3 new, 1 auto-resolved, 0 reopened"; empty state "No open tasks" with no next step; unknown kind falls back to the raw id (`taskCopy.ts:46`).
- Why it doesn't make sense now: jargon + missing help — nothing says what to do, why it matters, or whether it's urgent. "Equity", "liability", "clearing", "booked", "posted", "reopened" are accountant words. Group titles describe the detector, not the owner's action.
- Who it hurts / when: month end
- Severity: confuses / slows
- Recommendation: rewrite as "what happened / what to do" pairs, e.g. "Money moved between your own accounts isn't matched up" ("Pick the other side of the transfer"); "A card payment is filed as a debt, not a payment" ("Mark it as a card payment"); "Owner money in or out needs your OK" (replaces equity). Rename screen "Fix-ups" or "To fix" consistently (nav, Home, badge, toast). Empty state: "Nothing to fix. We re-check after every sync." Toast: "Checked: 3 new problems found, 1 fixed automatically."
- Covered by: Coach redesign (probable); not by Sync

### HELP-8: Sync/Mercury words leaked into the UI: "staged", "batch", "sign", "mirror", "Pull", "held"
- Where: `UI/screens/settings/mercury/syncText.ts:3-14,52,64`; `UI/screens/home/HomeScreen.tsx:114`; `UI/screens/imports/ImportHistory.tsx:14`, `ReviewScreen.tsx:257`; `UI/screens/reconciliation/MercuryStatements.tsx:86-142,180`; `UI/components/shell/AppShell.tsx:15`; `UI/components/shell/CompanySwitcher.tsx:13`; `UI/screens/imports/HeldRows.tsx:64`
- What the user sees: "Paused: card sign", "Waiting for first statement check: review 12 staged", "Sync needs review — see Settings", "Mercury batches to review", "Check signs", "Sign couldn't be confirmed", "Mercury mirror — read-only copy for comparison", "Mercury sync" import name, "Waiting for your choice" (held).
- Why it doesn't make sense now: jargon — "sign" (positive/negative direction of card amounts), "staged", "batch", "mirror" are implementation terms. The sync-redesign and review-link fix cover the buttons and "In review" rename but not necessarily every phrase here.
- Who it hurts / when: first run, weekly
- Severity: confuses / slows
- Recommendation: "staged" -> "waiting for your OK"; "batch" -> "group of new transactions"; "card sign" -> "we can't tell if charges are positive or negative on this card; pick one"; "Mercury mirror" -> "Mercury Books copy (view only)". Make sure the one-button Sync copy audit covers these strings.
- Covered by: one-button Sync (mostly), review-link fix (the "In review" label only)

### HELP-9: Unexplained accountant terms outside the nav (term list for the glossary)
- Where / what the user sees (exact text, file:line):
  - "Journal entry" tab and "Edit journal entry", "Journal entry posted" — `transactions/EntryPanel.tsx:106`, `journal/JournalEntryForm.tsx:86`, `journal/EntryDetailPanel.tsx:50`
  - "Prior-period correction", "Scheduled accrual" — `journal/EntryDetailPanel.tsx:23-26`; nav "Prior-period corrections" `nav.ts:45`; "Post correcting entry" `TransactionsScreen.tsx:36`
  - "Trial balance", "Check: Assets − (Liabilities + Equity)" — `reports/model.ts:143`
  - "Accounting basis: Cash" — `settings/SettingsScreen.tsx:79` (read-only, unexplained)
  - "Opening balance" — `accounts/AccountForm.tsx:144`, `chart/fields.tsx:114`
  - "Books closed through", "Close books through…", "Locked: this account has activity in a closed period" — `SettingsScreen.tsx:81,132`, `chart/LedgerForm.tsx:22`
  - "Taxes filed through" — `SettingsScreen.tsx:93`
  - "Tax money", "Tax mapping", "TIN", "W-9", "Reportable", "Excluded" — `settings/TaxMoneySection.tsx:71`, `nav.ts:55`, `taxes/ContractorsScreen.tsx:94`
  - "Net margin", "Expense ratio", "Cash coverage: 4 months", "Monthly build", "Not burning" — `home/HomeScreen.tsx:26-29,175-178,204-205`
  - "Uncategorized balance" (a dollar sum) and "53 unreconciled months" — `HomeScreen.tsx:119,139`
  - "Booking this row with the opposite sign…" — `reconciliation/reconcileText.ts:47`
  - "Transfer", "tie out / doesn't tie out", "Beginning balance", "Post anyway", "Skip", "possible duplicate", "Acknowledge the skipped lines" — `imports/ReviewScreen.tsx:29-34`, `RowsTable.tsx:29`, `TieOutPanel.tsx`
- Why it doesn't make sense now: jargon / missing help.
- Who it hurts / when: first run, month end, tax time
- Severity: confuses / slows
- Recommendation: give each a one-line plain explanation via a small "(what's this?)" popover (reuse `Dialog`/tooltip) fed from one `glossary.ts`, and rename where a plain word exists: "Journal entry" -> "Accounting detail"; "Post correcting entry" -> "Fix this in the current month"; "Prior-period correction" -> "Fix to a closed month"; "Cash coverage" -> "Months of cash left (at current spending)"; "Monthly build" -> "Cash change per month"; "Not burning" -> "Not losing cash"; "Net margin" -> "Profit margin"; "Expense ratio" -> "Expenses as % of revenue"; "tie out" -> "matches your statement"; "Accounting basis: Cash" -> "Cash (you count money when it moves)". Unreconciled card: "53 unreconciled months" should read "53 months not yet checked against bank statements" (see HELP-12 for the number itself).
- Covered by: Coach redesign (some)

### HELP-10: Error messages that expose internals or give no next step
- Where: `apps/books-local/server/errors.ts` and the core throw sites; rendered as `Could not X: ${error.message}` in dozens of screens (e.g. `HomeScreen.tsx:56`, `TasksScreen.tsx:61`, `JournalEntriesScreen.tsx:90`)
- What the user sees (exact):
  - `errors.ts:310` "Internal server error" for any 500, and `client.ts:198` "Request failed (500 Internal Server Error)" — no "what now", no way to report it.
  - `errors.ts:254` "Invalid request" for any bad field set (shown with only the first issue, if at all).
  - `errors.ts:320` "No route for GET /api/..." (raw method and path).
  - `ledger/entry-validation.ts:29` "Entry lines sum to 4200 cents, expected 0" (should be "The entry doesn't balance: debits and credits differ by $42.00").
  - `entry-validation.ts:39` "2026-05-01 is on or before close date 2026-06-30" — ISO dates, no hint that the fix is to date it after the close date or reopen the month.
  - `entry-validation.ts:50` "One or more ledgers do not exist in this company".
  - `ledger/chart-edit.ts:26` "A ledger with code 19300 already exists"; `:90-104` "Ledger X is required and cannot be archived", "has ledgers nested under it", "has a non-zero balance" (no what-to-do).
  - Not-found messages with ids: "Receipt 8f3a… not found", "Payment <id> not found", "Journal entry <id> not found", "Rule <id> not found" (`receipts/match.ts:135`, `invoices/match.ts:266`, `ledger/edit.ts:50`, `rules/rules.ts:116`).
  - `ledger/company-state.ts:27` "Company <id> is the read-only Mercury mirror" (the UI version `errors.ts:216` does re-word it for the owner, but the id version leaks from other call sites).
  - `mercury/token.ts:143` "No MERCURY_API_TOKEN was found in maslow-books/.env.local" — an env-var name and a repo path.
  - `SettingsScreen.tsx:18` "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)".
  - `import/undo.ts:41` "Import batch <id> is <status>, not posted"; `import/held.ts:70` "Import batch <id> is <status>".
  - `ReviewScreen.tsx:29-34` gate codes in words but terse: "The statement doesn't tie out yet.", "Another import has taken a transfer's other side: review the transfers."
  - Task toast "Re-checked: 3 new, 1 auto-resolved, 0 reopened" (HELP-7).
  - Several good ones already say what to do ("Add a Mercury token first", "Choose the business's tax classification in Settings first", "Detach the receipt before dismissing it"); the above are the exceptions.
- Why it doesn't make sense now: jargon + dead end — a non-bookkeeper cannot act on these; ids and env-var names mean nothing.
- Who it hurts / when: weekly, whenever something goes wrong
- Severity: confuses / slows
- Recommendation: (a) extend the server's G21 pattern (owner-word table) to `EntryValidationError`, `LedgerEditError`, `ImportBatchError` and `NotFoundError` (generic "That item is no longer there. Reload the page."); (b) for 500s: "Something went wrong on our side. Try again; if it keeps happening, save a copy of your books (Settings) and contact support" with the error id logged; (c) show money in dollars and dates in long form, always with the fix ("Choose a date after June 30, or reopen the month in Settings > Month close"); (d) replace the env-var and `.data` text with "Your data is stored on this computer" plus a "Show location" link if needed.
- Covered by: none

### HELP-11: Empty states mostly say what is missing but not what to do (or are bare)
- Where / what the user sees:
  - Transactions: "No transactions match these filters" even when there are none at all and no filters (`TransactionsScreen.tsx:186`) — new owner sees a filter message on a blank books screen, no "Import a statement / Connect Mercury" action.
  - Journal entries: "No journal entries in this period" (no description, `JournalEntriesScreen.tsx:94`).
  - Receipts: bare title only (`ReceiptsScreen.tsx:23`).
  - Cleanup tasks: "No open tasks" (`TasksScreen.tsx:64`); card payments: "No open card payments" (`CardPaymentsScreen.tsx:155`).
  - Invoices: "No invoices" / "Invoices from the Mercury Books export and from Mercury Invoicing appear here." (`InvoicesScreen.tsx:61`) — mentions a migration-only source; no way to create one (is there an invoice-creating feature? none surfaced).
  - Rules: "No rules yet — A rule categorizes matching transactions as they are imported." — no "Create a rule" action (`RulesScreen.tsx:218`).
  - Prior-period corrections: good explanation, no action (fine).
  - Chart of accounts: "No accounts of this type" (`ChartOfAccountsScreen.tsx:50`).
  - Home before any data: cards show "No expenses in this period" etc.; the Getting-started checklist does guide.
- Why it doesn't make sense now: dead end / missing help.
- Who it hurts / when: first run
- Severity: confuses / slows
- Recommendation: for each, one sentence "why" + one button: Transactions (no data at all): "Nothing here yet. Bring in your bank transactions" [Import a statement] [Connect Mercury]. Receipts: "Drop receipts here; we match them to transactions" [Upload receipts]. Tasks: "Nothing to fix. We check again after every sync." Rules: "Rules sort repeat transactions for you" [Create a rule]. Tell the two empty cases apart (no data vs filters hide everything + "Clear filters").
- Covered by: Coach redesign (partly)

### HELP-12: Home "Needs attention" mixes counts with unlabelled units and a bookkeeping measure
- Where: Home — `UI/screens/home/HomeScreen.tsx:121-160`
- What the user sees: rows "Transactions to review 14", "Open cleanup tasks 3", "Uncategorized balance $12,430.00", "Reconciliation 53 unreconciled months", "Mercury sync …", "Mercury batches to review 2".
- Why it doesn't make sense now: wrong/confusing info — mixes a dollar balance with counts; "53 unreconciled months" for a new import of history is a number the owner cannot act on in any reasonable time and will teach them to ignore the card; no ordering by importance or hint of the very next click; "Uncategorized balance" sum has no meaning to an owner ("how much money is sitting in questions"). No "Send to CPA" status anywhere on Home.
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: one ordered "Needs you" list with a single sentence per item ("14 transactions need a category", "3 problems to fix", "Check June against your bank statement"), counting only reconcilable months from the last reconciled one; drop the dollar balance (or label "$12,430 not sorted into categories yet"); add a last row "Ready for your CPA? You're N steps away" linking to Year end. Home's Cash headline "Net cash flow" is fine; add "Profit this month" next to it, since "where do I stand?" is currently answered only through Revenue and Expenses cards.
- Covered by: one-button Sync (the "Needs you" list part), Coach redesign

### HELP-13: "Send to my CPA" is hidden under Taxes > Year end
- Where: nav Taxes > "Year end" (`nav.ts:57`); download in `taxes/PackageDialog.tsx:85` ("Download CPA package", "Download anyway (not ready)"); copy `PackageDialog.tsx:13`
- What the user sees: the owner's main end goal is behind "Taxes" -> "Year end" -> a dialog. The nav calls it "Year end" while the file is "CPA package".
- Why it doesn't make sense now: navigation — the thing the owner wants ("Get ready for my CPA") has no name in the nav; "Tax summary", "Tax mapping", "1099 contractors", "Year end" are 4 screens with overlapping purposes; Tax mapping is a one-off setup (maps categories to tax-form lines) that looks like daily work.
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: rename "Year end" -> "Send to my CPA" and show it at the top level (also from Home); move "Tax mapping" into Settings > Taxes or behind a "Review tax lines" link from Tax summary where it already links (`TaxSummaryScreen.tsx:275-276`).
- Covered by: none

### HELP-14: Mercury-migration-only items still prominent
- Where: nav "Mercury comparison" (`nav.ts:21-26`) and `transactions/MercuryComparisonScreen.tsx` (e.g. "We agree with Mercury Books on 94% of 1,200 transactions", "Mercury Books has ended; the comparison is final.", "Mercury Books didn't answer (404). The comparison stays paused."); `InvoicesScreen.tsx:63` "Invoices from the Mercury Books export"; `CompanySwitcher.tsx:13` "(Mercury mirror, read-only)"; "Mercury mirror" banner `AppShell.tsx:15`; Settings "Fill from Mercury", "Mercury connection" etc.
- Why it doesn't make sense now: leftover — the comparison expires 2026-12-31; a future customer never had Mercury Books. The page shows HTTP codes (404/403) to an owner.
- Who it hurts / when: now through Dec 31; then every new customer
- Severity: confuses / slows (until the cutoff), polish after
- Recommendation: keep it only while Mercury Books is live; show it nowhere for businesses without a mirror (already conditional); after 2026-12-31 auto-hide (or move to Settings > Old data). Replace "(404)" / "(403)" with "Mercury Books isn't responding. Try again later." Rephrase to "Mercury Books copy (view only)".
- Covered by: none (partially one-button Sync)

### HELP-15: Onboarding and Getting-started cards disagree on names and miss the main goal
- Where: `onboarding/StepAccounts.tsx:78` ("Each one gets its own ledger"), `GettingStartedCard.tsx:49-63`, nav `/onboarding` reachable only from "Finish setting up <name>" link (`GettingStartedCard.tsx:100`)
- What the user sees: checklist: "Business details, Accounts added, First statement imported, Transactions reviewed, Rules created" and per-item "Not yet" / "Done"; link "Finish setting up Acme" appears only if onboarding wasn't finished; the checklist dismisses forever with no way back (localStorage, `GettingStartedCard.tsx:7-24`).
- Why it doesn't make sense now: missing help — checklist ends at "Rules created" (an optional extra), not at "first month reconciled / ready for your CPA"; "Rules" are explained nowhere before this; "ledger" in lead copy (HELP-5). After dismiss, no help to rediscover the steps.
- Who it hurts / when: first run
- Severity: polish
- Recommendation: final steps "Check your first month against a statement" and "Send your CPA package"; make "Rules created" optional/labelled "Automate the repeat ones (optional)"; drop "ledger" from the lead; keep a "Setup guide" link in the Help page (HELP-1).
- Covered by: Coach redesign

### HELP-16: Transactions "Review" status and bulk concepts unexplained
- Where: `transactions/TransactionsFilters.tsx:202-211` ("Review: Reviewed / Unreviewed"), shortcuts `TransactionsScreen.tsx:830` ("Mark reviewed / to review")
- What the user sees: a filter called "Review"; Home says "Transactions to review 14".
- Why it doesn't make sense now: missing help — what "reviewed" means (I've confirmed the category is right) and why it matters (CPA trust) is never said; new owner may ignore 1,000 "unreviewed" rows.
- Who it hurts / when: first run, daily
- Severity: confuses / slows
- Recommendation: one subtitle under the Transactions heading: "Check each new transaction's category, then mark it Reviewed. Reviewed means you've confirmed it." Keep the shortcuts dialog; add a visible "?" button label "Tips".
- Covered by: Coach redesign (likely)

---

## Things that work well
- Server owner-word tables for card-payment and tag errors (`errors.ts:167-213`, "ruling G21") are the model to copy for the other error classes; messages like "Choose the business's tax classification in Settings first" give a next step.
- Onboarding (`StepBusiness`, `StepBringData`) has plain, jargon-light copy ("Three things to start the books", "Everything you bring in waits for your review") and keeps a bare shell with one way forward.
- Home's "Needs attention" rows are all links into the screen where the work happens, and the getting-started checklist links each unfinished step.
- The reconciliation text (`reconcileText.ts`) is mostly plain and honest about evidence ("Too few shared transactions to decide"); the task kind explanations for uncategorized and Mercury changes are readable.
- Prior-period corrections' empty state is a good model (explains when the screen fills). Status labels are text, not colour alone; period is kept across nav.

**Finding count:** 16 total — blocks a task: 0; confuses / slows: 14; polish: 2 (HELP-4 and HELP-15).
