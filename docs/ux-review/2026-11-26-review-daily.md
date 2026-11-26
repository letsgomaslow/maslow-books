# DAY: everyday-use review (Home, Transactions, Cleanup tasks, Rules, Receipts, Tags, Journal)

1. The weekly loop is mostly sound: Home links each attention item to a filtered list, and Transactions has real filters, bulk actions and XLSX export. The weakest part is Cleanup tasks: four of its seven kinds end in "Open → General ledger" with no fix, and its words are accounting jargon.
2. Home's "Needs attention" shows three overlapping counters (to review, cleanup tasks, uncategorized) and never says "all clear". Transactions shows two statuses per row (review state and a categorization badge) with nothing explaining either.
3. Mercury-Books-migration leftovers sit in daily use: the "Mercury comparison" nav item, three Mercury-only task kinds, and a Card payment worksheet. All expire or lose purpose on 2026-12-31.

Findings: 20 total. Blocks a task: 1. Confuses / slows: 15. Polish: 4.

---

### DAY-1: Three of the seven task kinds end at "Open", a read-only report, with no way to fix them
- Where: Cleanup tasks (`/cleanup-tasks`): `screens/tasks/TasksScreen.tsx:214-224` (`taskActions`) and `:283-289` (the ledger branch of `act`)
- What the user sees: a row for "Clearing balances not zero", "Debt with no recorded borrowing", or "Mercury statement doesn't match the books". Its buttons are "Open", "Dismiss" and "Mark resolved".
- Why it doesn't make sense now: dead end. A task with no entry (balance tasks, `journalEntryId === null`) only gets "Open", and that navigates to `/reports/general-ledger?ledger=…`, a report with no fix control. The user is left to work out the fix alone: record the missing loan origination, match the transfer, or reconcile the statement month. "Mark resolved" is the only action that clears it, and the user can click it without fixing anything.
- Who it hurts / when: month end, tax time
- Severity: blocks a task
- Recommendation: give each kind a real next step.
  - `mercuryStatementMismatch`: open `/reconciliation` for that account and month.
  - `debtWithoutOrigination`: open a pre-filled "New journal entry" for the loan.
  - `clearingBalanceNonZero`: open the transfer-matching view, or the Transactions rows posted to that ledger.
  - Relabel "Open" to say where it goes, e.g. "View ledger lines".
  - Add a one-line "How to fix" under each group explanation.
- Covered by: none

### DAY-2: The statement-mismatch and Mercury-change tasks hide the numbers that make them actionable
- Where: Cleanup tasks rows: `screens/tasks/TasksScreen.tsx:184-197` (`TaskRow`), `screens/tasks/taskCopy.ts:55-71` (`taskFacts`)
- What the user sees:
  - A mismatch row with just an account name and a date, an empty Amount cell, and "Open".
  - A "Mercury changed a transaction after it was booked" row showing only the description and amount, then "Apply Mercury's change".
- Why it doesn't make sense now: missing help. `TaskFacts` reads only `amountCents` and `mercuryId`.
  - The mismatch detail (`mercuryCents`, `booksCents`, `endDate`, detectors.ts mismatch detail) is never shown, so the user can't see how far off the books are.
  - The change detail (`detail.changes`, `review.summary`) is also never shown. The user is asked to "Apply Mercury's change" without being told what the change is. The server title carries the summary, but the UI shows `entryDescription` instead (`taskLabel`).
- Who it hurts / when: weekly
- Severity: confuses / slows
- Recommendation: add a "What's wrong" cell. Examples: "Mercury says 12,400.00, books say 12,150.00 (250.00 off) on Mar 31" and "Mercury: amount 45.00 → 54.00". Render `detail.changes` and `mercuryCents`/`booksCents`.
- Covered by: none

### DAY-3: Task wording is accounting jargon
- Where: Cleanup tasks: `screens/tasks/taskCopy.ts:12-42`
- What the user sees:
  - "Card payments posted to the card liability: A payment from a bank account was recorded straight to the card's liability instead of as a transfer."
  - "Clearing balances not zero: Transfers between your accounts should net to zero; this account has an unmatched balance."
  - "Debt with no recorded borrowing: Repayments were recorded against a loan whose original borrowing was never recorded."
  - "Equity categorized automatically: Mercury's automation categorized this as owner equity; equity entries need a human decision."
- Why it doesn't make sense now: jargon. "Liability", "clearing", "net to zero", "origination" and "owner equity" mean nothing to the ICP. The sentences state the problem but never say what to do or why it matters.
- Who it hurts / when: first run, month end
- Severity: confuses / slows
- Recommendation: rewrite each as problem, then fix.
  - "Money you moved between your own accounts doesn't add up. Check each transfer has both sides." for clearing balances not zero.
  - "You've made loan payments, but the loan itself isn't in your books. Add the loan." for debt with no recorded borrowing.
  - "A deposit from you or to you was auto-labeled as owner money (a contribution or draw). Confirm it is." for equity categorized automatically.
  - "This card payment isn't linked to a card. Choose which card." for card payments posted to the card liability.
- Covered by: none

### DAY-4: "Dismiss" and "Mark resolved" sit side by side and the difference is never explained
- Where: Cleanup tasks row actions: `screens/tasks/TasksScreen.tsx:199-208, 222`. Tabs "Open / Resolved / Dismissed": `:21-25`.
- What the user sees: two ghost buttons, "Dismiss" and "Mark resolved", on every open row. Two separate tabs hold them afterwards.
- Why it doesn't make sense now: redundant and missing help. Both buttons remove the task from the Open list. Nothing says which one means "I fixed it" and which means "I'm leaving this wrong on purpose". Two history tabs for a to-do list is extra weight. Auto-resolved tasks also land in "Resolved" alongside the user's own, with no label.
- Who it hurts / when: weekly
- Severity: confuses / slows
- Recommendation: keep one verb, "Dismiss". For a user-set resolve, ask "Not an issue / I've handled it" once. Fold Resolved and Dismissed into one "Done" tab.
- Covered by: none

### DAY-5: Uncategorized work is counted three times on Home and then again as tasks
- Where: Home "Needs attention": `screens/home/HomeScreen.tsx:131-143`. Detector: `packages/books-core/src/cleanup/detectors.ts:98-120` (`uncategorizedBalance`).
- What the user sees: "Transactions to review 12", "Open cleanup tasks 9", "Uncategorized balance 4,310.00".
- Why it doesn't make sense now: redundant, and the numbers contradict. Every uncategorized entry becomes both a cleanup task ("Uncategorized transactions: This transaction has no category yet.") and an "Uncategorized balance" line. The same work appears under three Home rows, to-review, tasks and uncategorized, with three different counts and three different destinations. The task list for uncategorized entries is a worse copy of Transactions filtered to uncategorized.
- Who it hurts / when: weekly
- Severity: confuses / slows
- Recommendation: one row per thing to do. Stop creating `uncategorizedBalance` tasks and keep "Uncategorized: N transactions" linking to Transactions. Drop "Uncategorized balance" as a dollar figure, since a count is the action. Keep the cleanup-task count for non-transaction problems only.
- Covered by: Coach redesign (the one "Needs you" list), partly

### DAY-6: "Needs attention" shows all rows even when everything is fine, and mixes units
- Where: Home: `screens/home/HomeScreen.tsx:121-162`
- What the user sees:
  - Rows "Transactions to review 0", "Open cleanup tasks 0", "Uncategorized balance 0.00", "Reconciliation 53 unreconciled months", "Mercury sync …".
  - Every row is a link, including rows at zero.
- Why it doesn't make sense now: wrong or misleading info, plus missing help.
  - A count of 0 gets the same visual weight as a count of 40.
  - There is no "You're all caught up" state.
  - "53 unreconciled months" on a freshly imported history reads as a failure on day one, though it is expected and old.
  - The first row's count (`unreviewed`) is limited to the Home period, but "Open cleanup tasks" and "Reconciliation" ignore the period, so counts don't line up under one picker.
- Who it hurts / when: first run, daily
- Severity: confuses / slows
- Recommendation: show only non-zero rows, with "All caught up" when empty. Say what each number means in one line (e.g. "Reconciliation: 3 months to check"). Show only recent months in the count, and list older history under a "Catch up" link.
- Covered by: one-button Sync (one "Needs you" list), partly. The period-scoping inconsistency is not covered.

### DAY-7: Home's cash and expense numbers use terms that are never explained
- Where: Home Cash and Expenses cards: `screens/home/HomeScreen.tsx:173-180, 202-207`
- What the user sees: "Cash coverage 3 months" or "Not burning", "Monthly build +1,200.00", "Net margin 12%" or "No revenue", "Expense ratio 88%", "Net cash flow".
- Why it doesn't make sense now: jargon. "Monthly build" and "Cash coverage" (runway) are not common words, and "Not burning" is startup slang. Net margin and expense ratio are two views of the same number. Nothing says how each is calculated.
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: rename "Cash coverage" to "Runway: months of expenses your cash covers", "Monthly build" to "Cash added per month (average)", and "Not burning" to "Cash is growing". Add a tooltip or help line to each. Drop "Expense ratio", which is 100% minus margin.
- Covered by: Coach redesign

### DAY-8: Home has no period picker of its own, so "last month" is easy to miss
- Where: Home header: `screens/home/HomeScreen.tsx:46-55`. `PeriodPicker` is global (`components/shell/AppShell.tsx:67`).
- What the user sees: the header line "Mar 1, 2026 – Mar 31, 2026, compared with Feb 1, 2026 – Feb 28, 2026" and a picker in the shell header. The default is the previous month, not the current one.
- Why it doesn't make sense now: missing help. On the 3rd of a month an owner expects "where am I now", but Home silently shows last month. Nothing says that the picker controls the cards, or why the default isn't this month.
- Who it hurts / when: daily
- Severity: polish
- Recommendation: label the header "Last month" or "This month so far", and add "Change period" next to it. Consider defaulting to the current month once there is data.
- Covered by: none

### DAY-9: Every transaction row carries two status systems that are never explained
- Where: Transactions grid, Category cell: `screens/transactions/TransactionsScreen.tsx:514-561`. Filters: `screens/transactions/TransactionsFilters.tsx:12-18, 199-204, 278`.
- What the user sees:
  - A badge ("Auto", "Rule", "Manual", "Matched", "Uncategorized" or "Pending") plus separate text "To review" / "Reviewed".
  - Two filter groups: "Review" (All / To review / Reviewed) and "Categorization method" with toggle chips.
  - The badge tooltip says only "Categorization method: Auto".
- Why it doesn't make sense now: jargon and redundancy. "Auto" and "Rule" are not explained, and "Matched" means matched to an invoice, not a receipt. For an owner the question is "do I need to look at this?". Review status and categorization method are one question shown two ways. The "Categorization method" filter is a developer's classification.
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: show one state per row.
  - "Needs a look" (uncategorized, or auto-categorized and not reviewed).
  - "OK" (reviewed).
  - Put the method in the hover or in the panel's "Why".
  - Replace the Categorization-method chips with "Uncategorized only" and "Auto-categorized".
- Covered by: Coach redesign

### DAY-10: Categorizing needs a Save step that is easy to miss; review needs none
- Where: Transactions bottom bar: `screens/transactions/TransactionsScreen.tsx:720-745` (`PendingActions`), `:641-652`. Edits staged in `usePendingEdits.tsx`.
- What the user sees: after picking a category in the grid, the cell shows a "Pending" badge, and a bar appears with "1 pending · Save · Discard". Marking reviewed with `r` or "Mark reviewed" saves instantly. In the side panel, the split editor has its own save and its own "Discard unsaved split changes?" dialog.
- Why it doesn't make sense now: inconsistent. Review saves at once, category waits for Save, the panel has a different save, and bulk "Set category…" only stages ("Stages a category for N of M selected. Save from the footer."). A user who picks 10 categories and moves to another page gets a discard prompt ("Discard 10 unsaved changes?").
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: save each category change immediately with an Undo toast. Keep Save/Discard only for the split editor.
- Covered by: none

### DAY-11: The entry panel exposes bookkeeping words and a raw internal classification
- Where: Entry panel tabs "Transaction / Journal entry / Why": `screens/transactions/EntryPanel.tsx:106-107, 335-441`. Also the split editor, `SplitEditor.tsx:59-63, 219`.
- What the user sees:
  - Tab "Journal entry", a Debit/Credit table with "Ledger account", and the split editor's "Choose ledger account".
  - The Why tab's "Categorization": "Mercury · llmClassifier · 97%".
  - History lines like "Mar 4, 2026 14:02 UTC · system".
- Why it doesn't make sense now: jargon. The ICP doesn't know "ledger account", "debit" or "credit". "llmClassifier" is a code name. The tab named "Why" doesn't say why of what. Times are shown in UTC.
- Who it hurts / when: daily
- Severity: confuses / slows
- Recommendation: rename "Ledger account" to "Category". Rename the tab "Journal entry" to "Accounting view" and show it only on request. Rename "Why" to "How it was categorized", with "Suggested by AI (97% sure)", "Matched your rule 'X'" or "You chose this". Show times in local time.
- Covered by: Coach redesign

### DAY-12: Tags are invisible until you find Settings, and creating one is a two-level setup
- Where: Transactions Tags column, filter and "Add tag": `screens/transactions/TransactionsScreen.tsx:489, 696-700`. Entry panel: `TagPicker.tsx:90, 120`. Management: `screens/settings/TagsSection.tsx:21-23, 37`.
- What the user sees:
  - With no tags, the grid shows an empty "Tags" column.
  - The bulk bar has no "Add tag" button at all (`canAddTag` is false).
  - The entry panel says "No tags" with an empty picker.
  - The tag filter is hidden.
  - Creating tags lives only in Settings: "No tags yet. Add a group, then add tags to it."
- Why it doesn't make sense now: dead end and missing help. Nothing tells the user a tag has to be created elsewhere first, or what a tag is for. The group-then-tag structure adds a step the ICP will not understand.
- Who it hurts / when: first use of tags
- Severity: confuses / slows
- Recommendation: add "Create a tag" in the "No tags" empty state and in the picker, as a single field that makes the tag in a default group. Link from the empty "Add tag" to Settings → Tags. Hide the Tags column until a tag exists.
- Covered by: none

### DAY-13: Rules screen is an 11-column table with developer-style ordering and an empty state with no next step
- Where: Rules: `screens/rules/RulesScreen.tsx:116-128, 214, 218`
- What the user sees:
  - Columns "Order | Name | If description contains | Direction | Account | Amount range | Then category | Hits | Last applied | Enabled | Actions".
  - "Up" and "Down" buttons per row.
  - Intro "Rules are tried top to bottom; the first that matches categorizes the transaction."
  - Empty state "No rules yet / A rule categorizes matching transactions as they are imported." (no button there, only "New rule" in the header).
- Why it doesn't make sense now: jargon and missing help.
  - "Hits" and "Direction" are technical.
  - Ordering rules is something the ICP will never want to do.
  - The empty state doesn't say how to make a rule in practice. The easy way is "Make this a rule?" after categorizing a transaction, which is never mentioned on this screen.
  - There is no delete in the table (Enabled off is the only way to stop one).
- Who it hurts / when: first run, occasional
- Severity: confuses / slows
- Recommendation: use a short list (name, plain sentence, Edit) such as "When the description contains 'STRIPE' → Sales (used 14 times)". Hide the ordering buttons unless two rules overlap. Empty state: "After you categorize a transaction, choose 'Make this a rule' and it will categorize similar ones for you", with a "New rule" button inside it.
- Covered by: none

### DAY-14: "Make this a rule?" disappears with the toast
- Where: `screens/transactions/TransactionsScreen.tsx:292-312` (`useRuleOffers`), `:727-731`, `EntryPanel.tsx:222-230`
- What the user sees: after Save in the grid, a toast "3 categories saved" with a single "Create a rule for 'PAYEE' → Category" action for the first category only. In the panel, a button stays until the panel closes.
- Why it doesn't make sense now: redundant and easy to miss. The offer is on a timed toast, so a busy user loses it. It covers only the first row of a bulk save. The other two paths (panel button, Rules → New rule) behave differently, and the Mercury comparison has a fourth ("Make a rule").
- Who it hurts / when: daily
- Severity: polish
- Recommendation: keep one persistent "Make a rule" action in the entry panel, and after a bulk save say "Rules available for N payees" linking to a short review list.
- Covered by: none

### DAY-15: "Mercury comparison" is a nav item in the daily list, and it expires
- Where: nav: `components/shell/nav.ts:21-26`. Screen: `screens/transactions/MercuryComparisonScreen.tsx:25-243`.
- What the user sees: a left-nav item "Mercury comparison" (when connected), a page headed "We agree with Mercury Books on 91% of 1,204 transactions", a table "Mercury's method / Ours / Transactions / Agree", the filter "Only in Mercury Books", and per-row "Use Mercury's / Keep ours / Make a rule". After Dec 31: "Mercury Books ended on …; this comparison is final."
- Why it doesn't make sense now: leftover. This is migration scaffolding for validating the replacement app against Mercury Books. After Dec 31 it has no value, and a future customer has no Mercury Books. It also costs a nav slot, and the "Use Mercury's / Keep ours" decision has no other place in the daily workflow. "Pull again" appears only when paused or frozen (see DAY-17).
- Who it hurts / when: daily until 2026-12-31, then never
- Severity: confuses / slows
- Recommendation: move it out of the main nav, e.g. under Settings → Migration, and remove it after 2026-12-31. Don't show it to new businesses.
- Covered by: none

### DAY-16: Mercury-only task kinds and the Card payment worksheet exist for Mercury parity
- Where: `packages/books-core/src/cleanup/detectors.ts:70-97, 144-188`. UI: `screens/tasks/CardPaymentsScreen.tsx:120-135`, `TasksScreen.tsx:108-109, 151-155`.
- What the user sees:
  - Tasks "Equity categorized automatically: Mercury's automation categorized this as owner equity…", "Mercury changed a transaction after it was booked", "Mercury statement doesn't match the books".
  - A "Card payment worksheet (N open)" link under the card-payments group.
  - Worksheet intro: "Each payment left a bank account and was booked to a card liability without saying which card it paid."
- Why it doesn't make sense now: leftover, plus jargon. The card-payment detector, the worksheet, and the automated-equity rule exist to clean up how Mercury Books categorized history. A new owner who connects a bank will not have these problems the same way, and the worksheet is a separate second workflow with its own "Paid card…" flow and CSV. The task names reference "Mercury" even where the user isn't a Mercury Books migrator.
- Who it hurts / when: first run for migrated data, then rare
- Severity: confuses / slows
- Recommendation: gate these kinds behind a "migrated from Mercury Books" flag. Fold the card-payment fix into a normal transaction "This paid card X" action. Generalize the wording ("Your bank changed a transaction…").
- Covered by: none (the one-button Sync redesign touches the Mercury change task only)

### DAY-17: Receipts is a daily-nav item with a manual match workflow and heavy steps
- Where: Receipts: `screens/receipts/ReceiptsScreen.tsx:10-14, 54-72`, `ReceiptCard.tsx:96-158, 165-190`, `ReceiptUpload.tsx:14-15, 134`
- What the user sees:
  - Tabs "Needs a match / Matched / Dismissed".
  - Cards with editable "Merchant / Date (YYYY-MM-DD) / Total / Tax", then "Save and match".
  - Candidates like "CORNER BISTRO · Mar 4 · 42.18 · 87% match [Attach]".
  - Buttons "Find a transaction", "Read again", "Dismiss", "Use suggested category: …", "Detach".
  - With no AI provider: "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)."
- Why it doesn't make sense now: redundant and missing help. "Read again" appears only before a first read. "Use suggested category" appears only after matching, so the owner finds out late. Dates must be typed as YYYY-MM-DD. There is a second attach path in the entry panel ("Attach from inbox"). The page has no one-line explanation of what receipts are for, and no hint that a receipt can be attached directly from a transaction.
- Who it hurts / when: weekly
- Severity: confuses / slows
- Recommendation: add a header line "Attach receipts to transactions so your CPA has backup." Auto-attach matches above ~90% and only show the uncertain ones. Use a date picker. Name the AI-off note's fix as a link ("Turn on receipt reading").
- Covered by: none

### DAY-18: Journal entries is a bookkeeping screen in the daily nav with nothing for an owner to do
- Where: Journal entries: `screens/journal/JournalEntriesScreen.tsx:26-27, 55-73`, `JournalEntryForm.tsx:174-187`
- What the user sees: tabs "All / Assets / Liabilities / Equity / Revenue / Expenses" under the label "Ledger type", a "Debit accounts / Credit accounts" table, and the button "New journal entry" with lines "Line 1 ledger account / debit / credit". Empty: "No journal entries in this period".
- Why it doesn't make sense now: jargon and navigation. The list shows only manual entries and corrections (bank entries are on Transactions), so for most owners it is empty most of the time. When it is not empty, the filter by "ledger type" has no meaning to them. Manual entry requires knowing debit and credit.
- Who it hurts / when: rare
- Severity: polish
- Recommendation: move "Journal entries" under a "Bookkeeping / For your CPA" group, with Prior-period corrections and Chart of accounts. Add an empty-state line "Most of your books come from bank transactions. Add a manual entry only when your CPA asks."
- Covered by: Coach redesign (navigation), partly

### DAY-19: "Re-check now" shows a counter toast, and tasks update without telling the user
- Where: `screens/tasks/TasksScreen.tsx:90-106`
- What the user sees: a header button "Re-check now" and a toast "Re-checked: 0 new, 2 auto-resolved, 0 reopened".
- Why it doesn't make sense now: leftover and jargon. A "Re-check" button exists because detectors ran on demand during building. A user shouldn't have to ask the app to look for problems. "Auto-resolved" and "reopened" are internal task states. This is another manual refresh button in the pattern the brief is hunting.
- Who it hurts / when: weekly
- Severity: confuses / slows
- Recommendation: run detection when the page opens and after any sync. Remove the button. Say "2 problems fixed themselves" only when it happens.
- Covered by: one-button Sync (partly)

### DAY-20: Smaller wording and consistency items
- Where: several
- What the user sees:
  - Transactions tabs "All / Bank / Credit card" (`TransactionsFilters.tsx:23-27`) while the filter row also has "Account". Two ways to narrow by account.
  - Header "Keyboard shortcuts" button (`TransactionsScreen.tsx:150-154`) on a page where only power users need it.
  - Header count "12 transactions" vs the Home "Transactions to review" count, with no link between them.
  - Cleanup-tasks link on Home keeps `from`/`to` params that the tasks page ignores (`HomeScreen.tsx:137`).
  - The nav entry "Import" (`nav.ts:29`) vs the screen "Import history".
- Why it doesn't make sense now: redundant and inconsistent labels, each small.
- Who it hurts / when: daily
- Severity: polish
- Recommendation: drop the "All/Bank/Credit card" tabs in favor of the Account filter. Move "Keyboard shortcuts" to a "?" icon. Rename "Import" and its screen to one name. Remove the unused period params from the tasks link.
- Covered by: none

---

## Things that work well
- Home attention items link straight into a pre-filtered list (`?review=unreviewed`, `?method=uncategorized`), and Home keeps the period in the links. Keep that pattern.
- Transactions: filters live in the URL, so a view can be bookmarked. Inline category pick with `c`, bulk "Mark reviewed", and a complete XLSX export of the filtered view.
- A locked (closed-period) transaction says so, and the panel offers "Post correcting entry" instead of a silent refusal. A deposit that pays an invoice explains "unmatch it first".
- Task rows carry the "Prior period" badge, and the card-payment worksheet shows exactly what will post before it posts.
- "Save and apply to those N" on a new rule previews the effect first (`RuleForm.tsx:78`).
- Dialogs for destructive steps are clear: "Delete this journal entry?" with "This cannot be undone".
