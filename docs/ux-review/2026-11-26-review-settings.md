# SET: Settings, AI, admin and everything outside the screens

Summary line 1: Settings is a single long page of 8 sections in builder's order (details, tax money, Mercury, AI, Company, Month close, Tags). Two of them (Company, AI "Test a run" and Usage) are leftovers or developer tools.
Summary line 2: The biggest gaps are outside the screens. If the server is down or the data folder is locked, the app just says "Loading…" forever. There is no backup, no start/stop story and no in-app way to load history. Every setup step for a Mercury Books migration is terminal-only.
Summary line 3: The "Daily sync" copy is wrong while the scheduler is off, and AI is never offered during setup, so an owner never learns that scanned PDFs or receipts need it.

All paths below are relative to `/Users/kesh/Documents/CodeVault/maslow-books` at 79c8cca. Code only; nothing was run, and no `.data/` or `.env*` file was read.

---

### SET-1: Server down or data folder locked shows "Loading…" forever
- Where: every screen when `/api/companies` fails — `packages/books-ui/src/api/provider.tsx:121` (exposes `error`), `components/shell/AppShell.tsx:33` (the only reader of `error`; it just skips the redirect), `screens/home/HomeScreen.tsx:56-70`, `screens/settings/SettingsScreen.tsx:41`, `api/client.ts:192` (a `fetch` that throws is not caught or reworded)
- What the user sees: Home shows "Loading…" (the dashboard query has no business id, so it stays pending). Settings shows "Loading company…". The header is empty. If the browser tab is left open after the server stops, the user sees "Failed to fetch" inside things like "Could not load the dashboard: Failed to fetch".
- Why it doesn't make sense now: dead end — nothing says "Maslow Books isn't running" or "your books can't open", and there is no Try again. The `LoadFailure` / `RetryButton` pattern exists in `components/LoadFailure.tsx` but isn't used for the one query everything depends on.
- Who it hurts / when: daily; the first time the Mac restarts, the terminal is closed, or a second copy of the app is started.
- Severity: blocks a task
- Recommendation: add — a full-page "Can't reach Maslow Books" state when the companies query errors, with plain causes and next steps ("It may have been closed. Start it again from <how>"), plus Try again. Reword `Failed to fetch` to "Can't reach Maslow Books".
- Covered by: none

### SET-2: "Database in use" and migration failures only appear in a terminal
- Where: `apps/books-local/server/main.ts:99-105` (locked: `console.error("books: …")` then `process.exit(1)`); `main.ts:128-131` (any other start-up failure, including a failed migration); `packages/books-core/src/db/client.ts:166-169`; README "Data" section ("delete `<data dir>/.books.lock` by hand")
- What the user sees: the browser just won't load (see SET-1). The reason is in a terminal window the user may not have open. The README's fix is to delete a hidden lock file by hand.
- Why it doesn't make sense now: dead end — the failure is invisible to a non-technical owner, and the recovery is a file-system step.
- Who it hurts / when: first run, after a crash or power loss, after an update.
- Severity: blocks a task
- Recommendation: default it — on a stale lock (process gone) take it over automatically; the code already does that when the PID is readable. Treat "no readable pid" as stale too after a short wait. Serve a tiny "Maslow Books is already open in another window / could not start: <plain reason>" page from a minimal fallback server instead of exiting.
- Covered by: none

### SET-3: No in-app backup, export-everything or restore
- Where: no such screen; the only backup guidance is README "Dec 28 refresh" step 2 (`cp -R .data/books.db .data/books.db.backup-2026-12-28`). Migrations run on every start (`packages/books-core/src/db/client.ts:166`) with no backup first.
- What the user sees: nothing. Settings → Company says "Data folder: Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)".
- Why it doesn't make sense now: missing help — an owner whose only copy of the books lives in a hidden folder on one Mac has no way to protect it, move it to a new Mac, or hand it to the CPA as a whole. Tax-time reliance on this data makes it the worst gap. Updates that migrate the database run with no safety net.
- Who it hurts / when: tax time, a new laptop, any update.
- Severity: blocks a task (for the product version; confuses for the single owner)
- Recommendation: add — Settings → "Your data" with: the real path and a "Show in Finder" button, "Back up now" (copies to a folder of choice), a last-backup date, an automatic copy before any migration and weekly, and "Restore from a backup".
- Covered by: none

### SET-4: "Data folder" row shows an environment-variable note, not the folder
- Where: Settings → Company — `screens/settings/SettingsScreen.tsx:18` (`DATA_FOLDER_NOTE`), `:80`
- What the user sees: "Data folder — Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)"
- Why it doesn't make sense now: jargon — an env-var name a non-developer has never set, and a relative path. It also names only the database folder; uploaded statements and receipts live in a second folder (`BOOKS_FILES_DIR`, README "Data"), which the screen never mentions. The code comment says the API "does not expose filesystem paths".
- Who it hurts / when: rare, but it is the only answer to "where are my books?"
- Severity: confuses / slows
- Recommendation: replace — expose the absolute paths from the server and show "Your books are saved at /Users/…/.data (statements and receipts in …/files)" with a Show in Finder button (see SET-3).
- Covered by: none

### SET-5: "Company" section repeats "Business details" and uses a third word
- Where: Settings — `screens/settings/SettingsScreen.tsx:75-110` ("Company"), `BusinessSection.tsx:39` ("Business details"); header select label `components/shell/CompanySwitcher.tsx:52` ("Company"), menu button "Businesses" (`:151`)
- What the user sees: two sections, "Business details" (legal name, EIN…) and "Company" (Name, Books start, "Accounting basis: Cash", Data folder, "Books closed through", "Taxes filed through"). Elsewhere they are "businesses" in menus and "Company" in the dropdown.
- Why it doesn't make sense now: redundant — "Name" appears in both (and "Rename business" sits in the other section). "Company" and "Business" mean the same thing to the owner. "Accounting basis: Cash" and "Fiscal year end: Dec 31 (calendar year)" (`BusinessSection.tsx:81`) are fixed text that cannot be changed, shown as if they were settings.
- Who it hurts / when: first run and whenever someone hunts for "where do I change X?"
- Severity: confuses / slows
- Recommendation: merge — one "Your business" section: name, legal details, books start, and "Books closed through / Taxes filed through" moved under Month close (SET-8). Use "business" everywhere (change the select's hidden label and the dropdown). Show "Cash basis" and "Calendar year" as one muted line with help text, not as rows.
- Covered by: none

### SET-6: "Test a run" and the Usage table are developer tools in the owner's Settings
- Where: Settings → AI providers — `screens/settings/ai/ProviderRow.tsx:117-126` ("Test a run", "Testing…", "Test run worked." / "Test run failed: …"); `ai/UsageSummary.tsx:38-70` (columns Provider / Runs / Failures / Tokens in / Tokens out / Cost); `ai/AiProvidersSection.tsx:62-64`
- What the user sees: per provider, "Check again" and "Test a run" side by side; below the choices a table "AI usage, last 30 days" with "Tokens in", "Tokens out", costs like "$0.42 est. · 2 not reported · included in your subscription".
- Why it doesn't make sense now: leftover — "Test a run" exists because there was no safe way to try a provider while building (it is disabled for the mirror and disabled until the provider is on). "Check again" already tells the user whether it works. Tokens and failures are an engineer's numbers; a non-bookkeeper can't act on them, and "est." and "not reported" cost strings read like a bill that may or may not be real.
- Who it hurts / when: first run of AI setup (what do I press?), later when the table is mistaken for a charge.
- Severity: confuses / slows
- Recommendation: remove "Test a run" (let "Check again" do a real tiny request and say "Works" or the plain reason). Remove the Usage table, or reduce it to one line when it matters: "Used 14 times this month, about $0.30 on your API key" and nothing for subscription providers.
- Covered by: none

### SET-7: AI settings ask the owner to choose between 6 providers and 4 selectors before they know what AI is for
- Where: Settings → AI providers — `ai/AiProvidersSection.tsx:20-21` (`AI_INTRO`), `:121-137`; `ai/TaskChoices.tsx:86-117` ("Which provider does what": "Default provider", "Reading statements", "Reading receipts", "Suggesting categories"); `ai/ProviderRow.tsx:6-13, 23-27, 147-169` (status words, "Reads PDFs · Reads images · Reports usage", Model select)
- What the user sees: "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on." Then "On this Mac (your subscription)" with "Claude Code (your Claude subscription)", "Codex (your ChatGPT plan)", "Gemini CLI — Detected — not supported yet"; "API keys" with Anthropic, OpenAI, Gemini; each with a "Use" switch that is disabled until "Connected", version, "Reports usage", a Model dropdown; then four dropdowns.
- Why it doesn't make sense now: jargon and too many decisions — "CLI", "Terminal", "API key", "Model", "Reports usage" and "Reads images" mean nothing to the ICP. The intro mentions only statements and receipts; the third use (category suggestions) appears only in the dropdown list. The three "which provider does what" dropdowns exist for a user running several providers at once, which an owner won't do. The unsupported "Gemini CLI" row is noise. The switch is greyed out with no explanation until the provider is "Connected".
- Who it hurts / when: first time AI is wanted; scanned PDFs and receipts depend on it.
- Severity: confuses / slows
- Recommendation: default it and cut — lead with the benefit ("Let Maslow Books read scanned statements and receipts and suggest categories. Your files go to the company you choose, only when you ask") and one choice: "Use my Claude subscription / Use my ChatGPT plan / Paste an API key". Turning a working provider on makes it the default for everything. Hide model pickers, capability text and per-task selectors under "Advanced". Don't list the unsupported Gemini CLI. When the switch is off, say why ("Sign in first: run `claude` in Terminal").
- Covered by: none

### SET-8: AI is never offered during setup, and the dead-end hints send people to a Terminal
- Where: onboarding has no AI step (`screens/onboarding/*`); scanned-PDF hint `screens/imports/AiOfferAction.tsx:8-20`; receipts `screens/receipts/ReceiptUpload.tsx:14-15`; `core/ai/cli/codex.ts:34` ("Run `codex login` in Terminal"), `cli/claude-code.ts:65` ("Run `claude` once in Terminal and sign in"), shown on the provider row and in the key dialog description (`ai/KeyDialog.tsx:56`)
- What the user sees: when they upload a scanned statement or a receipt: "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)." The link leads to the long page in SET-7, and the sign-in hint tells them to open Terminal.
- Why it doesn't make sense now: missing help and dead end — AI is the main time-saver (receipt reading and scans), yet nobody is told it exists until they hit a wall; then the next step needs a terminal command. There is no "what happens when AI is off" in plain words: manual entry is mentioned for receipts only.
- Who it hurts / when: first run (onboarding), first scanned PDF, first receipt.
- Severity: confuses / slows
- Recommendation: add — an optional onboarding step "Save typing: let AI read your receipts and scans" with the one-choice control from SET-7; make the hint a link that opens that control right there (a side panel) rather than navigating to Settings; wrap the Terminal commands in "Open Terminal and paste: `claude`" with a copy button.
- Covered by: Coach redesign (the Coach concept has an AI helper; this is the setup half)

### SET-9: A failed AI run looks like a "Connected" provider with a sentence bolted on
- Where: `ai/lastRun.ts:8-33`; shown in `ai/ProviderRow.tsx:77-83`
- What the user sees: "Connected · last run failed (The AI provider took too long to answer) on November 24, 2026 · Version 2.1.4"
- Why it doesn't make sense now: confuses — "Connected" and "failed" in one line; no next step beside it ("Check again" is a different button and the error mapping says "Try again in a few minutes" only for one code). The error text for `AUTH_FAILED` says "didn't accept the sign-in or key" but doesn't say which setting to touch.
- Who it hurts / when: after the first failed receipt or scan.
- Severity: polish
- Recommendation: rename to "Needs attention: the last read failed (took too long). Try again" with a button; clear it when a run succeeds.
- Covered by: none

### SET-10: "Mercury connection" section is a migration console, with a one-time `.env.local` import
- Where: Settings → Mercury connection — `screens/settings/mercury/MercurySection.tsx:25-32, 59-92`; `TokenSteps.tsx:19-21`; `AccountMapping.tsx`; `SyncStatus.tsx`
- What the user sees: buttons "Add token / Replace token", "Import token from .env.local", "Test connection", "Remove token"; then "Accounts" table (Mercury account / Last 4 / Maps to / Status), "Refresh accounts from Mercury"; then "Daily sync" with "Sync now"; after the import: "Token saved to your Mac's Keychain. After the Dec 28 export run, delete maslow-books/.env.local (the export script still reads it until then)."
- Why it doesn't make sense now: leftover — "Import token from .env.local" and its advice exist only for the owner's own migration from Mercury Books and mean nothing to a second business. "Test connection" and "Remove token" are developer verbs (connecting already tests the token). The Mercury-account-to-books-account mapping table, "Refresh accounts from Mercury", "Sync now" and "Daily sync" are what the one-button Sync redesign replaces.
- Who it hurts / when: first run; every time the token changes.
- Severity: confuses / slows
- Recommendation: remove the `.env.local` import (it is expiring, and only ever for the owner's own files); fold "Test connection" into saving the token ("Saved. Connected to <org>"); keep the token field plus "Disconnect Mercury". Everything else follows the Sync redesign.
- Covered by: one-button Sync (for accounts, sync, mapping); the rest none

### SET-11: "Daily sync" and "keeps it in use" are wrong when the scheduler is off
- Where: `screens/settings/mercury/SyncStatus.tsx:46` (h3 "Daily sync"); `TokenSteps.tsx:19-21` ("Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use."); `components/shell/SyncIndicator.tsx`; `apps/books-local/server/main.ts:112-113`; `server/mercury-scheduler.ts` (`schedulerEnabled`: only when `BOOKS_MERCURY_SCHEDULER=on`); README "Mercury daily sync"
- What the user sees: a "Daily sync" panel and a header line "Synced 2 h ago", suggesting it syncs every day on its own.
- Why it doesn't make sense now: wrong info — the schedule is off unless the app is started with an environment variable the user can't set from the app (decided in `docs/superpowers/plans/2026-11-22-plan-3-outcome.md:46`, "until the owner approves the dry run; the default flips afterwards"). The only way to get a day's transactions is the "Sync now" button. If the owner forgets for 45 days the token silently dies, which the screen says cannot happen. Nothing in the app says the schedule is off, and the app only syncs while it is open (the Mac must be awake, the app running).
- Who it hurts / when: daily; the day a month is closed on stale data.
- Severity: confuses / slows
- Recommendation: default it — turn the schedule on by default once the dry run is accepted (the plan says this was intended), and remove the env var. Until then, reword to "Syncs when you press Sync now" and drop the 45-day reassurance. Say plainly: "Syncs while Maslow Books is open".
- Covered by: one-button Sync (automatic sync)

### SET-12: Internal sync words in the Mercury status text ("staged", "card sign")
- Where: `screens/settings/mercury/syncText.ts:3-14`; `SyncStatus.tsx:56-58`; header `indicatorText` (`syncText.ts:51-57`)
- What the user sees: "Paused: card sign", "Waiting for first statement check: review 12 staged", "Needs mapping", "Sync paused — see Settings", "2 synced batches need your review".
- Why it doesn't make sense now: jargon — "card sign" (whether Mercury reports card charges as positive or negative), "staged" and "batches" are internal. The header indicator sends the owner to Settings, not to the item they must act on.
- Who it hurts / when: first sync, daily.
- Severity: confuses / slows
- Recommendation: rename and merge — one "Needs you" line on Home with plain words ("12 new Mercury transactions are waiting for your OK").
- Covered by: one-button Sync, review-link fix

### SET-13: "Month close" in Settings is a monthly job buried at the bottom, and "Taxes filed through" is unexplained
- Where: Settings → Company / Month close — `screens/settings/SettingsScreen.tsx:92-106, 118-139`; `CloseDialog.tsx:64-80`; `ReopenDialog.tsx:33`; `TaxesFiledDialog.tsx:12-13` (`TAXES_FILED_NOTE`)
- What the user sees: "Month close — No period is closed yet." / "Entries dated on or before … are locked; fix them with a correcting entry." Buttons "Close books through…", "Reopen period". In Company: "Taxes filed through: Not set — Years up to this date can't be reopened. Update this each year after you file your taxes."
- Why it doesn't make sense now: navigation and jargon — closing is a month-end habit and a precondition for Year end and the CPA package, yet it lives in Settings, below AI and Mercury, after a section named "Company". "Correcting entry" is bookkeeper vocabulary. "Taxes filed through" is a second lock the owner must manage by hand, with a reopen refusal ("so nothing can be reopened. To reopen, change 'Taxes filed through' first") that points at a different control. The close checklist links correctly to where each item is fixed, which is good.
- Who it hurts / when: month end, tax time.
- Severity: confuses / slows
- Recommendation: link to Y — move "Close books through…" to Home's month-end card ("November is ready to close") and the Year end screen; leave Settings with a one-line status linking there. Rename "correcting entry" to "a fix dated today" in the lock sentence, and put "Taxes filed through" beside Year end.
- Covered by: Coach redesign (the month-close ritual)

### SET-14: Settings order and length follow how the features were built
- Where: `screens/settings/SettingsScreen.tsx:34-44`
- What the user sees: one page, no table of contents, in this order: Business details, Tax money, Mercury connection, AI providers, Company, Month close, Tags. "Tax money" (amounts the CPA gave) comes before the bank connection and the connection precedes the business basics.
- Why it doesn't make sense now: navigation — the order doesn't match "who am I → connect my bank → tax → helpers → rarely used". Anchor links exist (`Section id`) but nothing offers them on the page. Tags are the only editor of a list the owner uses daily and are last.
- Who it hurts / when: first run (what do I do first here?).
- Severity: polish
- Recommendation: reorder: Your business, Connections (Mercury, AI), Taxes (tax money, taxes filed), Tags, Your data (SET-3), with a short sticky list of those names at the top. A first-run "Next step" line at the top ("Add your business details, then connect your bank").
- Covered by: none

### SET-15: "Mercury mirror" is a migration artifact shown to the user as if it were a business
- Where: `components/shell/CompanySwitcher.tsx:12-26`; `AppShell.tsx:15, 62-67` (`MIRROR_BANNER`); `screens/settings/TagsSection.tsx:41` and `TaxMoneySection.tsx:85` ("The Mercury mirror is read-only."); `api/provider.tsx:26`; README "Mercury mirror"
- What the user sees: in the business dropdown, "Mercury Books (Mercury mirror, read-only)" next to the real business; on selecting it a banner "Mercury mirror — read-only copy for comparison"; in Settings "The Mercury mirror is read-only."
- Why it doesn't make sense now: leftover and jargon — "mirror" is a copy of Mercury Books' ledger kept only to prove the new books match to the cent (parity) and to feed the "Mercury comparison" screen. It has no purpose after Mercury Books ends (2026-12-31) and is meaningless to anyone who never used Mercury Books. It is created only by the CLI, so no new customer will ever see it, but the owner will keep seeing it in the dropdown, and every screen carries "if mirror" branches.
- Who it hurts / when: daily (it is an extra pick in the header); after Dec 31 it is pure clutter.
- Severity: confuses / slows
- Recommendation: remove from the dropdown now (reach the comparison only through the "Mercury comparison" nav item, which is already conditional); delete the mirror company, the banner and the "read-only" wording after Dec 31 once the final parity run is done and kept as a file.
- Covered by: none

### SET-16: "Businesses" menu mixes create, demo, and demo-mode toggles
- Where: `components/shell/CompanySwitcher.tsx:98-110, 141-152`; `OpenDemoAction.tsx`; `DemoBanner.tsx:5`; `demoMode.ts`
- What the user sees: in the header, a dropdown of businesses, a small "Closed through November 30, 2026" line, and a button "Businesses" opening "Create a business…" / "Open the demo business". In demo mode the menu becomes "Exit demo mode" / "Reset demo…" and the dropdown lists only demos, with a banner "Demo business — sample data, not real books".
- Why it doesn't make sense now: redundant and confusing — a select to switch plus a second button to add is two controls for one idea. "Demo mode" is a hidden toggle stored per browser (`maslow-books.demoMode`) that hides the owner's real businesses from the dropdown until "Exit demo mode". The demo shares the header with real books, so the owner can click into it and forget. Single-business owners (the ICP) see a "Businesses" button for something they will never do.
- Who it hurts / when: first run (the demo is a good idea, but its entry is hidden under "Businesses"); daily (header noise).
- Severity: polish
- Recommendation: merge — put "Create a business…" at the bottom of the dropdown (single-business users see a plain name with a small menu), keep the demo only on Welcome and in Help, and keep "Exit demo mode" only in the banner. Rename the header's "Closed through …" to "Books locked through …" with a tooltip, or move it to Home.
- Covered by: none

### SET-17: CLI-only tasks the owner must run in a terminal (one list)
- Where: `packages/books-core/src/cli.ts:33-39` (usage), `:248-262` (`cmdBackfill`); README "CLI" and "Dec 28 refresh"; `scripts/mercury-books-export/export.ts`; `package.json` scripts
- What the user sees: README steps that must be typed in order: "Stop the app", `cp -R .data/books.db .data/books.db.backup-2026-12-28`, `node --env-file=.env.local scripts/mercury-books-export/export.ts`, `npm run books -w packages/books-core -- changes --export <new>`, `… import --mode mirror --export <new>`, `… backfill`, `… parity --export <new>`, then restart. Day to day: `npm start`.
- Why it doesn't make sense now: leftover — every command exists for the one-time Mercury Books migration.
  - `import --mode working` (first load of history): terminal only; the app has no "Bring in my Mercury Books history" action at all, so a second Mercury Books customer could never join.
  - `import --mode mirror`, `parity`, `changes`, `backfill`: validation tools for the Dec 28 cut-over; `changes` and `backfill` have no UI.
  - `tasks`: duplicates the in-app Cleanup tasks screen.
  - The export script reads `.env.local`, so the Mercury token is stored in a file until the owner deletes it.
- Who it hurts / when: Dec 28 (the owner, once); first run for any other Mercury Books customer.
- Severity: blocks a task (for any non-owner); confuses / slows (for the owner, once)
- Recommendation: per command:
  - `tasks`: remove.
  - `parity`: keep as a developer-only test, not in the README's owner steps.
  - `changes`: if the owner needs the "what Mercury recategorized" list, make it a section of the Mercury comparison screen.
  - `backfill`: run automatically at the end of the mirror import.
  - `import working` and the export: an in-app "Bring your history from Mercury Books" wizard (paste token → fetch → review) only if other businesses will migrate; otherwise leave it a documented one-off.
  - Make "stop the app, back up, import" one script, `npm run dec28`, that does the backup itself.
- Covered by: none

### SET-18: Starting, stopping and updating the app is a terminal job with no home in the product
- Where: `package.json:15` (`npm start` builds then serves), `apps/books-local/server/main.ts:119` (prints "Maslow Books API listening on http://127.0.0.1:5180"); README "Run the app" (Node 24.2+, `npm install`)
- What the user sees: nothing in the app tells them how to open it, close it or update it. The only start-up message is a line in a terminal. `npm start` rebuilds the client every time (slow, and fails if the tree is broken). Closing the terminal stops the app and the background sync with it (the schedule only runs while the process runs). `SIGINT` closes cleanly; killing the window doesn't.
- Why it doesn't make sense now: missing help — an ICP user will not use a terminal, `npm` or know the port. Updates (git pull, `npm install`, rebuild) have no guided path and trigger database migrations with no backup (SET-3).
- Who it hurts / when: every start; every update.
- Severity: blocks a task (for the product version)
- Recommendation: for the owner, a double-clickable `Maslow Books.command` (or Login Item) that starts the server and opens the browser, and a `start` that skips the build when `dist` is current. For the product: a packaged Mac app with Quit in the menu bar and a "Maslow Books is running" icon. Print the friendly line "Open Maslow Books: http://127.0.0.1:5180".
- Covered by: none

### SET-19: Tags editor words ("Enabled", groups)
- Where: Settings → Tags — `screens/settings/TagsSection.tsx:22-23, 37, 103-113`
- What the user sees: "Tags label transactions, for example by project or client. Clear Enabled to stop offering a tag. A tag can be deleted only while nothing uses it." Controls "Add group", "Add tag", an "Enabled" checkbox per tag, "Delete" only while unused.
- Why it doesn't make sense now: polish — "Enabled / Clear Enabled" and "group" are not how an owner thinks ("hide this tag"). There is no hint of what tags are for beyond projects/clients (reports can filter by tag? — not stated). The two-level group/tag structure is heavier than a small business needs.
- Who it hurts / when: rare.
- Severity: polish
- Recommendation: rename "Enabled" to "Show in pickers"; start with a flat list and make "group" optional, with an example ("Client: Acme, Beta").
- Covered by: none

### SET-20: Business details form asks for facts an owner may not know, with no "why"
- Where: Settings → Business details — `screens/settings/BusinessSection.tsx:69-82`, `BusinessProfileForm.tsx`, `businessProfile.ts:43, 85-88`
- What the user sees: rows "D-U-N-S Number — Not on file", "Business activity code (NAICS) — Not set", "Registered to do business in", "Tax classification — Set this to get tax-ready reports.", "State of formation", "Date formed", with validation errors like "D-U-N-S Number must be 9 digits" and "Business activity code must be 6 digits".
- Why it doesn't make sense now: missing help — the only explained field is tax classification; NAICS and D-U-N-S are unexplained and look mandatory. "Not set" appears on every row, so a new business sees a wall of 10 "Not set". It is not said which items the CPA package (the real purpose, `business-details.txt`) actually uses.
- Who it hurts / when: first run, tax time.
- Severity: confuses / slows
- Recommendation: add help — group into "Needed for your tax package" (legal name, EIN, structure, tax classification, address) and "Optional" (DBA, D-U-N-S, NAICS, registered states). One-line "what is this / where to find it" under NAICS and D-U-N-S ("Optional; your CPA may ask. Look up your code at census.gov/naics").
- Covered by: none

---

## Things that work well
- Privacy and consent wording is clear and consistent: "Nothing is sent until you turn a provider on", the per-provider "Files are sent to Anthropic/OpenAI/Google" note, and sending a file only when the user clicks "Read with …". Keep it as the model for any new AI feature.
- Secrets handling is sensible and quietly visible: tokens and keys are password fields that never prefill, show only the last 4 (`••••1234`), live in the Keychain, and the dialogs say so ("Kept in your Mac's Keychain"). The EIN is masked with a Show/Hide button.
- The Mercury token steps (`TokenSteps.tsx`) are numbered plain steps with the exact Settings path and the reassurance "Read Only … never moves money".
- The close checklist (`CloseDialog.tsx:26-37`) sends each failing item to the screen where it is fixed ("Review transactions", "Reconcile accounts", "View in General ledger"). It is a good dead-end-free pattern.
- Demo business: building it offline from synthetic statements through the real import pipeline, with an unmistakable banner and a "Reset demo" confirm that says real businesses are untouched, is a strong first-run feature. The business is just hard to find (SET-16).
- Tax money and Estimated tax dates say plainly, "Maslow Books doesn't calculate tax and never moves money", and every amount is entered from the CPA, which sets the right expectation.
