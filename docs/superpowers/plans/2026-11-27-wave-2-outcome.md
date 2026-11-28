# Wave 2, plain words, Help and navigation: outcome

**Branch:** `feature/wave-2-words-help-nav` (from main `ce4c503` via the docs branch at `5a04730`). **Spec:**
`docs/superpowers/specs/2026-11-27-wave-2-words-help-nav-design.md`. **Plan:**
`docs/superpowers/plans/2026-11-27-wave-2-words-help-nav.md`.

## What shipped (16 tasks)

| # | What the owner gets | Commits |
|---|---|---|
| 1 | One glossary file, a retired-word matcher, and guards that fail when a retired word shows on an owner page (UI) or in an owner message from core | 5a04730..dda0789 |
| 2 | The bank's name from one constant; plain errors that carry their fix; one "can't reach the app" banner that keeps the data on screen | dda0789..e8dd88a |
| 3 | The nav grouped around the owner's questions (§5.1), with "For your accountant" folded; `/taxes` and `/reports` send to their first page | e8dd88a..4ee3dfe |
| 4 | Below 800px a Menu button opens the nav as a panel; the header and the sidebar brand line up at every width | 4ee3dfe..c83ce6a |
| 5 | Lock a month (`/month-end/lock`) and Tax money (`/taxes/tax-money`) get their own pages; links repointed | c83ce6a..c849e7e |
| 6 | Settings in owner order with a contents list; "Your data" shows the real folders with Copy and Show in Finder (B2); "Return filed for {year}" | c849e7e..2c90d13 |
| 7 | The Help page, **?** popovers beside glossary words, and a subtitle under every page title | 2c90d13..0ec1799 |
| 8 | Plain words on Transactions, Add transactions and Receipts; codes hidden; a re-uploaded file starts no review (A9) | 0ec1799..c08a698 |
| 9 | Plain words on Check against the bank, To fix and Lock a month; focus lands where Home links point (N6); A11 lines | c08a698..b816120 |
| 10 | "Fix in a later month": pick a category, with the debit/credit editor kept under Accounting view (decision 7, A7, N5) | b816120..fb2ffb6 |
| 11 | Plain words on Home, the reports and the business picker; same-days comparison for the month in progress (A8, A13, B4) | fb2ffb6..7834f6a |
| 12 | Plain words on Taxes & CPA and the CPA package dialog, with the package's own words kept (A5, A10, D6) | 7834f6a..54ab2b6 |
| 13 | Plain words on Setup and Settings (accounts, categories, rules as sentences, Mercury, AI, invoices) | 54ab2b6..7208d97 |
| 14 | Plain words in messages core writes (task titles, sync and import messages), refreshed at start-up; CLI output keeps the old words | 7208d97..49ec025 |
| 15 | One sentence and one next step on every empty page; "Clear filters" when filters hide everything | 49ec025..b78e2f9 |
| 16 | Closing guards (`STILL_TO_FIX` and `CORE_STILL_TO_FIX` empty, bank name equal in UI and core); e2e on the new words; this doc | b78e2f9..f6d6a08, plus this doc |

## Verification (at Task 16b, after c2b6ee7)

- core 1372 passed / 1 skipped; books-ui 751; books-local 429; typecheck and lint clean, in one run with no flakes.
  The wave started at 1343 (+1 skipped) / 554 / 420.
- e2e 40/40 (after one run where the Tax summary e2e still looked for code-prefixed names), run from a copy outside the worktree (R5). The wave started at 27/27.
  - Before Task 16's word fixes, the full run was 12 failed / 28 passed, every failure on an old word or nav label.
  - After the fixes, one real failure remained. needs-you test 14 looked for "Money out", and Rules now reads "When a
    money out description contains…".
  - With that fixed, the full suite passed 40/40. No flaky test was seen.
- The guards are closed. `STILL_TO_FIX` and `CORE_STILL_TO_FIX` are `{}`, and tests assert that they stay empty.
  `bank-name.test.ts` keeps the UI's `BANK_CONNECTION_NAME` equal to core's, reading core's file as text.
- Tasks 1–15 each passed a task review (spec and quality), with fix rounds where a review asked for them. Task 16
  reviewed; final whole-branch review pending.

## Walkthrough fixes (Task 16b)

The walkthrough found 8 issues (issue 4 has two parts, 4a and 4b). Issues 1, 2, 3, 4a, 6 and 8 were fixed before merge (R35):
- Balance sheet **?** popovers show: a name cell holding a **?** no longer clips (`mb-report-cell--help`).
- A locked entry says "Locked through {date}. Transactions on or before this date can't change."
- No category codes on owner pages: Tax summary and Send to my CPA's "has a tax category" list show names, plus the
  type when two share one and the code only when they still clash. The CPA package README keeps codes.
- Send to my CPA: the status column fits "! Needs a look", and the Lock through button keeps its own width.
- Owner money reads "$54.00" in the Lock dialog's carry-over note and the "says … · your books say …" lines.
- Report tables head the column "Category"; the entry panel's Type row says "Debit card" and the like.

## Walkthrough on a copy of the owner's books

The copy ran from a one-time `rsync` of the data folder (R32), with these settings:
- no Mercury token, and Mercury's address pointed at a closed local port;
- the daily sync off;
- the fake AI provider only;
- port 5191.

Nothing pressed Sync or Test connection, and the copy was deleted afterwards. A machine restart wiped `/tmp` between
the first copy and the server start, so the copy was taken once more; it opened cleanly. Screenshots stayed in the
git-ignored workspace.

- **Nav (§5.1):** order and labels exactly as specified. The accountant group folds and opens, and Invoices shows.
- **Subtitles (§5.6):** all 25 match the spec word for word.
- **Empty states (§5.7):** Receipts, Rules, To fix and Journal entries (an empty period) show the specified sentence
  and button.
- **Deferred visual checks:**
  - Fine: the Settings contents list, the header and brand lining up with subtitles, the narrow menu, and the **?**
    popovers outside reports.
  - Not exercised in this data: the "says …" lines (To fix was empty) and "Return filed for · Not set" (a return date
    is set).
- **8 issues found** (issue 4 has two parts, 4a and 4b): 1, 2, 3, 4a, 6 and 8 fixed in Task 16b (above); 4b, 5 and 7 left in the backlog below.

## Backlog (deferred)

**Left out by spec §2 (only their words changed in this wave):**
- F2, the first-run onboarding rework.
- C9 (AI setup as one choice), C10 (receipts attach on their own), C11 (tax mapping defaults), C12–C16.
- D7–D9, D12–D15.
- B3, B5, B7, B11, B12.
- Support for banks other than Mercury (the words are ready: one `BANK_CONNECTION_NAME`), and a second language.

**Wave 3:** the stale-lock half of H3 (running without a terminal, and cleaning up a lock whose process is gone).

**Names:** the starter category "Opening Balance Retained Earnings" (80100) keeps its name (R11). The owner sees it on the
Balance sheet under "Owner money (equity)". Renaming it is a starter change plus a decision about stored names.

**Found in the walkthrough, still open (4b, 5 and 7):**
1. (5) Three owner page titles differ from their nav labels, and the spec doesn't name titles:
   - All transactions: "Transactions";
   - Add transactions: "Import";
   - Send to my CPA: "Year end {year}".
2. (4b) The D6 "Lock through Dec 31, {year}" button is offered for the current year before it ends, because the default tax
   year is the current one after Apr 15 (as specified). An observation, not a defect; the offer rule is unchanged.
3. (7) The period strip's year label is clipped at its left edge (":026"). Not caused by Wave 2: `PeriodPicker.tsx` and the
   `.mb-timeline` and `.mb-header__period` rules are identical at `ce4c503`. The label sits inside a horizontally
   scrolling strip and is cut whenever the strip scrolls a January cell partly out of view. Goes to the backlog.

**Deferred minors from the task reviews (one line each, by area):**

*Handed to a later task, now settled (listed so none is lost)*
- T5 "Settings → Tax money" link text on Home, `useHashTarget.ts` "Settings" doc, Tax money h1/h2 both "Tax money": fixed
  in Tasks 9 and 12.
- T6 `.mb-settings__contents` has no CSS: fixed in Task 13 (the walkthrough shows a plain row of links). T6 dead
  HashTarget `ready` prop: removed in Task 13.
- T7 contractors **?** used the clock year: fixed in Task 12 (it takes the page's year).
- T8 LedgerForm parent picker code-less vs its archived label, and the Starting balance **?**: settled in Task 13.
- T9 `returnFiled` duplicated: one helper (R28). TaxesFiledDialog "can't be reopened": reworded in Task 12. ReopenDialog
  "Keep locked through": kept.

*Guard and glossary*
- `owner-pages.ts` is ~1,340 lines of fixtures copied from screen tests (drift risk).
- Glossary meanings for blank §5.3 cells were composed by the builder (spec §7 allows it); worth one read.
- The guard also skips `[data-testid='location']` (a test-only probe).

*Errors and the banner*
- A screen that renders its own error for a failed query may show a second `role=alert` beside the banner.
- `cleanMessage` renders negative cents as "$-5.00" (`plainError.ts:324`); should be "-$5.00".
- UUID regex leading-space edge untested (`plainError.ts:308`).
- The fallback fix label "Unlock a month" goes beyond the spec (R14 accepts it).

*Navigation and narrow widths*
- Folding the accountant group while on one of its pages hides the current item and drops focus.
- `UI-T/shell.test.tsx` imports `apps/books-local/src/routes` (layering inversion); move the address test to books-local.
- `AppShell.tsx` is ~265 lines (NavGroup could move out); the `/reports` redirect test checks the pathname only.
- `focusableIn`'s `[hidden]` case has no direct unit test.
- The menu panel's link-click close also fires on ctrl/middle-click and `target=_blank`; its `onClose` arrow re-subscribes each render.
- The menu panel has no `role="dialog"`/`aria-modal`, and the page behind isn't inert.
- Resizing across 800px while the menu is open drops focus; a query-only navigation doesn't close it.
- `header-layout.test.ts` asserts CSS text, not layout; `useBrandFollowsHeader` has no deps array; the wrap-case e2e runs only at 800px.

*Lock a month, Tax money and Settings*
- Tax money's empty line "…then enter it here." showed to the read-only mirror (recheck after Task 12's change).
- `id="tax-money"` on the Set-aside plan section has no hash consumer left; `tax-money-settings.test.tsx` keeps its old name.
- `?date` only presets the Lock dialog; a current-year preset before Dec 31 is ignored by design.
- Lock a month: the section's aria-label repeated the h1 (recheck after Task 9).
- Show in Finder is allowed for demo and mirror (harmless; no explicit decision).
- `data-location` server tests miss the 404/501/500 branches; `YourDataSection` has no load-error test.
- The "Name" row left Your business facts (rename still reachable; legal name shown).
- "Your books and receipts are kept on this Mac, in these places." and "Looking up where your data is…" are builder wording.
- An unset return date reads "Return filed for · Not set" (spec silent).

*Help and popovers*
- `HelpTerm` closes on outside `mousedown` (`pointerdown` is safer on touch); the `role="note"` choice.
- `help.test`'s contractors fixture always answers tax year 2026.

*Transactions, imports and receipts*
- Archived selections use bare names (TransactionsScreen `categoryLabel`, SplitEditor) and may match a live same-named category.
- AccountForm dropped the owed/held hint branch; an EntryPanel doc comment overflows its line.
- `stage.ts` checks, then stages: two simultaneous uploads of a new file could both stage (posting still flags duplicates); add a unique index.
- `review.ts sameFileBatch` is now legacy (it feeds only the old note for pre-fix data).

*Month end and To fix*
- `useTitleFocusWhenNoTarget` and row focus don't check `document.activeElement` (could take focus from someone who tabbed while loading).
- `CardPaymentsScreen.tsx:197` has a literal "Mercury" column header; use `BANK_CONNECTION_NAME`.
- `taskCopy` `parseDollars` silently falls back to the Amount line on an unexpected string; `dollars()` is now one shared UI helper (core `money()` remains separate).

*Fix in a later month*
- A category pick inside Accounting view counts as an edit (hides the plain pickers; Reset wipes plain picks).
- `CorrectionPlainRows` builds "$" by hand; an invalid edited amount shows "$0.00".
- `CorrectionDialog.tsx` is 308 lines; its fixture lacks a credit-side line; `mb-correction__moves` has no CSS.
- A pick changes the route's `ledgerId`; `AccountingView` is imported from `EntryPanel` (could move to components/).

*Home and reports*
- The business picker drops the mirror even when it is the current business (mirror plus demo businesses only): keep the current one listed.
- `MONTH_NAMES` is duplicated (`periodText.ts`, `needsYouText.ts`); `comparedWith` is called three times with the same arguments.
- No core test for month-end today (Mar 31) or a leap February in `sameDaysOf`; `priorEnd < from` is likely dead; the
  −100% test feeds exactly −100 (no −99.96 case).

*Taxes and CPA*
- The "Set-aside plan" intro repeats the page subtitle; the read-only line is builder wording; a bare "Tax category" span sits beside its **?**.
- `cpa ? … : …` ternaries ×6 in `year-end.ts` (a table would audit better); the Tax summary label "as this tax summary adds up income and expenses" reads abstract.
- The core business-details rule test imports a books-ui source path (that UI file must stay import-free).

*Setup and Settings*
- The Code field unmounts mid-typing when a type's range is full; no range-boundary test; `nextFreeCode` ignores lower gaps.
- The Starting balance **?** sits inside the hint, so it is in the input's `aria-describedby`; move it beside the hint.
- The parent-picker `data-cpa-word` wrapper also covers the owner label "Parent category" (only with details on).
- `MercurySection` pins test data until reset; `useTestProviderRun` is unused; "Mercury Invoicing isn't available…" and "No Mercury token is saved…" are not built from the constant.

*Words from core and the CLI*
- `refreshOpenTaskTitles` runs full detection at start-up (creates, auto-resolves, reopens, with audits); say so in its comment.
- The upsert guard skips an open task with a later `period_date`; old stored sync messages for FORBIDDEN/UNREACHABLE/MERCURY_TROUBLE keep old text.
- UNDO_LOCKED "books are closed over this batch" says closed, not locked; `plainStoredError(null, "")` gives "The last sync stopped: ".
- `SyncStatus.errorCode?` is optional where `string | null` is meant; `cli.ts LEGACY_LEADS` is a plain-object lookup (use a Map or `Object.hasOwn`).

*Task 16b fixes and Task 16 review*
- The Lock dialog's checklist amount still has no "$" ("· N,NNN.NN").
- Core duplicates the name · type · code rule (`ownerCategoryNames` in `year-end.ts`; the pickers' `withPlainLabels` in UI), because UI and core share no code.
- A help-cell with `overflow: visible` could let a long name overlap the next column (current rows are short); the popover inside `.mb-report__scroll` scrolls the table near its bottom.
- `owner-layout-fixes.test.ts` matches CSS text, not layout; the 112px status column is fragile under large fonts (the label is nowrap).
- `plainKind` says "Money out" for any unknown kind containing "debit", and also shows on the accountant Journal panel.
- `bank-name.test.ts` reads core's file relative to the working directory.
- The Balance sheet "Category" heading also sits over bank and card rows (brief-mandated).

*Empty states*
- Receipts briefly shows the tab sentence before the other two tab counts load; a failed extra query falls back silently; one `as ReceiptStatus` cast.
- Read-only businesses get no button on Transactions and Receipts; To fix's sentence covers the Open tab only.
- A failed count query leaves "Loading transactions…" / "Loading journal entries…" forever; the Journal count keeps its previous answer across a period change (a brief wrong-case flash).

## Rulings made on the owner's behalf (exhaustive, in order)

- Setup: the worktree started at main; fast-forwarded to the docs branch and named `feature/wave-2-words-help-nav` — the global branch-prefix rule; the docs branch is untouched.
- R1: only words with no plain use are retired; bare "close", "held", "account(s)", "post", "pull", "review" stay, and their retired forms are phrases ("close books", "held batch", "post a correction"…) — retiring "close" would fail every dialog's Close button.
- R2: "opening balance" stays retired; the §5.9 starting-balance hint shows it inside `data-cpa-word` — it is the bank statement's word, not ours.
- R3: Task 5 adds `/month-end/lock` and `/taxes/tax-money` to the guard's owner pages, Task 7 adds `/help` — §5.12 checks every owner route; the plan's list predated those pages.
- R4: the "For your accountant" item list carries `data-cpa-word` — §5.12 exempts accountant routes and §5.1 keeps their labels.
- R5: e2e runs from a copy under `/tmp/claude/wave2-e2e`, never the worktree — the server refuses to serve files from a dot-folder path.
- R6: Task 5 writes only the page-level sentences its tests assert; the moved sections keep their words until Tasks 9 and 12 — the plan contradicted itself; the spec copy wins where tests assert it.
- R7: briefs 8–14 get the shared "words pass" steps appended — the brief extractor left them out.
- R8: the allowlists shrink by words, not only routes; shell-wide words leave every route at once; nothing is ever added — one task's fix of a nav word spans every route.
- R9: `BOOKS_DATA_DIR` names the PGlite folder `books.db` itself — that is what the server reads (`main.ts`).
- R10: plurals are listed explicitly in the glossary's retired lists — whole-word matching would let "Debits"/"Credits" through.
- R11: data names (categories, accounts, payees, businesses, the starter chart) are not app words; app-made defaults are — the owner's and CPA's names are theirs; the starter "Opening Balance Retained Earnings" keeps its name (backlog).
- R12: the core guard checks `import/held.ts`, not `import/gate.ts` — gate.ts has no owner messages.
- R13: a token error is INVALID_TOKEN or MERCURY_UNAUTHORIZED; the short-lived EIN handle keeps its own message — the owner's fix differs.
- R14: a locked-month error with no month says "That month is locked…" / "Unlock a month"; the banner is for queries only — the server sends no month, and spec H3 targets blank pages.
- Task 3: the "Mercury comparison" nav label stays — it names the Mercury Books product, a leftover that goes on Jan 1.
- R15: 800px counts as wide (the menu starts below 800px); e2e reaches Lock a month through the sidebar at 800px and the Menu at 375px — spec §5.1 "below 800px".
- Task 4: `PeriodPicker.tsx` stays untouched — the chip's "full label or wrap" is met in CSS and asserted by e2e.
- Task 4: the chip is checked on Home, not Lock a month — Lock a month has no period row.
- R16: words that move with moved code may move allowlist entry with it, never growing the union — keeps the guard on the new pages at once.
- R17: header/brand alignment is measured with no banner showing — the demo, mirror and unreachable banners sit above the page as transient notices.
- R18: `/settings#tax-money` forwards to `/taxes/tax-money` — every existing address keeps working.
- R19: the year-end "business" item links `/settings#your-business` — Task 6 created the anchor.
- R20: "Your data" reports where things really live (the PGlite folder, and the file store's folder) — statements and receipts are not under the data folder.
- R21: e2e broken by a moved page or flow is fixed in the task that moves it; Task 16 owns only e2e that finds things by old words — path changes are easy to lose by the end.
- R22: ReopenDialog's words belong to Task 9 and TaxesFiledDialog's to Task 12, as the plan assigns those files — the guard can't see inside an unopened dialog.
- R23: the 1099 meaning takes the year as an argument and shows the year its threshold was fetched for — "$2,000 for 2026" in the spec is an example.
- R24: the **?** spots Task 7 couldn't place go to the words task that owns each screen — each had no owner otherwise.
- R25: a re-uploaded file stages nothing: a posted match answers with that import ("Already added on {date}"), a waiting match opens it — "starts no review" means no new review exists (A9).
- R26: "says … · your books say … · … apart" goes on the apply-the-bank's-change rows and "Amount $45.00 → $54.00" on mismatch rows — spec §5.11 A11 is explicit.
- R27: Task 11 takes the leftover "Post correcting entry" link on Mercury comparison — it had no owner in briefs 8–14.
- R28: one shared "return filed" wording helper for Settings, Unlock and the Return filed dialog — three copies drift (R22).
- R29: the two "Business details: Done" rules (core and UI) stay, bound by one shared case table run against both — the UI can't call core at runtime.
- R30: the CPA package README may change where a behaviour fix (A10) changes a check's result — "downloaded files don't change" covers words, headings and names.
- R31: CLI `books tasks` prints the pre-Wave-2 titles; stored titles carry the new words — spec §5.3 names CLI output as unchanged.
- R32: the walkthrough runs on a one-time `rsync` copy of the owner's data with no token, no Mercury, fake AI, port 5191 — the original is never opened or written.
- R33: three empty cases on Transactions and Journal entries — nothing yet (the §5.7 sentence), filters hide everything ("No … match these filters." + Clear filters), the chosen period is empty ("No transactions in this period.") — §5.7 gives no period sentence.
- R34: the data copy was taken twice because a machine restart wiped /tmp before anything opened the first copy; the second was the same read-only `rsync` — the original was never opened or written.
- R35: the walkthrough's issues 1, 2, 3, 4a (layout), 6 and 8 are fixed before merge; 4b (the D6 offer rule), 5 and 7 stay in the backlog.
- Task 16: the shared e2e `accountantLink` helper reads the group's `aria-expanded` instead of a non-waiting `isVisible()` — the old check could fold an open group.
