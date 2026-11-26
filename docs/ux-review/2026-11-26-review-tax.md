# TAX review: reports, close, tax time (Maslow Books)

1. The CPA path exists and is well built (Year end checklist, one zip with a README), but nothing on Home or in the nav leads a new user to it, and the dialog never says what is in the zip or what to do with it.
2. Closing the books is the weak link: "Year end" says "Books closed through Dec 31" but the only way to do that is Settings → Month close → a date picker that defaults to last month, plus a second hidden concept ("Taxes filed through") with typed-date confirmations.
3. Reports are Mercury-parity accountant screens with no plain-language line saying what each answers; 3 of the 6 (Trial balance, General ledger, Prior-period corrections) are accountant-only and sit in the same menu as the 2 the ICP needs (Profit & loss, Balance sheet).

Findings: 0 block a task, 11 confuse / slow, 5 polish (16 total). Files read: screens/reports/*, screens/taxes/*, screens/settings/{Close,Reopen,TaxesFiled,TaxMoney,Business,Settings}*, home/*, nav.ts, onboarding/GettingStartedCard.tsx, books-core tax/year-end.ts, tax/package.ts, close/checklist.ts. Not run in a browser; all text quoted from code.

---

### TAX-1: "Get my books ready for my CPA" is not reachable from Home
- Where: Home, nav — `packages/books-ui/src/screens/home/HomeScreen.tsx:149-170` (Needs attention items), `components/shell/nav.ts:48-59` (Taxes group), `screens/onboarding/GettingStartedCard.tsx:46-60` (checklist items)
- What the user sees: Home "Needs attention" lists Transactions to review / Open cleanup tasks / Uncategorized balance / Reconciliation / Mercury. Nowhere is there "Year end", "CPA", "close the month". The way to the CPA package is Taxes → Year end (4th item under a calendar icon).
- Why it doesn't make sense now: navigation / missing help. The ICP's top tax-time goal ("send my CPA the books") has no entry point from where they land, and the Taxes group opens on "Tax summary" (a form-line table) rather than the checklist that tells them what is left.
- Who it hurts / when: tax time, month end
- Severity: confuses / slows
- Recommendation: add a Home card "Send your books to your tax professional: N checks left for 2026 → Open Year end" (reuse `useYearEnd`), shown from Jan 1 to the filing season. In nav, put "Year end" first and rename the group item "Send to your CPA"; make `/taxes` land on it.
- Covered by: Coach redesign (partly: tax money card exists; year-end card not)

### TAX-2: CPA package dialog does not say what is in the zip, or what to do next
- Where: Year end / Tax summary → "Download CPA package" — `taxes/PackageDialog.tsx:58-73`
- What the user sees: Title "CPA package for 2026", one checkbox "Include receipts", a long paragraph about masked tax IDs, buttons Cancel / Download. After download a status line "Downloaded cpa-package-2026.zip."
- Why it doesn't make sense now: missing help. The contents (P&L, balance sheet, trial balance, tax summary, general ledger, 1099 list, corrections, receipts) and the README.txt that explains them are only inside the zip (`books-core/src/tax/package.ts:111-160, 286-310`). "CPA" and "package" are never defined; no "email this zip to your CPA" or "ask your CPA if they want something else" line; most of the dialog is a privacy caveat the user can't act on until they open receipts.
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: replace the dialog body with a 5-line "What's inside" list (Reports, Tax summary, Ledger, 1099 contractors, Receipts) and one sentence "Email this file to your tax professional." Shorten the masking paragraph to "Tax ID numbers are hidden except the last 4; receipts are copied as-is, so check them for full numbers." Default receipts to ask-once, not silently on.
- Covered by: none

### TAX-3: Two different labels and states for the same download button
- Where: Tax summary vs Year end — `taxes/PackageDialog.tsx:82-92`, `taxes/TaxSummaryScreen.tsx:45` (`ready={null}`), `taxes/YearEndScreen.tsx:114`
- What the user sees: Year end: "Download anyway (not ready)". Tax summary: plain "Download CPA package" regardless of readiness.
- Why it doesn't make sense now: wrong info / redundant. The same zip is offered twice, with and without the not-ready warning. A user who downloads from Tax summary never learns that the books fail 3 checks. (The README inside does say "not ready", but the user doesn't see it until opened.)
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: remove the package button from Tax summary and link "Send to your CPA" to Year end, so there is one place with the checklist beside it. Alternatively compute readiness there too.
- Covered by: none

### TAX-4: Year-end "Books closed through Dec 31" is a dead-end link to Settings
- Where: Year end checklist, item 6 — `books-core/src/tax/year-end.ts:187-199` (`link: "/settings"`), `screens/taxes/YearEndScreen.tsx:27`
- What the user sees: "✗ To do  Books closed through Dec 31 — The books aren't closed yet" with the label linking to Settings. Settings is a long page (Business details, Tax money, Mercury, AI providers, Company, Month close, Tags); the user must find "Month close", press "Close books through…", and the date box defaults to last month's end, not Dec 31 (`settings/CloseDialog.tsx:47`).
- Why it doesn't make sense now: dead end. The link doesn't take you to where you act, and the date the checklist asked for isn't pre-filled.
- Who it hurts / when: tax time, month end
- Severity: confuses / slows
- Recommendation: link to `/settings#month-close` and open the Close dialog with `?through=2026-12-31` pre-filled (the Section already supports `#tax-money` via `useHashTarget`). Better: a "Close the books through Dec 31" button on the checklist row.
- Covered by: none

### TAX-5: "Close books" is a Settings chore with no prompt and a confusing second lock ("Taxes filed through")
- Where: Settings → Company / Month close — `settings/SettingsScreen.tsx:92-106, 118-139`, `settings/TaxesFiledDialog.tsx:15-16`, `settings/ReopenDialog.tsx`, `settings/closeShared.tsx:52`
- What the user sees: Company: "Books closed through Jan 31, 2026", "Taxes filed through  Not set  [Change]" with "Years up to this date can't be reopened. Update this each year after you file your taxes." Month close: "Entries dated on or before … are locked; fix them with a correcting entry." Buttons "Close books through…", "Reopen period". Reopen and Taxes filed need "Type 2026-01-31 to confirm".
- Why it doesn't make sense now: jargon / redundancy. Three separate lock concepts (close date, reopen, taxes-filed floor) and two dialogs for what the ICP thinks of as "lock last month" and "my taxes are done, don't let me change 2025". "Correcting entry" is bookkeeper language and is the only way out of a lock, with no explanation of what it does. Nothing on Home says "January is ready to close". Closing is optional for monthly use but required by the year-end checklist, and the user is not told that.
- Who it hurts / when: month end, tax time
- Severity: confuses / slows
- Recommendation: (a) Home card at month start: "Lock January? Everything is reviewed. [Lock month]" using the close checklist result. (b) Rename "Close books"→"Lock the books through…", "Reopen period"→"Unlock", "correcting entry"→"adjustment (a new entry that fixes it without changing the locked month)". (c) Fold "Taxes filed through" into the Year end screen as "I filed my 2025 return [Mark year as filed]" and drop the typed-date confirmation for moving it later.
- Covered by: none (Coach redesign mentions tax money only)

### TAX-6: Close dialog and Year-end checklist are two overlapping checklists with different words
- Where: Settings → Close dialog vs Taxes → Year end — `books-core/src/close/checklist.ts:150-156` vs `books-core/src/tax/year-end.ts:68-199`
- What the user sees: Close: "Transactions to review", "Open cleanup tasks", "Uncategorized balance", "Transfer clearing balance", "Accounts reconciled" (shown, "Doesn't block closing"). Year end: "All transactions reviewed", "No uncategorized balance", "Transfers clear to zero", "1099 contractors complete", "Business details complete", "Books closed through Dec 31", "Every account with activity has a tax line".
- Why it doesn't make sense now: redundant / jargon. Same three checks are named differently in two places ("Transfer clearing balance" vs "Transfers clear to zero"; "clearing" is never explained). "Accounts reconciled" is a close item that never blocks, and is absent from Year end entirely, though a CPA relies on reconciled bank accounts most.
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: one shared list with one set of labels; year end = that list plus the tax-only items. Add "Bank accounts reconciled through Dec 31" to Year end. Rename "Transfer clearing" to "Money moved between your accounts hasn't matched up" with a link to the task.
- Covered by: one-button Sync (auto-reconcile zero-difference months) reduces the last item, not the naming

### TAX-7: Year-end owner-pay block is an S-corp-only wall of facts with no "what do I do" 
- Where: Year end, below checklist — `taxes/YearEndScreen.tsx:57-99`, `books-core/src/tax/year-end.ts:290-296`
- What the user sees: "Year-end questions for your tax professional", sentences like "Salary and distributions in 2026: $X / $Y.", a table "Ledger / Amount" with "(Salary)" / "(Distributions)", and questions "What retirement contributions make sense for 2026?"
- Why it doesn't make sense now: missing help / jargon. It is useful for the owner's own S-corp but is never labelled as part of the package ("these facts are also in the README"), "Ledger" column is bookkeeping jargon, and "$X / $Y" gives no key for which is salary vs distributions until you read the table. Question list can't be copied or sent.
- Who it hurts / when: tax time
- Severity: polish
- Recommendation: format as "Salary: $X  ·  Distributions: $Y"; rename column "Account"; add "This is included in your CPA package."
- Covered by: none

### TAX-8: Tax mapping asks the user to make accountant decisions, per account, with a scope choice each time
- Where: Taxes → Tax mapping — `taxes/TaxMappingScreen.tsx:59, 140-190`
- What the user sees: Table "Code | Name | Activity this year | Tax line | Source | Change": a dropdown of IRS form lines ("24b Deductible meals", sections "Schedule K", "Schedule M-1"), Source "Suggested / You chose / No suggestion", and on change radio "This year only (2026)" / "Every year" + Save + Cancel.
- Why it doesn't make sense now: jargon / default it. A non-accountant cannot choose between "Line 19 Other deductions" and "Schedule M-1"; the "This year only / Every year" question is asked on every edit. Every ledger is listed, including ones with $0 activity, and "Code" is a sort code.
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: show only accounts with activity that are "No suggestion" first, under "Ask your CPA about these" with a one-click "Leave for my CPA" (marks as reviewed). Default scope to "Every year" (the common case) and hide the radio behind "Only this year". Add a line "Suggested lines are a starting point; your CPA will adjust them."
- Covered by: none

### TAX-9: Tax summary is the IRS form in table form: line numbers, "Rule" column and book-vs-deductible totals unexplained
- Where: Taxes → Tax summary — `taxes/TaxSummaryScreen.tsx:100, 310-319`
- What the user sees: Columns "Line | Label | Amount | Deductible | Rule"; sections "Cost of goods sold", "Schedule K", "Schedule M-1", "Not on the form"; Totals "Total deductions (books)", "Total deductions (deductible)", "Other activity not on page 1 (net expense)", "Net income (books)"; "Unmapped".
- Why it doesn't make sense now: jargon / missing help. No one-line "this is your year grouped the way your tax return groups it; your CPA will use it". "(books)" vs "(deductible)" is never explained except in the Rule column per meals line. "Unmapped" is internal vocabulary ("These ledgers have no tax line yet").
- Who it hurts / when: tax time
- Severity: confuses / slows
- Recommendation: add a header sentence and rename "Unmapped" to "Needs a tax category", "(books)" to "(as recorded)", "(deductible)" to "(after IRS limits, e.g. meals 50%)". Keep the Rule column but collapse it by default.
- Covered by: none

### TAX-10: 1099 screen shows internal payee keys and tin/W-9 jargon, and "Find contractors" is a hidden prerequisite
- Where: Taxes → 1099 contractors — `taxes/ContractorsScreen.tsx:53, 94, 144-155`, `taxes/PayeeCandidates.tsx:43-80`
- What the user sees: Empty state "No 1099 contractors yet. Use Find contractors to mark the people you paid." Table "Name | Entity type | TIN | W-9 | Reportable | Excluded | Status" with Status "Exempt: corporation / Below threshold / Missing: … / Needs a 1099"; Excluded notes "Card payment 120.00; Transfer …". Under "Not 1099 contractors (N)" each person shows `p.aliasKeys.join(", ")` (e.g. "ADA CONTRACTING").
- Why it doesn't make sense now: jargon / redundancy. "TIN", "W-9", "Excluded" and the exclusion reasons are unexplained; the alias keys are raw bank-description keys. The app can already see every payee paid more than the threshold (the Year end item counts them: "N payees paid $600 or more not checked yet") but the user must press "Find contractors" and mark each one. "Reportable $0" for a flagged contractor is confusing without help.
- Who it hurts / when: tax time (January)
- Severity: confuses / slows
- Recommendation: show the "payees paid $600+ not checked yet" list directly on the screen as "Did you pay any of these as contractors? Yes / No", not behind a button. Add one line "A 1099 is a form you send to anyone you paid $600+ for work (not employees, not corporations). Ask them for a W-9 to get their tax ID." Hide alias keys.
- Covered by: none

### TAX-11: Reports have no plain-language "what this tells you"; 3 of 6 are accountant-only
- Where: Reports menu — `components/shell/nav.ts:38-47`, `reports/ReportScreen.tsx:34-38, 77-80`
- What the user sees: Menu: Balance sheet, Profit & loss, Cash flow, General ledger, Trial balance, Prior-period corrections. Each page is a title, a date range, then a table.
- Why it doesn't make sense now: missing help / navigation. The ICP needs P&L ("did I make money") and perhaps balance sheet and cash flow; General ledger, Trial balance and Prior-period corrections are for the CPA or auditors and are already in the CPA package as CSVs. No page explains itself; the pages the ICP won't use sit at the same level.
- Who it hurts / when: first run, tax time
- Severity: confuses / slows
- Recommendation: one-line subtitle per report ("Profit & loss: what came in and went out this year"; "Balance sheet: what you own and owe on a date"; "Cash flow: how cash moved between accounts"). Group General ledger, Trial balance, Prior-period corrections under an "Accountant reports" sub-heading or a single "For your CPA" entry that links to the package.
- Covered by: none

### TAX-12: Balance sheet and Trial balance show computed/accounting rows with jargon notes only on hover
- Where: Reports → Balance sheet, Trial balance — `reports/model.ts:107-110, 142-146`, `reports/TrialBalanceScreen.tsx:14, 95-100, 107`
- What the user sees: Balance sheet rows "Retained earnings", "Current year earnings" (hover note "Computed: net income before this year") and a footer "Check: Assets − (Liabilities + Equity)" with 0.00. Trial balance: columns "Code | Account | Debit | Credit", note "P&L accounts show activity since books start (not closed into retained earnings).", alert "Out of balance by …".
- Why it doesn't make sense now: jargon / leftover. The Check row and "Out of balance" are build/test assertions (the engine cannot be out of balance); to an ICP an "Out of balance" alert would be alarming and unexplainable. The "Code" column is a sort code. The notes are `note` (tooltip), invisible on touch and to most users.
- Who it hurts / when: tax time
- Severity: polish
- Recommendation: drop the Check footer for normal views (keep in CSV/test); if the TB is off, say "Something is wrong with your books: contact support", not "Out of balance by". Show the earnings note as visible small text. Hide "Code" or label it "Account number".
- Covered by: none

### TAX-13: General ledger columns and filters are accountant vocabulary
- Where: Reports → General ledger — `reports/GeneralLedgerScreen.tsx:24-45`
- What the user sees: Columns "Ledger account | Description | Contra accounts | Debit | Credit | Balance"; row text like "6200 Meals" ; a "ledger" picker.
- Why it doesn't make sense now: jargon. "Ledger account", "Contra accounts", "Debit/Credit" are not words the ICP uses; the year-end checklist links here for "No uncategorized balance" (`year-end.ts:93-107`), which means a non-bookkeeper is sent to the least friendly screen to fix a to-do.
- Who it hurts / when: tax time, month end
- Severity: confuses / slows
- Recommendation: rename "Ledger account"→"Account", "Contra accounts"→"Other side"/"Moved to/from"; for the checklist link, send to Transactions filtered to uncategorized (where the user can actually categorize) instead of the GL.
- Covered by: none

### TAX-14: Prior-period corrections report and "correcting entry" language
- Where: Reports → Prior-period corrections; Journal entry panel — `reports/PriorPeriodCorrectionsScreen.tsx:10, 82, 95-98`, `journal/EntryDetailPanel.tsx:23`, `components/ClosedPeriodNote.tsx`
- What the user sees: Title "Prior-period corrections", columns "Date | Correction | Original | Note | Lines" with "Open correction", "Statement row (held): …", lines "Meals 40.00; Checking -40.00". Empty: "A correction appears here when an entry in a closed period is fixed in the open period." Entry label "Prior-period correction".
- Why it doesn't make sense now: jargon / leftover. A report whose job is a Mercury-migration audit trail (held statement rows) gets its own nav entry; "Lines" shows raw debit/credit text. The ICP will never look here; if it is empty it is noise, if not it is unreadable.
- Who it hurts / when: rare
- Severity: polish
- Recommendation: remove from the nav; keep it only as a CSV in the CPA package (already included) and as a link from Year end when the count is above zero ("2 changes were made to locked months: see list").
- Covered by: none

### TAX-15: Every report has two export buttons, and exports are the only "share" path
- Where: P&L, Balance sheet, Cash flow, Trial balance — `reports/ReportScreen.tsx:96-120`, `reports/TrialBalanceScreen.tsx:70-92`
- What the user sees: "Export CSV" and "Export XLSX" side by side; CSV on General ledger/Tax summary/Corrections as links. No PDF or print option.
- Why it doesn't make sense now: redundant / missing. CSV and XLSX hold the same data; a non-technical owner doesn't know which to pick, and what a lender, partner or spouse wants to see is a PDF. Also the zip contains only CSVs (`package.ts:111-160`), so a CPA who opens a CSV in Excel gets no formatting.
- Who it hurts / when: tax time
- Severity: polish
- Recommendation: one "Download" button (XLSX) per report plus "Print / Save as PDF"; keep CSV in the CPA package only.
- Covered by: none

### TAX-16: Business details feeds tax screens but several fields are leftovers from Mercury import; EIN/classification gating is unclear
- Where: Settings → Business details — `settings/BusinessSection.tsx:68-82`, `settings/BusinessProfileForm.tsx:205-207`, `taxes/common.tsx:31-42`, `books-core/src/tax/year-end.ts:175-186`
- What the user sees: Rows "D-U-N-S Number" ("Not on file"; others say "Not set"), "Business activity code (NAICS)", "Registered to do business in", "Date formed", "Fiscal year end: Dec 31 (calendar year)" (hard-coded). Tax classification hint "Set this to get tax-ready reports." Tax screens without it: "No tax classification — Choose which return the business files in Settings → Business details. Tax lines follow that form." Year end "Business details complete" needs only legal name, classification, EIN, address.
- Why it doesn't make sense now: leftover / jargon. D-U-N-S, NAICS, registered states and formation fields are not used by any tax screen or the checklist (they only get printed in business-details.txt) and look like Mercury-profile mirroring; an ICP sees five fields they can't fill. The form-name labels ("S corporation (Form 1120-S)") assume the user knows their return; "Not sure" leaves Tax summary, Tax mapping and the Year-end mapping item empty with no help beyond "ask your return's first page" (hint on the form only). The empty state's button reads "Open Settings → Business details" but lands at the top of Settings, not the section.
- Who it hurts / when: first run, tax time
- Severity: confuses / slows
- Recommendation: show only legal name, structure, tax classification, EIN, address by default; put D-U-N-S, NAICS, registered states, formation under "More details (optional)". Make the NoTaxClassification empty state a 3-button picker ("S corp / LLC / Sole prop / I don't know, ask my CPA") that saves directly; link `/settings#business-details`. Unify "Not set" vs "Not on file".
- Covered by: none

---

## Things that work well
- **Year end checklist** (`taxes/YearEndScreen.tsx`): status as the words "Done" / "To do", each row links to where it is fixed, summary "N of M checks still to do for 2026", and it never blocks the download. Keep the model; just make it reachable (TAX-1) and finish the links (TAX-4).
- **CPA package concept**: one zip with a README listing files, disclaimer, checklist and masked tax IDs by default (owner decision O2). The right artifact; it only needs a better dialog (TAX-2).
- **Close dialog** lists exactly what blocks closing and each failing row has a "fix it" link filtered to the window; "Accounts reconciled" is shown without blocking (`settings/CloseDialog.tsx:76-136`).
- **Tax disclaimer and "no advice" stance** on every tax screen and Home's tax-money card ("Maslow Books doesn't calculate tax and never moves money") are honest and consistent; the estimated-tax card with due dates and "put aside" arithmetic is the most ICP-friendly tax feature.
- **Tax year picker default** (last year until Apr 15, then this year) and reports sharing the shell period with `freq`/`from`/`to` in the URL are sensible defaults needing no decision from the user.
- **Reports' drill-down** from any ledger cell into its lines (`reports/DrillDrawer.tsx`) lets a user see why a number is what it is without leaving the page.
