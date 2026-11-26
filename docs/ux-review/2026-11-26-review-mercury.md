# MER: Mercury connection, sync, reconciliation, invoices, card-payment worksheet

1. The Mercury area works but is built as a set of manual stages (refresh, map, check sign, load, sync, sync invoices, pull again, mark) and carries migration leftovers (.env.local, "export", Mercury Books comparison) that expire or never applied to a new customer.
2. Biggest gaps: nothing guides a first-time user from "paste token" to "books are synced and reconciled"; held-sync and sign states say "see Settings" but the fix lives on Reconciliation; the Mercury comparison nav item never goes away for a connected business.
3. 23 findings: 4 block a task, 14 confuse/slow, 5 polish. (Read-only review; code verified at main, no running app.)

Severity key used below: blocks a task / confuses-slows / polish.

---

## A. Settings → Mercury connection

### MER-1: Developer-only ".env.local" import and "Dec 28 export run" advice
- Where: Settings → Mercury connection — packages/books-ui/src/screens/settings/mercury/MercurySection.tsx:25-32, 66-70
- What the user sees: button "Import token from .env.local" (shown when the file exists) and, after it, "Token saved to your Mac's Keychain. After the Dec 28 export run, delete maslow-books/.env.local (the export script still reads it until then)."
- Why it doesn't make sense now: leftover — a build-time convenience for the owner's migration. A product user has no .env.local; a date-bound instruction sits in a permanent screen. Server error "No MERCURY_API_TOKEN was found in maslow-books/.env.local" (packages/books-core/src/mercury/*) is the same dev jargon.
- Who it hurts / when: first run (owner now; confusing for anyone else)
- Severity: polish
- Recommendation: remove — drop the button, the EnvImportAdvice paragraph, and ENV_TOKEN_NOT_FOUND from the UI path after Dec 28; keep a CLI-only migration note in docs.
- Covered by: none

### MER-2: "Test connection" gives no visible result on success
- Where: Settings → Mercury connection — MercurySection.tsx:71-75 (`test.mutate(undefined)`; only `test.error` is rendered at :57/:62)
- What the user sees: press "Test connection" → button says "Testing…" then returns to normal; the line above still reads "Connected to <org> · token ••••1234". Nothing says "Works".
- Why it doesn't make sense now: wrong/missing info — the user can't tell whether the click did anything.
- Who it hurts / when: first run, troubleshooting
- Severity: confuses / slows
- Recommendation: merge into Sync (the sync reports connection health), or at minimum show "Connected — checked just now" / a success toast.
- Covered by: partly one-button Sync (Test connection would still be a separate control)

### MER-3: After saving a token, nothing says what to do next; account table starts empty
- Where: Settings → Mercury connection — MercurySection.tsx:85-90 (toast "Token saved · ••••1234"), AccountMapping.tsx:146 ("No Mercury accounts listed yet.") and :173 ("Refresh accounts from Mercury")
- What the user sees: a toast, then an empty "Accounts" section and a separate "Refresh accounts from Mercury" button; the "Daily sync" section below says "Not synced yet".
- Why it doesn't make sense now: missing help / redundant — the app could list accounts itself right after the token is saved. The user must discover the order: refresh → map each account → (check sign) → Sync now → approve held batches → load statements.
- Who it hurts / when: first run
- Severity: blocks a task (first-time user cannot tell the path to a working sync)
- Recommendation: default it — saving a token immediately refreshes accounts, shows proposals, and ends with one "Connect and sync" result line ("3 accounts connected, 214 transactions waiting for your OK").
- Covered by: one-button Sync (auto-add accounts); the guided first-run sentence is not covered.

### MER-4: Account mapping table is full of bookkeeping words
- Where: Settings → Mercury connection → Accounts — AccountMapping.tsx:13-19, 74, 144-155
- What the user sees: columns "Mercury account · Last 4 · Maps to · Status"; options "Create new checking account", "Create new card account", "Don't sync", "Choose…"; helper "Choose which account in your books each Mercury account syncs into."; "Suggested: X [Confirm]".
- Why it doesn't make sense now: jargon/redundant — every account needs a decision the app already proposes (`proposal` exists server-side, packages/books-core/src/mercury/accounts.ts:140-146). "Maps to" and "Don't sync" are unexplained; there's no hint that "Don't sync" is reversible or what it means for reports.
- Who it hurts / when: first run, whenever Mercury adds an account
- Severity: confuses / slows
- Recommendation: default it — auto-accept the proposal and show a one-line summary ("Checking ••1234 → Checking"); keep a "Change" link. Rename "Don't sync" to "Leave this account out of the books".
- Covered by: one-button Sync (auto-add new accounts). Not covered: the plain-language rename and the "ignored account" explanation.

### MER-5: Sync status per account is a code-like word with no next step
- Where: Settings → Mercury connection → Daily sync — packages/books-ui/src/screens/settings/mercury/syncText.ts:3-14; SyncStatus.tsx:49-55
- What the user sees: lines like "Operating ••1234: Needs mapping", "…: Paused: card sign", "…: Error", "…: Waiting for first statement check: review 12 staged".
- Why it doesn't make sense now: jargon + dead end — "card sign", "staged", "first statement check" are internal terms; "Error" and "Needs mapping" don't link to the place that fixes them (the mapping table is right above, but "Error" has nothing).
- Who it hurts / when: daily, whenever a sync stalls
- Severity: confuses / slows
- Recommendation: rename and link — e.g. "Waiting for your OK: 12 transactions" (link to the held batch), "Pick an account in your books", "Mercury couldn't be reached — Try again". Remove the sign wording entirely once signs are trusted.
- Covered by: review-link fix (held batches), one-button Sync (sign). Not covered: "Error" with no reason or action, and "staged".

### MER-6: Sync stalls tell the user "see Settings" but the fix is on Reconciliation
- Where: header indicator and Home — syncText.ts:52-53, 63-64; Home links go to /settings (packages/books-ui/src/screens/home/HomeScreen.tsx:112-114)
- What the user sees: header "Sync needs review — see Settings"; Home row "Mercury sync: Waiting for a statement check: 1 account"; Settings line "Waiting for first statement check: review 12 staged". Nothing there is a button that does the statement check.
- Why it doesn't make sense now: dead end — the batch is held until a statement ties out, which happens via "Load statements from Mercury" on the Reconciliation screen (MercuryStatements.tsx:218-221). The owner's own evening ("sent to Import history to approve") is this exact pattern.
- Who it hurts / when: first sync of every card/account, month end
- Severity: blocks a task
- Recommendation: link — make the row/indicator open one place with a single "Check and approve" action; link text should name what will happen ("Compare with Mercury's statement, then post 12 transactions").
- Covered by: review-link fix (held batches) and one-button Sync. Not covered: wording "statement check" / "staged".

### MER-7: Settings is the only home for Mercury; there is no first-run prompt to connect
- Where: Settings → Mercury connection — SettingsScreen.tsx:36; screens/onboarding/GettingStartedCard.tsx has no Mercury step (grep for mercury/sync/reconcil/invoice returns nothing)
- What the user sees: the "Mercury connection" section far down a long Settings page; no Home card or empty-state that says "Connect your bank".
- Why it doesn't make sense now: navigation + missing help — connecting the bank is the first thing the ICP must do, and it's the least discoverable. Transactions/Reconciliation empty states don't offer "Connect Mercury".
- Who it hurts / when: first run
- Severity: confuses / slows
- Recommendation: add a "Connect your bank" step to Getting Started and to the empty Transactions/Reconciliation states, linking straight to the token dialog.
- Covered by: Coach redesign (possibly); not by one-button Sync.

### MER-8: Token dialog asks a non-technical person to create an "API token"
- Where: Settings → Connect Mercury dialog — TokenSteps.tsx:5-21, TokenDialog.tsx:43-60
- What the user sees: five steps: "Settings → API Tokens (app.mercury.com/settings/tokens)", "Create an API Token", "Pick Read Only (no IP allowlist needed…)", "Copy … secret-token:", "Paste it here." plus "Mercury deletes a token that goes unused for 45 days."
- Why it doesn't make sense now: acceptable for the owner; for the ICP the steps are accurate but have no link that opens Mercury, no explanation of why Read Only is safe beyond a clause, and no "what happens next".
- Who it hurts / when: first run
- Severity: polish
- Recommendation: make the URL a link that opens in a new tab; add one line "Maslow Books can only read your transactions."; end with what happens after Save.
- Covered by: none

---

## B. Reconciliation

### MER-9: "Statements from Mercury" is a four-step wizard that duplicates Settings
- Where: Reconciliation — packages/books-ui/src/screens/reconciliation/MercuryStatements.tsx:100-159, 199-226
- What the user sees: "1. Refresh accounts from Mercury — To do [Refresh accounts]", "2. Map each Mercury account to an account in the books — N accounts to map [Map accounts in Settings]", "3. Check each mapped account's amount sign — N accounts to check [Check signs]", "4. Load statements — Waiting for steps 1–3 / Ready", then button "Load statements from Mercury".
- Why it doesn't make sense now: redundant — steps 1–3 are the same controls as Settings (AccountMapping.tsx:173, 106); "Refresh accounts" appears in both places under two labels ("Refresh accounts from Mercury" vs "Refresh accounts"). Step 4 says "Waiting for steps 1–3" though `loadable` only needs one account with a confirmed sign (MercuryStatements.tsx:26,113), so the status overstates the wait. Step 2 sends the user to Settings and then they must come back.
- Who it hurts / when: first run, month end
- Severity: blocks a task
- Recommendation: merge into Sync — "Load statement history" becomes an automatic part of Sync; remove the Steps list from Reconciliation.
- Covered by: one-button Sync (explicitly lists Refresh accounts, Load statement history, Check again). Note it would obsolete: "Refresh accounts", "Check signs", "Load statements from Mercury", the Steps list, the "Sign not checked yet / Sign couldn't be confirmed / Active in Mercury, not mapped yet / Closed, or no Mercury account to map" groups (:73-92), and SignOutcomes (:165-196).

### MER-10: Sign-check evidence is explained in three places in engineering language
- Where: Reconciliation + Settings — packages/books-ui/src/screens/reconciliation/reconcileText.ts:119-148 (signOutcome); AccountMapping.tsx:98-104 (cardSignEvidence list); MercuryStatements.tsx:165-196
- What the user sees: "Sign couldn't be confirmed — Too few shared transactions to decide — A check can only decide once at least 3 of its transactions are both in Mercury and in your books"; "The evidence points both ways: Checking again gives the same answer until the transactions in your books or Mercury's statement for this account change."
- Why it doesn't make sense now: jargon — "sign", "overlap", "evidence", "tie out" are internal. The user can do nothing about it; the app's own guard is being surfaced as a task.
- Who it hurts / when: first run for every card
- Severity: confuses / slows
- Recommendation: default it — trust Mercury's sign convention (known per account type) and drop the UI entirely; if a real doubt remains, show one sentence "We'll double-check this account when you add a statement".
- Covered by: one-button Sync (trust bank signs automatically). Not covered: the "Check again" button on paused accounts in Settings would still be needed if any pause state survives.

### MER-11: "Mark reconciled" is a manual click even when the difference is exactly zero
- Where: Reconciliation — ReconciliationScreen.tsx:140-167; reconcileText.ts:55-60
- What the user sees: status "Ready to mark" and primary button "Mark reconciled"; for past months also "Unmark".
- Why it doesn't make sense now: redundant — the app knows the difference is zero; the click adds nothing for the ICP. With dozens of months × accounts this is the "53 unreconciled months" chore.
- Who it hurts / when: month end, first run (backlog)
- Severity: confuses / slows
- Recommendation: default it — auto-mark zero-difference periods; keep "Unmark" as a hidden/secondary action.
- Covered by: one-button Sync (auto-mark zero-difference months).

### MER-12: "No statement yet" months are counted as problems, and Home nags about them
- Where: Reconciliation — ReconciliationScreen.tsx:226-243 (NoStatementsNote); Home — HomeScreen.tsx:121-130; Close checklist — packages/books-core/src/close/checklist.ts:179-186
- What the user sees: "A month with no statement counts as unreconciled, so until statements are in, most months show "No statement yet" and Home counts them. That's expected; nothing is wrong with the books." and Home "Reconciliation: 53 unreconciled months"; checklist "Accounts reconciled" (shown with "!" but never blocks).
- Why it doesn't make sense now: wrong/misleading — a copy-text apology for a number that the app itself inflates. A non-bookkeeper reads "53 unreconciled months" as 53 things to do. Auto-mark won't fix months where no statement can be loaded (closed accounts, typed-balance accounts).
- Who it hurts / when: daily (Home), tax time (checklist)
- Severity: confuses / slows
- Recommendation: default it — count only months with a statement and a non-zero difference; show "Not compared" months as a quiet note. Rename the checklist row "Bank statements match".
- Covered by: partly one-button Sync (auto-mark). Not covered: months with no statement and the Home wording.

### MER-13: The reconciliation screen has no explanation of what it is for or what to do
- Where: Reconciliation — ReconciliationScreen.tsx:269-297 (PageHeader title "Reconciliation", no intro), PeriodSummary.tsx:28-52
- What the user sees: Account dropdown, year chips, month chips each with a dot and status text ("Changed since reconciled", "Books and statement differ", "Nothing to reconcile"), then Statement / Books / Difference with "Books minus statement".
- Why it doesn't make sense now: missing help — no line saying "Reconciling checks that your books match your bank statement. Zero difference means you're good." The term and its payoff are never explained to a first-time user. "Changed since reconciled" gives no cause.
- Who it hurts / when: first run
- Severity: confuses / slows
- Recommendation: add help — a two-line intro under the title and rename statuses: "Matches", "Doesn't match yet", "Needs the statement", "Changed since you checked it (a transaction was edited)".
- Covered by: Coach redesign (possibly); not by one-button Sync.

### MER-14: Reconciliation is organised account × year × month with no overview
- Where: Reconciliation — ReconciliationScreen.tsx:65-100 (AccountPicker, YearPills, MonthPills), :57-63 (pickPeriod defaults to first needing owner)
- What the user sees: one account at a time; to find all months needing attention you open each account and each year.
- Why it doesn't make sense now: navigation — "Where do I stand?" has no answer here; the only roll-up is a single count on Home with no list behind it. The screen opens on the *oldest* problem month, not the most recent.
- Who it hurts / when: month end
- Severity: confuses / slows
- Recommendation: add an overview list "Needs you" (account · month · difference) as the landing view, linking into the period.
- Covered by: one-button Sync's single "Needs you" list on Home (partly); account/month list itself is not covered.

### MER-15: "Find the difference" panel uses sign/booking language and ends without a next step
- Where: Reconciliation → Find the difference — packages/books-ui/src/screens/reconciliation/DifferencesPanel.tsx:23-39, 70-92; reconcileText.ts:45-49
- What the user sees: "The statement shows this balance with the opposite sign. A reversed sign accounts for the whole difference."; "Booking this row with the opposite sign would account for the whole difference"; "Same size as the difference"; "No single row in this period explains the difference."; buttons "Open entry".
- Why it doesn't make sense now: jargon + dead end — "booking", "sign" and "entry" are unexplained; when nothing matches the user is left with no suggestion (missing transactions? import a statement? ask CPA?). "Go to that period" is good.
- Who it hurts / when: month end
- Severity: confuses / slows
- Recommendation: rename and add next steps — "This one looks entered as money out instead of money in", "Open transaction"; for no match: "Check for a missing transaction on or before <date>" with links to Import and Transactions.
- Covered by: none

### MER-16: Typed-balance form is always attached to periods with no Mercury statement
- Where: Reconciliation — StatementBalanceForm.tsx:55-88, ReconciliationScreen.tsx:206-209
- What the user sees: form "Type a statement balance" with "Statement end date", "Statement ending balance" (hint for cards: "The amount owed on the statement, as a positive number."), "Save balance", "Clear typed balance".
- Why it doesn't make sense now: fine as a fallback; but for a Mercury-connected account where Mercury will supply the statement it invites double entry (a typed value then blocks Mercury's: error "Mercury or a statement file already gives this balance").
- Who it hurts / when: month end
- Severity: polish
- Recommendation: show the form only after "Statement not available from Mercury" (or collapse behind "Type it instead"); explain the error with the fix.
- Covered by: none

---

## C. Invoices

### MER-17: Two separate sync buttons (account sync and invoice sync) and "export" words in the results
- Where: Invoices — packages/books-ui/src/screens/invoices/SyncInvoices.tsx:26-31, 56-70, 72-91; invoiceText.ts:23-31, 45-50; Settings SyncStatus.tsx:62-64
- What the user sees: header button "Sync invoices from Mercury" (separate from Settings' "Sync now"), result "Invoices: 3 new, 0 updated, 2 linked to invoices from the export, 4 unchanged. Customers: 1 new, 0 updated.", "Last daily sync, today at 9:02 AM:", list "Left out of the sync (nothing changed for these)" with "INV-12: an invoice from the export has this number with a different amount." and "Mercury's copy has no invoice date, no due date or no line items."
- Why it doesn't make sense now: redundant + jargon + dead end — the daily sync already runs invoices (DailyOutcome); "linked to invoices from the export", "unchanged", "adopted" are internal; skipped invoices have no action, so the owner cannot fix a "numberConflict" anywhere. Hard-coded text "Invoices from the Nov 21 export still work." (packages/books-core/src/mercury/invoices-sync.ts:47-48) is stale/expiring.
- Who it hurts / when: daily, first run
- Severity: confuses / slows
- Recommendation: merge into Sync — one Sync does invoices; show "3 new invoices, 2 paid" only; each "left out" row gets a reason and a next step ("Open in Mercury") or hides; delete the Nov 21 line.
- Covered by: one-button Sync (Sync invoices). Not covered: the skipped-invoice wording and dead end.

### MER-18: "Mercury Books export" is a migration artefact shown to every invoice user, and two statuses sit side by side
- Where: Invoices — InvoicesScreen.tsx:51, 63; InvoicePanel.tsx:116, 126 ("Status in Mercury Invoicing"), 208 ("From the Mercury Books export"); InvoicesScreen.tsx:131-133, 163-166
- What the user sees: empty state "No invoices — Invoices from the Mercury Books export and from Mercury Invoicing appear here."; panel "From the Mercury Books export" / "From Mercury Invoicing"; payments "Matched here" vs "From the Mercury Books export"; a "Status" badge plus "Mercury: <status>" beside it when they differ; page meta "Read-only: imported from Mercury".
- Why it doesn't make sense now: leftover — a new customer never had a Mercury Books export; the copy also ends meaning when Mercury Books closes. The empty state gives no way forward (no way to create or import an invoice, no mention that Mercury Invoicing needs a connection). Two status vocabularies ("Overdue" vs Mercury's "Unpaid"?) leave the owner guessing which is true.
- Who it hurts / when: first run, ongoing
- Severity: confuses / slows
- Recommendation: rename "Imported history" / "From Mercury Invoicing"; empty state: "Connect Mercury in Settings to see invoices here" with a link; show one status (ours) and put Mercury's in the panel only.
- Covered by: none

### MER-19: Matching a deposit to an invoice has two entry points and accounting vocabulary
- Where: Invoices — InvoicesScreen.tsx:102-106 (tab "Unmatched deposits"), UnmatchedDeposits.tsx:59-60, InvoicePanel.tsx (tab "Suggested deposits"), MatchDialog.tsx:73, 158-195
- What the user sees: tab "Unmatched deposits" (hidden among status tabs, no count); empty line "No deposit in an open period fits an open invoice."; dialog "Match deposit to an invoice" with "Outstanding now", "How the deposit is booked", columns "Invoice line · Ledger account", picker "Revenue ledger for lines without one", reasons like "Amount equals what's outstanding; Name matches the customer".
- Why it doesn't make sense now: redundant + jargon — the same match is available from the Unmatched tab and from each invoice's "Suggested deposits"; "open period", "ledger", "booked" are bookkeeping words; obvious matches (exact amount + name, or "Mercury Invoicing lists this deposit as the invoice's payment") still need a manual click and the app already knows the answer.
- Who it hurts / when: daily/weekly
- Severity: confuses / slows
- Recommendation: default it — auto-match "Mercury lists this deposit as the invoice's payment" and exact amount+name matches, leaving a "Needs you" row only for uncertain ones; put a count on the tab; rename "ledger account" to "category" and drop "open period".
- Covered by: none (one-button Sync only brings deposits in).

### MER-20: Unmatch and shared-deposit messages are dead ends and use internal names
- Where: Invoices → panel Payments tab — invoiceText.ts:17-21; InvoicePanel.tsx:226-228, 257-258 (UnmatchConfirm)
- What the user sees: "This payment is in a closed period."; "This deposit pays more than one invoice, so it can't be unmatched here. A correcting entry can change it."; confirm "The deposit goes back to Uncategorized Cash Inflow, and INV-1 shows 1,000.00 outstanding again."
- Why it doesn't make sense now: dead end + jargon — "A correcting entry can change it" has no link to where; "closed period" gives no way to proceed; "Uncategorized Cash Inflow" is a ledger name, not an outcome the owner understands.
- Who it hurts / when: rare
- Severity: polish
- Recommendation: link — "Post a correcting entry" to /cleanup-tasks?correct=…; rename to "goes back to the Needs-category list".
- Covered by: none

---

## D. Card-payment worksheet

### MER-21: Card payment worksheet explains a migration artefact in accounting language, and its refusals send the user elsewhere
- Where: Cleanup tasks → Card payment worksheet — packages/books-ui/src/screens/tasks/CardPaymentsScreen.tsx:124-140, 192-201; cardPaymentCopy.ts:67-75, 132-146; apps/books-local/server/errors.ts:167-195; link at TasksScreen.tsx:152-153
- What the user sees: intro "Each payment left a bank account and was booked to a card liability without saying which card it paid. Choose the card: a payment in a closed period gets a correction dated after the close date; one in the open period is moved in place."; eight columns incl. "Mercury", "Booked to", "Card's own payment row" with values "Not found" / "Found Mar 3, 2026 · Booked to X; the payment moves there / already balances, so it is only marked done / can't be recorded to this card here"; actions "Paid card…", "Mark all 4 as paid to…", "Closed period"/"Open period"; refusals "Refresh accounts and load this card's statements from Mercury on the Reconciliation screen first, so the app can check whether this payment belongs to it.", "This card's Mercury statements already balance on and after that date without this payment, so it was paid to a different card.", "The card's own record of this payment is booked to another account, so recording it here would leave a balance behind. Nothing was recorded. The worksheet row says where that card row is booked."
- Why it doesn't make sense now: jargon + dead end + leftover — "card liability", "closed period", "correction", "counterpart", "pairing", "clearing" are internal; the CARD_STATEMENTS_NOT_LOADED refusal tells the user to run steps the app could run itself (and has no link); the others end with no next step ("so it was paid to a different card" – which?). The task exists because a card payment was posted without a card (inferred from the copy: a Mercury-Books-migration or ambiguous-bank-line state), so it is likely a one-time cleanup for the owner and rare for new customers. Eight columns are too wide for a 12-row decision.
- Who it hurts / when: first run (migration), month end
- Severity: blocks a task (a refusal can leave the user stuck with no action)
- Recommendation: default it — when Mercury statements for a card are needed, load them automatically; when the app can name the card (Mercury method + last4 or the card's own "payment received" row), pre-select it and offer "Confirm all 4"; rewrite the intro to "We couldn't tell which card these payments paid. Pick the card and we'll take care of the books."; link every refusal to its fix; hide the worksheet when zero tasks.
- Covered by: partly one-button Sync (statement loading). Not covered: the jargon, the refusals' dead ends, the wide table.

---

## E. Mercury Books comparison, "Pull again", backfill (ends Dec 31, 2026)

### MER-22: The whole "Mercury comparison" screen is a migration leftover that never leaves the nav
- Where: Left nav "Mercury comparison" (packages/books-ui/src/components/shell/nav.ts:21-26); shown when connected or `hasComparison` (components/shell/AppShell.tsx:98-99); screen screens/transactions/MercuryComparisonScreen.tsx:43-82, 206-241; "Pull again" api/hooks.ts:634; CLI backfill packages/books-core/src/cli.ts:238-251; core packages/books-core/src/mercury/books-pull.ts:1, 12, 138-153
- What the user sees: nav item for every Mercury-connected business; headline "We agree with Mercury Books on 87% of 412 transactions"; "Mercury Books didn't answer (404) on Dec 3, 2026. The comparison is paused; each daily sync tries again."; "Mercury Books ended on Dec 31, 2026; this comparison is final."; buttons "Pull again", "Use Mercury's", "Keep ours", "Make a rule"; table "Mercury's method" with values like "unknown method"; filter "Only in Mercury Books".
- Why it doesn't make sense now: leftover/expiring — it exists to validate our categories against a product the owner is leaving. After Dec 31 the nav item stays (condition is `connection.connected`, not "Mercury Books still exists") and the screen becomes a read-only "final" page with a dead "Pull again" (still shown when `frozenOn`, MercuryComparisonScreen.tsx:220, then returns "Mercury Books has ended"). Any new customer who connects Mercury sees a nav entry about a product they never used. "Pull again" is also redundant: the daily sync retries a paused pull on its own (see pausedMessage text) and the "Sync now" button in Settings does too. The backfill is a CLI-only step after the Dec 28 refresh (nothing in the UI tells the owner it exists).
- Who it hurts / when: now (owner), after Dec 31 (everyone), first run for new customers
- Severity: confuses / slows
- Recommendation: remove from nav for everyone except businesses with `hasComparison` and Mercury Books not yet ended; delete "Pull again" (let Sync do it); on Dec 31 show a final summary once and hide; add "Keep a copy of what you decided" before hiding; document the Dec 28 backfill as a checklist item with a date reminder (Coach), or run it automatically on the first sync after Dec 28.
- Covered by: partly one-button Sync (Pull again). Not covered: nav visibility rule, end-of-life behaviour, the CLI backfill.

---

## F. Errors and strings the user can see

### MER-23: Error strings are accurate but stack prefixes and lack a fix link
- Where: Settings/Invoices/Reconciliation — MercurySection.tsx:62 ("Mercury connection: …"), AccountMapping.tsx:145 ("Mercury accounts: …"), SyncStatus.tsx:60 ("Sync now: …"), SyncStatus.tsx:17 ("The last sync stopped: …"), apps/books-local/server/errors.ts:98-103, packages/books-core/src/mercury/token.ts:36-39
- What the user sees: e.g. "Mercury connection: Mercury rejected this token. It may have been deleted after 45 days unused; create a new Read Only token."; "Sync now: Mercury is busy right now. Try again in a few minutes."; "Could not load the checklist: …"
- Why it doesn't make sense now: dead end — the text tells the user to create a new token but the same screen has the "Replace token" button not linked; "Sync now:" prefix is the control name, not a reason. Rate-limited/unreachable messages are fine.
- Who it hurts / when: rare
- Severity: polish
- Recommendation: link — for an unauthorized token, put a "Replace token" button inside the error; remove the control-name prefixes.
- Covered by: none

---

## Obsolete controls if the one-button Sync ships (checklist so nothing is missed)

Would become unnecessary:
- Settings: "Refresh accounts from Mercury" (AccountMapping.tsx:173), "Check again" (:106), "Confirm" on suggestions (:88-94), "Sync now" (SyncStatus.tsx:62), "Test connection" (MercurySection.tsx:72).
- Reconciliation: the whole "Statements from Mercury" panel (steps list, "Refresh accounts", "Check signs", "Load statements from Mercury", sign outcomes, load-result groups), "Mark reconciled" for zero-difference months.
- Invoices: "Sync invoices from Mercury" and its result/daily outcome blocks.
- Mercury comparison: "Pull again".
- Header indicator and Home row text for paused/awaitingStatement (syncText.ts:50-67), and per-account "Paused: card sign".

Would NOT be covered (keep a plan for these):
- The explanation/next step when a sync truly cannot proceed (token revoked, Mercury down, account closed, ambiguous card).
- Reconciliation months with no statement (typed balance fallback, closed accounts) and their Home count.
- Skipped invoices and invoice matching (MER-17, MER-19).
- Card payment worksheet decisions and refusals (MER-21).
- The Mercury Books comparison end-of-life and the CLI backfill (MER-22).
- First-run "connect" guidance (MER-3, MER-7).
- The ".env.local" leftovers (MER-1).

---

## Things that work well
- Token handling is careful and readable: the token field never refills, only the last 4 show, and the dialog explains where to get a token and the 45-day expiry (TokenDialog.tsx, TokenSteps.tsx).
- Statuses are always text, never colour alone (reconcile pills, invoice badges, sync lines); this keeps the screens understandable and accessible.
- The reconciliation period summary — Statement / Books / Difference with "Books minus statement" and a plain evidence sentence — is clear once the user knows what it is (PeriodSummary.tsx, statusDetail).
- The diff finder's "Go to that period" and suspect rows (duplicates, equal-to-difference) are genuinely helpful and link to the entry (DifferencesPanel.tsx).
- Card-payment recording shows "What will post" before anything is recorded, and the refusals are written in plain English rather than codes (errors.ts CARD_PAYMENT_ERRORS).
- Invoice matching shows exactly what a payment will book, a pro-rata split, and a confirmed unmatch description before it changes anything (MatchDialog.tsx, UnmatchConfirm).
