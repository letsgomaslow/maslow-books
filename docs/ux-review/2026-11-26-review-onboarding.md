# ONB: first run and setup review

1. The in-app wizard (Welcome → business → details → accounts → bring in data) is clear and forgiving, but the journey around it is not ICP-ready: the app is installed, seeded, upgraded and its daily sync switched on from a terminal.
2. Step 4 is a menu of four equal-weight data sources with no recommendation. Loan accounts, mistyped accounts and the books start date each dead-end, despite the copy promising otherwise.
3. Migration leftovers (Mercury mirror, `.env.local`, Dec 28 notes, "Daily sync" that is off by default) and accounting jargon (ledger, subtype, normal side, tie-out, closed through) appear on first-run screens with no explanation.

Method: read the code of every screen in the area (onboarding, accounts, chart, imports, Settings Mercury/close/taxes-filed, switcher, nav, Home attention and getting-started card, README). Nothing was run; every quote is from source. Mercury sync mechanics (Refresh accounts, Sync now, Check again, Pull again, Load statement history) are already covered by the one-button Sync redesign, so they are noted only where onboarding exposes them.

---

### ONB-1: Setup, import of existing books, daily sync and upgrades all need a terminal
- Where: README "Setup", "Run the app", "Start from scratch", "CLI", "Dec 28 refresh" — `README.md:13-30`, `README.md:150-205`; `packages/books-core/src/cli.ts`; scheduler gate `apps/books-local/server/mercury-scheduler.ts:48-50`, `apps/books-local/server/main.ts:112`
- What the user sees: nothing in the app. The README says "Requires Node 24.2 or newer", `npm install`, `npm start`, "First time: import your export with `books import --mode mirror|working`", "start the app with `BOOKS_MERCURY_SCHEDULER=on`", and "Stop the app before running CLI imports". Settings says "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)".
- Why it doesn't make sense now: leftover and dead end. An ICP user cannot install Node, run npm, stop a process or set an environment variable. Moving Mercury Books history in, refreshing the mirror, enabling the daily sync and the "database in use" lock are all terminal-only. The `.books.lock` fix is "delete `<data dir>/.books.lock` by hand".
- Who it hurts / when: first run (every non-owner user), and every upgrade.
- Severity: blocks a task (for the productised version; fine for the owner today)
- Recommendation: before this goes to other businesses, ship a double-click launcher (or a signed menu-bar app) that starts and stops the server and opens the browser. Make "start from scratch" the only path an ICP user ever sees. Keep the Mercury Books import and the Dec 28 runbook as a clearly labelled owner-only doc. Turn the daily sync on automatically once a token is connected (see ONB-4) so no env var is needed. Replace the lock message with an in-app "Maslow Books is already open in another window".
- Covered by: none

### ONB-2: Mercury Books migration artifacts show up in the product shell
- Where: business switcher, nav, onboarding guard — `packages/books-ui/src/components/shell/CompanySwitcher.tsx:13-14`, `packages/books-ui/src/components/shell/nav.ts:21-26`, `packages/books-ui/src/screens/onboarding/OnboardingFlow.tsx:73-74`
- What the user sees: a business listed as "<name> (Mercury mirror, read-only)", a nav item "Mercury comparison", and a nav comment "in Mercury's order". The mirror is a read-only copy of Mercury Books that only exists to prove parity and to compare categories "until Dec 31, 2026" (README).
- Why it doesn't make sense now: leftover and it expires. A new business has no mirror, so only the owner ever sees it. After Dec 31 the comparison has no purpose, yet it needs a removal plan or it becomes a dead nav item. "Mirror", "parity" and "comparison" are internal words.
- Who it hurts / when: first run for the owner (extra business in the picker, a second "company" that can't be set up); daily for everyone once other users exist if the item isn't hidden by default.
- Severity: confuses / slows
- Recommendation: remove after Dec 31 (nav item, the mirror company in the switcher, the `kind === "mirror"` branches). Until then, hide the mirror from the switcher unless the owner opens an "Advanced → Mercury Books comparison" entry, and rename "Mercury comparison" to "Compare with Mercury Books".
- Covered by: none

### ONB-3: Settings → Mercury shows a one-time Dec 28 / `.env.local` instruction
- Where: Settings → Mercury connection — `packages/books-ui/src/screens/settings/mercury/MercurySection.tsx:25-31`, `:66-70`
- What the user sees: a button "Import token from .env.local" (when a file named `.env.local` exists) and, after clicking it, "Token saved to your Mac's Keychain. After the Dec 28 export run, delete maslow-books/.env.local (the export script still reads it until then)."
- Why it doesn't make sense now: leftover. It is a migration note for the owner's last Mercury Books export and refers to a repo file and a script no other user has. It also gives two ways to add a token (paste, or import from a file).
- Who it hurts / when: first run for the owner only; confusing for anyone else who has a `.env.local` (any developer machine).
- Severity: polish
- Recommendation: remove the button and the advice after the Dec 28 run (or move it to the README runbook). Keep only "Add token".
- Covered by: none

### ONB-4: "Daily sync" and "every day" say something the app doesn't do
- Where: onboarding step 4 and Settings Mercury — `packages/books-ui/src/screens/onboarding/StepBringData.tsx:81`, `packages/books-ui/src/screens/settings/mercury/SyncStatus.tsx:45`, `apps/books-local/server/main.ts:112`
- What the user sees: card "Connect Mercury — If you bank with Mercury, connect it to bring transactions in every day." and a Settings subsection titled "Daily sync" with "Not synced yet".
- Why it doesn't make sense now: wrong info. The scheduler runs only when `BOOKS_MERCURY_SCHEDULER=on` ("off by default until the owner approves it after a dry run"). A user who connects Mercury gets nothing "every day"; they get a "Sync now" button. The "approve after a dry run" gate was a build-time safety and is a leftover for new users.
- Who it hurts / when: first run, then daily (they believe their books are current and they are not).
- Severity: confuses / slows
- Recommendation: default the schedule to on once a token is connected and the accounts are mapped; if it can't be, don't say "every day" and don't title the section "Daily sync". Show "Last synced 2 hours ago" and "Next sync: automatic".
- Covered by: one-button Sync (only if automatic sync becomes the default, so confirm that is in scope)

### ONB-5: Step 4 gives four equal options and no recommendation; Import never mentions Mercury
- Where: onboarding step 4 and the Import page — `StepBringData.tsx:109-135`, `packages/books-ui/src/screens/imports/ImportChooser.tsx:12-15`, `:22`
- What the user sees: "Bring in your transactions — Start with any of these, or come back later." followed by "Upload bank statements", "Upload card statements", "Add receipts", "Connect Mercury". The Import screen asks "What are you bringing in?" with only "Bank account statement", "Credit card statement" and "Receipts".
- Why it doesn't make sense now: missing help. A busy non-bookkeeper can't tell which to use: connecting the bank, uploading a PDF, or uploading a CSV all bring in "transactions". Nothing says "if you bank with Mercury, connect it and skip the rest", or "a bank CSV is faster and more accurate than a PDF". The Import page doesn't mention Mercury at all, so a Mercury user lands on a screen that looks like the only path. Receipts are not transactions, so listing them among the sources muddles the choice.
- Who it hurts / when: first run.
- Severity: confuses / slows
- Recommendation: rewrite step 4 as one question — "Where does your money move?" — with the connected-bank option first and "Recommended" on it when Mercury is available, then "or upload statements". Move receipts to a later "Next" hint. On the Import page, add one line at the top: "Bank connected? Transactions arrive on their own, so you only need this for older statements or accounts at other banks." Put a CSV-vs-PDF hint in the upload step ("CSV is exact; PDFs are read on this Mac and checked against your statement's totals").
- Covered by: Coach redesign (partly)

### ONB-6: Connecting Mercury in step 4 exposes the sync machinery
- Where: onboarding step 4 → Mercury card — `StepBringData.tsx:54-63`, `:85-91`; `packages/books-ui/src/screens/settings/mercury/AccountMapping.tsx:143-176`
- What the user sees: after "Save token" the card shows a "Maps to" table with options "Create new checking account", "Don't sync", "Suggested: … Confirm", per-account "Check again", "Refresh accounts from Mercury", then "Sync now", then "Synced. New transactions wait for your review."
- Why it doesn't make sense now: redundant. This is the four-button pattern from the Sync redesign, repeated inside first-run setup. The "Maps to" step is also a decision the app could take itself (the accounts the user just added in step 3 may already be the same accounts). "Waits for your review" leads to the same dead-end as the Settings link.
- Who it hurts / when: first run.
- Severity: confuses / slows
- Recommendation: after the token is saved, auto-add the Mercury accounts (skipping step 3 for connected users) and run one sync with a single "Connected. N accounts, M transactions — review them" message and a link to Transactions.
- Covered by: one-button Sync (auto-add accounts, one automatic sync)

### ONB-7: Loan accounts can be added but there is no way to bring a loan's data in
- Where: onboarding step 3 and the Import chooser — `StepAccounts.tsx:10-16`, `:78`; `ImportChooser.tsx:12-15`, `:48`; `packages/books-core/src/accounts/source-accounts.ts:13-20`
- What the user sees: "Add each bank account, card and loan you keep books for." and a card "Loan — Money the business owes over time". The Import chooser then only offers "Bank account statement" and "Credit card statement"; the account picker filters to `accountClass === kind`, so a Loan (or "Other") never appears. Step 4 says "Upload bank statements … checking, savings or cash accounts".
- Why it doesn't make sense now: dead end. The loan gets a ledger and an opening balance, but the only ways to change it later are manual journal entries, which an ICP user can't do, or a Mercury sync.
- Who it hurts / when: first run, for anyone with an SBA or equipment loan.
- Severity: confuses / slows
- Recommendation: say it plainly where the loan is added — "Loans don't take statements. Add the balance today and record payments from your bank account" — and make loan payments categorizable from Transactions. Or hide Loan from onboarding until there is a way to feed it.
- Covered by: none

### ONB-8: An account can't be renamed, corrected or archived
- Where: Accounts — `packages/books-ui/src/screens/accounts/AccountsScreen.tsx:65-112`; hook defined but never used: `packages/books-ui/src/api/hooks.ts:578` (`useUpdateSourceAccount`)
- What the user sees: a table with Name, Type, Institution, Account (••1234), Balance, Last import and a single "Import history" button per row. An archived account renders "(archived)", but nothing archives or un-archives one. The step-3 form is "Account type, Account name, Institution, Last 4 digits, Opening balance, Opening balance date" and then "Save account".
- Why it doesn't make sense now: dead end. A typo in the name, the last 4 digits or the opening balance (the thing most likely to be wrong at first run) cannot be fixed by the user, and an account added by mistake can't be removed.
- Who it hurts / when: first run.
- Severity: blocks a task
- Recommendation: add a row action "Edit" (name, institution, last 4) and "Archive". Let the opening balance and date be editable until the first statement posts, with a sentence saying why it locks.
- Covered by: none

### ONB-9: Two screens named "Accounts", both with an "Add account" button that do different things
- Where: Accounts and Chart of accounts — `AccountsScreen.tsx:29-33`, `packages/books-ui/src/screens/chart/ChartOfAccountsScreen.tsx:55-63`, `:93`; nav `nav.ts:27`, `:60`
- What the user sees: nav entries "Accounts" and "Chart of accounts". "Add account" on the first opens "Account type / Account name / Institution / Last 4 digits"; "Add account" on the second opens "Code / Name / Type / Subtype / Normal side / Parent account". Errors say "Could not load accounts" on both. Onboarding says "Each one gets its own ledger", and the Create-a-business dialog says "It starts with a standard chart of accounts; you can change it later."
- Why it doesn't make sense now: redundant and jargon. A non-bookkeeper who wants to add a bank account may open the Chart of accounts and be asked for a "Code", a "Subtype" and a "Normal side" (debit or credit). The two lists overlap, since each bank account is also a ledger under Assets. "Ledger", "chart of accounts" and "account" all mean different things in different places.
- Who it hurts / when: first run, then rarely.
- Severity: confuses / slows
- Recommendation: rename the first "Bank & card accounts" (nav and title, button "Add bank or card account"). Rename the second "Categories" (or "Chart of accounts (advanced)") with button "Add category", and have it say "These are the buckets your transactions are sorted into; the standard set works for most businesses." Drop "ledger" from the step-3 copy: "Each one is tracked separately."
- Covered by: none

### ONB-10: Chart of accounts form is accounting terms with no help
- Where: Chart of accounts side panel — `packages/books-ui/src/screens/chart/LedgerForm.tsx:195-260`, `packages/books-ui/src/screens/chart/ledgerOptions.ts:14-33`
- What the user sees: fields "Code", "Name", "Type" (Asset/Liability/Equity/Revenue/Expense), "Subtype" ("Current assets", "Transfers between accounts", "Uncategorized assets"…), "Normal side" (Debit/Credit), "Parent account"; table headers "Code", "Subtype", "Normal side"; hints such as "Choose a parent of the new type: a parent can be changed but not removed."
- Why it doesn't make sense now: jargon and no help. Only "Name" and maybe "Type" make sense to the ICP. Normal side is derived from the type (`defaultSide`), and the Code could be auto-numbered. The subtypes are Mercury Books' own list.
- Who it hurts / when: first run and the rare category add.
- Severity: confuses / slows
- Recommendation: default and collapse everything but Name, Type ("Money you earn" / "Money you spend" / "Things you own" / "Things you owe") and Parent. Auto-assign the code, hide Normal side and Subtype under "Advanced", and add a line under the heading: "Most businesses never need to change this."
- Covered by: none

### ONB-11: Books start date: unexplained, and the promise to change it "later in Settings" is false
- Where: onboarding step 1; Settings Company — `StepBusiness.tsx:27`, `:187`, `:194-201`; `packages/books-ui/src/screens/settings/SettingsScreen.tsx:76-82`; `CreateBusinessDialog.tsx:94`
- What the user sees: "Three things to start the books. You can change them later in Settings." and a field "Books start date — The first day you want these books to cover", pre-filled to Jan 1 of this year. In Settings, "Books start" is a static line in the Company list with no Change button; only the wizard's step 1 calls `setBooksStartDate`, and only while the server says it is `changeable`.
- Why it doesn't make sense now: wrong info and missing help. The user isn't told what to pick (start of this tax year? the day they opened the bank account? the day the data starts?), nor that it affects opening balances (step 3) and the first statement. Later in Settings they can't change it at all.
- Who it hurts / when: first run, and the first month-end when the date turns out to be wrong.
- Severity: confuses / slows
- Recommendation: add help under the field: "Usually January 1 of the year you want clean books for. Your accountant needs a full tax year, so if you're mid-year, pick this January 1 and import statements back to it." Either add "Change" to Settings → Company (while no entries exist, with the reason otherwise) or remove "You can change them later in Settings" for this field.
- Covered by: none

### ONB-12: Tax classification is asked twice, and the two ways to create a business ask different questions
- Where: onboarding steps 1 and 2; Create a business dialog — `StepBusiness.tsx:102-135`, `:202`; `packages/books-ui/src/screens/settings/BusinessProfileForm.tsx:195-205`; `CreateBusinessDialog.tsx:67`, `:88-95`; `packages/books-ui/src/screens/settings/businessProfile.ts:19-25`
- What the user sees: step 1: "Tax classification" with the options "Reported on owner's personal return (Schedule C)", "Partnership return (Form 1065)", "S corporation (Form 1120-S)", "C corporation (Form 1120)", "Not sure yet". Step 2 then shows the same "Tax classification" (and legal name) in the long form. Businesses → "Create a business…" asks only name and start date and sends the user to `/onboarding/details`, skipping the tax question entirely.
- Why it doesn't make sense now: redundant and inconsistent. A "Not sure yet" answer or a skipped step 2 leaves the "Business details" checklist item undone with no explanation. Form numbers are jargon for someone who doesn't know their return. The checklist item (`GettingStartedCard.tsx:51`) needs a known classification, so a user who says "Not sure yet" sees it stay "Not yet" forever.
- Who it hurts / when: first run.
- Severity: confuses / slows
- Recommendation: ask it once, in step 1, phrased as a plain question — "How is your business taxed? (It's on your last tax return: 1120-S = S corp, Schedule C = sole proprietor.)" Reuse the same step-1 form in the Create dialog so both paths match.
- Covered by: none

### ONB-13: Step 2 is a 12-field legal profile in the middle of first run
- Where: onboarding step 2 — `packages/books-ui/src/screens/onboarding/StepDetails.tsx:45-70`, `BusinessProfileForm.tsx:160-260`
- What the user sees: "Business details — Your accountant and the tax reports use these. Skip anything you don't have handy." then Legal business name, Trade name (DBA), Legal structure, State of formation, Date formed, Tax classification, EIN, "D-U-N-S Number (optional)", "Business activity code (NAICS)", full address, "Registered to do business in", and a "Skip for now" button next to "Save and continue".
- Why it doesn't make sense now: a decision the app could defer. Nothing in the first week needs a D-U-N-S number or NAICS code. A busy user will either abandon the step or dig for documents. The step also appears before accounts, which is the thing that gives the books value.
- Who it hurts / when: first run.
- Severity: polish
- Recommendation: make this step the last, or drop it from the wizard and surface "Add business details" from tax time and the CPA package. If kept, show only legal name, EIN and address, with "More details" collapsed.
- Covered by: none

### ONB-14: "Getting started" checklist is a nudge with inconsistent links and a local-only dismiss
- Where: Home — `packages/books-ui/src/screens/onboarding/GettingStartedCard.tsx:8`, `:49-64`, `:100-104`
- What the user sees: "Getting started — 3 of 5 left", items "Business details / Accounts added / First statement imported / Transactions reviewed / Rules created", each with "Done" or "Not yet" and links "Add business details", "Add an account", "Import a statement", "Review transactions", "Create a rule", plus "Finish setting up <name>" (only when setup wasn't finished) and a "Dismiss" button.
- Why it doesn't make sense now: several problems:
  - "First statement imported" links to `/import` even if Mercury sync brought the transactions (the item is marked done from the books, but when it isn't done a Mercury user is sent to the wrong place).
  - "Add business details" goes to `/settings`, not to the edit form.
  - "Rules created" is optional and unexplained ("Create a rule" means nothing to a first-time user), yet it keeps the card at "1 of 5 left".
  - The dismissal is stored in the browser's `localStorage`, so another browser or a cleared profile brings it back.
  - It never says what comes next once all are done.
- Who it hurts / when: first week.
- Severity: confuses / slows
- Recommendation: link each item to the exact action (open the edit panel; Mercury connect when the user said they bank with Mercury). Replace "Rules created" with a one-line explainer shown after the first review: "Next time this vendor shows up, it's categorized for you." Store dismissal on the business. Finish with a "You're caught up. Next: send your CPA the year-end package" hand-off.
- Covered by: Coach redesign

### ONB-15: "Finish setup" leaves no sense of what to do next
- Where: onboarding step 5 — `packages/books-ui/src/screens/onboarding/StepDone.tsx:22-25`, `StepBringData.tsx:136-140`
- What the user sees: a heading "You're set up" and a status line "Finishing setup, then opening Home…" for a moment, then Home. "Finish setup" is available with nothing imported.
- Why it doesn't make sense now: missing help. The done screen is a flash with no summary ("2 accounts added, 148 transactions waiting for review") and no next step. The user lands on a Home whose cards are empty for "last month" if nothing was imported, with no explanation that empty is expected.
- Who it hurts / when: first run.
- Severity: polish
- Recommendation: hold the done screen with a real summary and one primary button: "Review your 148 transactions" (or "Add your first statement" when there are none).
- Covered by: Coach redesign

### ONB-16: The Import flow asks the app's questions, not the user's
- Where: Import chooser and upload — `ImportChooser.tsx:12-46`, `:56-95`; `packages/books-ui/src/screens/imports/UploadStep.tsx:73-77`
- What the user sees: "What are you bringing in?" (Bank account statement — checking, savings or cash (CSV or PDF) / Credit card statement (CSV or PDF) / Receipts), then "Which account?" or "Which card?", then "Choose statement files (CSV or PDF)". "Each file becomes its own import, uploaded in turn." Then a mapping step "Which columns hold what?", "Date format", "In the Amount column: Money out is negative", "Remember for this account".
- Why it doesn't make sense now: the kind (bank or card) is already known from the account, so the first question is redundant. An account picker sits before a file the user may not have chosen yet. The sign and date-order questions (a card CSV and a bank CSV mean opposite things) need an example to be answerable. Receipts are not statements (a different place in nav, a different flow), so a tile for them here confuses the choice. "Import" in the nav, "Import history" in Accounts, "Review import" and "Discarded / Undone" all use the word "import" for different things.
- Who it hurts / when: first run, then month end.
- Severity: confuses / slows
- Recommendation: make the first step "Which account is this for?" with the accounts (and "+ Add an account") and infer bank or card from it. Allow dropping the file first and asking for the account after. Remove the Receipts tile (it has its own nav item). In the sign question show a real row from the file: "Your file lists 'COFFEE SHOP 4.50' — is that money out or money in?"
- Covered by: none

### ONB-17: The statement review screen is a wall of accounting words and always-on zero counts
- Where: Review import — `packages/books-ui/src/screens/imports/TieOutPanel.tsx:117-118`, `:87-105`; `ReviewScreen.tsx:28-35`, `:96-106`, `:150`, `:257`; `packages/books-ui/src/screens/imports/HeldRows.tsx:98-115`
- What the user sees: panel "Tie-out" with "Ties out", "Off by 5.00 — first difference at row 12", "Statement ending". A footer "42 rows to post · 0 duplicates · 0 possible duplicates · 0 held" next to a button "Post 42 transactions". Blocked reasons "The statement doesn't tie out yet.", "Another import has taken a transfer's other side: review the transfers.", "Acknowledge the skipped lines." A result "1 earlier payment moved to Credit Card Payments in Transit". A panel "Held: closed period".
- Why it doesn't make sense now: jargon, and counts the user can't act on. "Tie-out" is the app's name for a good idea ("the numbers match your statement") and deserves a plain heading. "Rows" and "transactions" are used for the same thing, "held" and "possible duplicates" show as zeroes, and "Credit Card Payments in Transit" is a ledger name leaking into the summary. "Closed period" and "close date" are not introduced anywhere for a new business.
- Who it hurts / when: first run (first statement), then monthly.
- Severity: confuses / slows
- Recommendation: rename the panel "Does it match your statement?" with "Yes — beginning $1,000 + activity $209.75 = ending $1,209.75" and a "?" with one line on why we check. Show counts only when non-zero, use "transactions" everywhere, and rewrite the post summary as "Added 42 transactions. 2 card payments were matched to your checking account." Rephrase "Held: closed period" as "Too old to add (your books are locked through {date})".
- Covered by: none

### ONB-18: An unfinished import is easy to lose
- Where: Home attention card, Accounts → Import history, import statuses — `packages/books-ui/src/screens/home/HomeScreen.tsx:104-115`, `:122-146`; `AccountsScreen.tsx:53-59`, `:100-107`; `packages/books-ui/src/screens/imports/ImportHistory.tsx:13-18`, `:68-77`; `ReviewScreen.tsx:257`
- What the user sees: Home "Needs attention" lists unreviewed transactions, tasks and Mercury batches, but not statements uploaded and left in review. The only way back is Accounts → a row's "Import history" button → "Continue review". Statuses read "In review", "Posted", "Discarded", "Undone", and "Undo" is offered only here.
- Why it doesn't make sense now: dead end. A user who uploads three statements, reviews one and closes the tab has two imports sitting in "In review" with no pointer, and Home says nothing needs attention. Import history is per account only, so there is no single "what have I imported" list. "In review" is also the word Mercury users are about to see renamed "Waiting for your OK".
- Who it hurts / when: first run (several statements in a row), month end.
- Severity: confuses / slows
- Recommendation: add "Statements waiting for your OK: 2" to Home (linking to the first) and show unfinished imports at the top of the Import page ("Continue where you left off"). Use "Waiting for your OK" consistently once the review-link fix lands. Move "Undo" next to the import in a global history list.
- Covered by: review-link fix (Mercury batches only; manual uploads aren't covered)

### ONB-19: Welcome and demo: clear, but the path from demo to your own books is hidden
- Where: Welcome, Demo banner, switcher menu — `packages/books-ui/src/screens/onboarding/WelcomeScreen.tsx:16-24`, `packages/books-ui/src/components/shell/DemoBanner.tsx:5-16`, `CompanySwitcher.tsx:112-122`, `OpenDemoAction.tsx:49-60`
- What the user sees: "Welcome to Maslow Books — Keep your business's books on this Mac. Bring in bank and card statements; every number ties out before it lands." Buttons "Set up your business" and "Explore the demo business". In the demo, a banner "Demo business — sample data, not real books" with "Exit demo mode"; the Businesses menu offers only "Exit demo mode" and "Reset demo…" (no "Create a business…").
- Why it doesn't make sense now: mostly fine; two small problems. "every number ties out before it lands" is the jargon from ONB-17 on the very first screen. And while exploring the demo, "Set up my own business" is not offered anywhere: the user has to know to press "Exit demo mode" and then find Welcome. Demo and real data being separate with a loud banner is good.
- Who it hurts / when: first run.
- Severity: polish
- Recommendation: replace the lead with "Keep your books on this Mac. Upload a statement and see where you stand in minutes." Add "Set up my own business" beside "Exit demo mode" in the banner.
- Covered by: none

### ONB-20: Close date, "Closed through" and "Taxes filed through" are shown before they mean anything
- Where: header, Settings — `CompanySwitcher.tsx:65-67`; `packages/books-ui/src/screens/settings/SettingsScreen.tsx:92-105`, `:118-139`; `packages/books-ui/src/screens/settings/TaxesFiledDialog.tsx:13-14`, `closeShared.tsx:52`
- What the user sees: a permanent header chip "No closed periods", then in Settings "Month close — No period is closed yet." with "Close books through…", and "Taxes filed through: Not set" with "Years up to this date can't be reopened. Update this each year after you file your taxes." The "Change" button for that row is hidden until a close date exists (`!company.closeDate`) with no explanation. Changing it earlier requires typing a date like "2025-12-31" ("Type 2025-12-31 to confirm").
- Why it doesn't make sense now: jargon and a dead end. "Close", "locked", "reopen" and "filed through" are bookkeeping states a new user has no use for in week one. The instruction to "Update this each year" sits beside a missing button. Typing an ISO date to confirm is heavy for the ICP, though rare.
- Who it hurts / when: first run (the chip), tax time (the date).
- Severity: polish
- Recommendation: hide the header chip until the first close. Explain Month close in one line: "When a month is done and reconciled, close it so it can't change by accident." Show the "Taxes filed through" row only after the first close, with the button visible. Replace "type the date" with a checkbox confirm.
- Covered by: none

### ONB-21: Settings "Business details" and "Company" overlap, with an env-var note
- Where: Settings — `SettingsScreen.tsx:18`, `:76-82`; `BusinessSection.tsx:39-47`, `:70-82`
- What the user sees: two sections about the same thing. "Business details" has "Legal business name", "Fiscal year end — Dec 31 (calendar year)" and the buttons "Edit details", "Rename business", "Fill from Mercury". "Company" has "Name", "Books start", "Accounting basis — Cash", "Data folder — Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)", "Books closed through", "Taxes filed through". "Rename business" changes the name in the switcher but not the legal name, so there are two names.
- Why it doesn't make sense now: redundant, jargon, and a developer note. "BOOKS_DATA_DIR" and a repo path are meaningless to the ICP; "Accounting basis: Cash" and "Fiscal year end" are fixed facts shown as if editable.
- Who it hurts / when: first run, rare.
- Severity: polish
- Recommendation: merge into one "Business" section (names, tax classification, books start, basis). Move "Data folder" to an "About / backups" line with "Open folder" and drop the variable name. Add a short line "Your books are stored on this Mac in …" with a button that reveals it.
- Covered by: none

### ONB-22: The wizard hides the nav, then sends you into screens that have it
- Where: onboarding → Import/Receipts — `packages/books-ui/src/components/shell/AppShell.tsx:25-26`; `StepBringData.tsx:46-52`, `:119`, `:126`, `:132`; `ImportChooser.tsx:97-105`
- What the user sees: the wizard has no left nav ("setup has one way forward"). "Upload a bank statement" opens `/import?kind=bank&setup=1`, a full page with the whole nav and a small "Back to setup" link at the top right.
- Why it doesn't make sense now: navigation. After uploading and reviewing, the next step is "Post", not "back to setup", so the user ends on a review screen with nothing leading back to step 4's "Finish setup" except that small link. Setup state is also not saved on the business until the final step, so leaving mid-way depends on the Home "Finish setting up" link in ONB-14.
- Who it hurts / when: first run.
- Severity: polish
- Recommendation: after Post in setup mode, show "Back to setup" as the primary action in the posted summary instead of the header link.
- Covered by: none

---

## Counts
22 findings: blocks a task 2 (ONB-1, 8); confuses / slows 13 (ONB-2, 4, 5, 6, 7, 9, 10, 11, 12, 14, 16, 17, 18); polish 7 (ONB-3, 13, 15, 19, 20, 21, 22).

## Things that work well
- Onboarding is one question per screen with an explicit "Step n of 4" list, every state spelled out in words, a Skip on every optional step, and a resume point that picks up where setup left off (`OnboardingFlow.tsx:22-65`). Keep this shape.
- Welcome offers a demo with sample data and a loud banner plus a clear "Exit demo mode", and the demo is built through the real import pipeline, so what the user tries is what they will get (`WelcomeScreen.tsx`, `DemoBanner.tsx`).
- Mercury token help is concrete and safe-sounding: exact menu path, "Read Only", "Maslow Books never moves money or changes anything in Mercury", the 45-day expiry note, and a masked token that never comes back (`TokenSteps.tsx`, `TokenDialog.tsx`).
- The import tie-out idea itself (beginning + transactions = ending, with the first row where it breaks) is the app's real accuracy promise, with scan detection, duplicate skipping and an explicit Post. The logic is right; only the words need softening (ONB-17).
- Opening-balance hints already adapt to the account kind ("the amount owed" for cards and loans versus "the account balance") and account setup is plain language ("Everyday business banking", "Cards you pay off") (`StepAccounts.tsx:10-16`, `AccountForm.tsx:147`).
- Errors during setup name what failed and offer a retry ("Could not finish setup: …" with "Try again"; the business is never created twice on a retry).
