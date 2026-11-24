# Plan 4 outcome: tax-ready books

Completed 2026-11-24 on branch `feature/plan-4-tax-ready-books` (9ac7561..a17f927, 32 commits; started 2026-11-23 from main after the Plan 3 merge). Built subagent-driven:
- a pre-flight conflict scan first (21 findings, all adopted as rulings);
- then a builder and a reviewer for each task or task pair, with fix rounds where needed (9 tasks);
- then a final whole-branch review split three ways by area (engine; server, contract and e2e; screens);
- then one fix wave and its re-review, which came back clean;
- then a manual browser check and a check on a copy of the real books.

## Result
- **What the owner can now do:**
  - **Tax summary:** pick a tax year and see the books laid out line by line on the right IRS form for the business type (S-corp Form 1120-S, C-corp Form 1120, partnership Form 1065, sole proprietor Schedule C). It carries a plain "this is not tax advice" notice and, where the 2026 form isn't final, the words "Based on the 2025 form; confirm against the final". Any line can be opened to see the ledgers behind it. It downloads as a CSV.
  - **Tax mapping:** each ledger is suggested a form line. The owner can choose a different line for one year or for every year, and the app says which ledgers need a decision.
  - **Contractors (1099):** payees found from the books, with the 2026 reporting thresholds (cited to the IRS pages actually fetched). The owner can enter a TIN, W-9 status, address and entity type. Each payee gets a plain status: exempt, below the threshold, "Missing: ...", or "Needs a 1099". Card payments are left out because the card company reports them.
  - **Year end:** a checklist before the books go to the tax professional, including a facts block for S-corps (officer pay booked, distributions booked) with no advice in it.
  - **Prior-period corrections:** a report of every correction posted into a closed period, with notes.
  - **CPA package:** one zip download with the reports, CSVs, corrections, a README and (optionally) the stored receipts. Tax ID numbers are masked in the files the app writes. Receipts are copied as uploaded and are not masked; the README and the dialog say so.
  - **Estimated tax on Home and in Settings:** the next due dates, the amount the owner entered for each installment, the owner's set-aside rate with the income it applies to, and the tax account balance against the next due date. Settings has a "Tax money" section to enter it.
  - **Demo business:** now shows all of the above, including a fixed contractor ("Ada Contracting") and a card charge, so the screens can be tried without real data.
- **Checks (at a17f927):** books-core 906 tests passing (+1 skipped), books-ui 356, books-local 201. Playwright e2e passes 22/22 (one new workflow, up from 21). Typecheck and Biome lint are clean. The core and e2e figures come from the fix wave's report (`final-fix-wave-report.md`). I re-ran the books-ui and books-local suites at HEAD and they match 356 and 201 (the fixer's report had those two labels swapped).
- **Manual checks and real-data COPY check** (at a17f927; the real `.data` folder was not touched, and the copy was byte-identical to it):
  - **Click-through of the demo in a real browser:** 14 of 15 checks passed. Tax summary, Tax mapping, 1099, Year end, Prior-period corrections, the CPA package dialog and README, the Home card and Settings link, the TIN field, Home "Try again" and the Settings load-failure messages all behaved as intended. The one failure is a known minor: a failed load of the Tax mapping's saved choices shows an error but no "Try again" button (backlog FW-m6; a reload recovers).
  - **Copy of the real books:** passed. Migrations 0025 to 0027 apply as additive changes, and all 32 report figures match between main and this branch. On the Tax summary for 2026 (S-corp), three lines (1a, 11 and K16d) matched the books, and net income matched the P&L.
  - Owner distributions (ledger 32300) arrive debit-only and land on K16d as intended, and the owner-pay facts show them.
  - Ledgers 59900 and 43600 are caught as "needs review" by the uncategorized check, in both businesses. 43600 is left out of the set-aside income.
  - The "uncounted ledgers" note lists 6 ledgers for 2026 and 2 for 2025. There are 15 and 25 contractor candidates, and no contractor payment is booked through accounts payable, so no 1099 fix is needed.
  - The CPA package builds for both years. The real books have no stored receipts, and no unmasked ID patterns were found in the files. Home's set-aside income matched P&L revenue less 43600.
- **Not checked:** the TIN field in Chrome and Safari's own password prompts and in Firefox (see Carried forward), and the live IRS final forms, which are not published yet.

## Rulings made during execution (with cost if wrong)
Every line of the ledger that contains "Ruling:", in the order made (50, matching `grep -o "Ruling:" progress.md | wc -l`). Where the ledger gives no cost, that is stated.

Setup:
1. **Coach scope:** Coach concept items 1 (tax money: CPA amounts per due date, set-aside rate, tax account, extending Task 8) and 6 (year-end officer salary and distributions facts for the CPA, extending Tasks 6-7) are in Plan 4, written as a committed addendum before Task 6. Coach items 2, 4 and 5 (heads-up, Ahead, check a purchase) are not. The owner chose an S-corp-first Coach order on 2026-11-23. *Cost if wrong:* two tasks carry extra scope the owner can drop.
2. **Design tokens (E-5):** new screens use the existing design tokens, the design-lab is reference only, and there is no Coach restyle in Plan 4. *Cost if wrong:* a later restyle pass.
3. **IRS facts gates:** Task 1 (the 1120-S 2026 catalog) and Task 4 (1099-NEC thresholds, cited "Rev. 12/2026") are verify-or-stop. Cite the revision actually fetched with its URL and date. If the TY2026 1120-S final isn't published, cite the draft or carry "based on the 2025 form; confirm against the final". *Cost if wrong:* a catalog line cites a source that doesn't say it.
4. **Demo-reset list:** every new company-scoped table (mappings, payees, settings) goes on the demo reset list with its coverage test. *Cost if wrong:* not stated in the ledger (the risk is a stale demo row surviving a reset).

Pre-flight scan (F1-F21 and migrations):
5. **F1, null tax category:** a ledger with no tax category (Mercury-mirror books) falls back to the starter chart's same code, then the parent category, then the ledger-type default, then review. Year-end item 7 counts P&L ledgers only. *Cost if wrong:* some suggestions land on the wrong line until the owner remaps.
6. **F2, lines keyed by meaning:** catalog lines are keyed by what they are (for example `sc.interestOther` prints 16b in 2025 and 16c in 2026), not by printed number. *Cost if wrong:* key renames later.
7. **F3, all 35 tax categories mapped:** every catalog maps all 35 (tested). Income goes to income lines, balance-sheet and equity items are "not on form", and a catch-all line is used only for deductible expenses. Uncited lines go to review. *Cost if wrong:* more review items for the owner.
8. **F4, owner equity by side:** debit-side equity (draws and distributions) goes to K16d / K19a. Credit-side (contributions) is "not on form". *Cost if wrong:* distributions misreported.
9. **F5, uncategorized ledgers:** they map to review by system purpose (uncategorized inflow or outflow), ahead of category. *Cost if wrong:* not stated in the ledger.
10. **F6, meals sub-line:** meals get their own line with their own rate. `amountCents` is the book figure and `deductibleCents` is the form figure (the 1120-S test: line 20 deductible 3,000.00 of 3,200.00 book, test data). *Cost if wrong:* not stated in the ledger.
11. **F7, other net:** an `otherNetCents` total is added, with a test that income minus deductions minus other equals net income. The derived K16c meals row is excluded from totals. *Cost if wrong:* not stated in the ledger.
12. **F8, CSV layout:** the disclaimer row comes first, then a "Based on" row when a fallback year is used, then the header. Data rows lead with Form and Tax year. *Cost if wrong:* not stated in the ledger.
13. **F9, error handling:** `TaxError` and `PayeeFieldError` are mapped (an invalid TIN is a 400 field error, and `includeTaxIds` gets a 400). One shared error-scrub helper, no copy. *Cost if wrong:* not stated in the ledger.
14. **F10, payee key:** reuse the shipped `payeeKey` from `rules/suggest.ts`. *Cost if wrong:* not stated in the ledger.
15. **F11, card payments and 1099:** card-payment exclusion uses an exact kind list plus the card account class plus the Mercury kind. Card payments to the card are transfers. Candidates use the expense/COGS filter. *Cost if wrong:* a card-paid contractor counted toward 1099.
16. **F12, demo contractor:** the demo gets fixed "Ada Contracting" ACH rows (at least $2,000 each, fictional) plus one card charge, outside the synthetic merchant list. The e2e uses the year picker default, and core tests pin today. *Cost if wrong:* not stated in the ledger.
17. **F13, reset order:** `ledger_tax_lines` is deleted before ledgers and `payee_aliases` before payees. Each of Tasks 1 and 4 (and the addendum tables) adds a seeded-row reset test. *Cost if wrong:* not stated in the ledger.
18. **F14, no notes column:** no migration for a note column. The corrections report derives notes from the flagged entries (stripping known prefixes; held-row corrections go through their import row). *Cost if wrong:* not stated in the ledger.
19. **F15, nav and package button:** each task adds its own nav item and route. Task 6 ships no package button, and Task 7 owns the package dialog on Year end and Tax summary. *Cost if wrong:* not stated in the ledger.
20. **F16, payee defaults:** `savePayee` entity type, legal services and TIN type are optional, with defaults. *Cost if wrong:* not stated in the ledger.
21. **F17, duplicated CSV code:** the server CSV duplicates the books-ui CSV logic (module boundary), with a byte-for-byte parity test in `apps/books-local`. *Cost if wrong:* two copies to maintain.
22. **F18, fflate:** the exact same version (at least 14 days old) in books-core (dependency) and books-local (dev dependency), with the lockfile in Task 7's commit. *Cost if wrong:* not stated in the ledger.
23. **F19, no lines route:** drop `/tax/summary/lines`; drilling is per ledger row. *Cost if wrong:* not stated in the ledger.
24. **F20, contractor status order:** exempt, then below threshold, then "Missing: ...", then "Needs a 1099". The e2e fills the address and entity type. *Cost if wrong:* not stated in the ledger.
25. **F21, explicit starter map:** replace "starter chart maps with no reviews needed" with an explicit account-to-line map whose review set is exactly {43600, 59900}, and adjust the 1120-S test for the F3 review categories. *Cost if wrong:* not stated in the ledger.
26. **Migrations:** Tasks 1 and 4 run strictly in sequence (0025, 0026), using a unique constraint with `nullsNotDistinct` instead of a primary key on `coalesce(tax_year, 0)`. *Cost if wrong:* not stated in the ledger.

Task 1:
27. **1120-S for 2026:** the IRS has no 2026 instructions, not even a draft. 2026 resolves to the 2025 catalog with `exact: false` ("based on the 2025 form; confirm against the final"), and the 2026 draft form is cited only as corroboration. This matches the setup ruling. *Cost if wrong:* a 2026 line change is missed until the owner or tax professional confirms.
28. **Form 1120 non-deductible items (Task 1 review):** they go to M-1 line 5, not 5c, and 55600 Entertainment also lands on 5. Line 5c is for travel, entertainment and section 274(n) meals, and penalties don't belong there. *Cost if wrong:* one M-1 sub-line placement for the tax professional to move.

Task 4-5 review:
29. **Contractor paid through accounts payable:** bill pay through accounts payable isn't counted, which matches the brief's expense/COGS rule, and the owner's books are cash basis. Check on the final real-data copy whether any contractor payment is bank-linked to AP, and fix if so. *Cost if wrong:* under-counted 1099 totals for AP-paid contractors. (Result: none found; no fix needed.)

Tasks 6-7:
30. **"Uncounted" means no effective line:** in the owner-pay facts, "uncounted" means expense or equity ledgers with activity in the year that have no effective 1120-S line (no suggestion, no owner choice), not literally a null tax category. Mirror ledgers carry no tax category, so the literal reading would flag every ledger. *Cost if wrong:* the "may be incomplete" note fires less often than the addendum's wording implies.
31. **Year-end item 2 counts net activity:** uncategorized counts net activity including prior-period corrections, matching item 7 and the Tax summary. *Cost if wrong:* the number differs from the close checklist's count.
32. **Corrections window:** the CPA package corrections file covers corrections dated from Jan 1 of the tax year with no end date, so next-year fixes reach the tax professional. *Cost if wrong:* extra rows the tax professional can ignore.
33. **Review check on the real copy (T67 warnings 1 and 2):** check on the final real-data copy that distributions land debit-side and that the "uncounted" list isn't too long on real data. *Cost if wrong:* not stated in the ledger. (Result: distributions land on K16d; the list is 6 ledgers for 2026, short enough.)
34. **Browser check for T6-T7 (warning 4):** the Task 9 e2e opens Year end and Prior-period corrections and downloads a package, since there was no live browser check. *Cost if wrong:* not stated in the ledger.

Task 8:
35. **Settings year picker:** it offers last, this and next year only. Older years are reachable through the API. *Cost if wrong:* the owner can't edit amounts for 2 or more years back in the UI (they are past anyway).
36. **Browser check for Task 8 (warning 1):** the Task 9 e2e step 5 opens the Home card and Settings, Tax money (enter an amount, see it on Home), not only a footer substring. *Cost if wrong:* not stated in the ledger.
37. **Rate-line income on real books (warning 4):** check on the final real-data copy. *Cost if wrong:* not stated in the ledger. (Result: matched P&L revenue less 43600.)
38. **Card hides itself on a load error (m3) raised to Important:** a tax due date silently vanishing from Home is an error the owner can't notice. *Cost if wrong:* one small error line.
39. **C-corp Dec 16-31 future date (m1) raised to Important:** the card stated "Income since Jan 1, 2027" in December 2026, which is false. *Cost if wrong:* a few lines.
40. **1065 card:** it keeps showing its due dates and personal note with `tracked: false` (no amounts, account or rate), as addendum line 55 says. The dispatch's "renders nothing" was wrong. *Cost if wrong:* one line.

Task 9:
41. **Fictional EIN in the e2e:** it sets EIN 00-0001234 through the profile API so the masked-EIN check means something (the demo EIN is all zeros). *Cost if wrong:* none (test data).
42. **Full "Missing" text:** assert the real status "Missing: TIN, W-9, address, entity type" (F20 order) rather than the brief's shorter text, which undercounted the missing fields. *Cost if wrong:* not stated in the ledger.
43. **Corrections screen, empty state:** checked in its empty state because the demo has no corrections. The populated path is covered by core and UI tests. *Cost if wrong:* the e2e only proves the screen renders.
44. **Default year in the e2e:** the demo has no prior full year, so the e2e uses the tax screens' default year and reads amounts from the page. *Cost if wrong:* calendar sensitivity (this became the Task 9 fix round: the spec failed Feb 1 to Apr 30 each year until it was made calendar-proof).

Final review and fix wave:
45. **Three-way final review:** the branch diff (about 1 MB, excluding about 400 KB of drizzle snapshots) was split into three opus reviewers by area (A engine; B server, contract, e2e and docs; C screens), each told to check its seams. *Cost if wrong:* cross-area seams get less attention.
46. **I-5 in the fix wave:** the Tax money settings stuck on "Loading...", Tax mapping's silent line-load failure and the Home card vanishing during a retry go into the fix wave, consistent with the m3 ruling. *Cost if wrong:* small error states.
47. **C-I4, "Every year" on the server:** the choice clears per-year overrides for every year whose form has the chosen line. A year whose form lacks the line keeps its own choice (clearing it would silently fall back to the suggestion). The API drops `clearYear`, and the audit row records `clearedYears`. *Cost if wrong:* an old year keeps an override the owner meant to clear.
48. **Package dialog copy:** the "Include receipts" copy still claimed masking, the same finding as B-I1 and not a new one, so the fixer finished it inside the wave (commit a17f927). *Cost if wrong:* not stated in the ledger.
49. **FW-m6 stays backlog:** the Tax mapping load failure without "Try again" is not fixed; an error shows and a reload recovers. No second fix wave. *Cost if wrong:* one extra reload.
50. **P4-copy-1 wording:** the "have no tax category" wording in the uncounted line is parked as backlog and surfaced to the owner at merge. The six named ledgers are the ones with no resolvable tax line. *Cost if wrong:* the tax professional reads a slightly inaccurate reason.

## Carried forward
**Owner decisions still open**
- **Merge wording (P4-copy-1):** the "uncounted" line (Home, Year end and the package README) says the ledgers "have no tax category". On Mercury books every ledger has none; the six are the ones with no resolvable tax line. The owner decides at merge whether to reword it.
- **Plan 3 consents, still pending:** the live AI checks (Claude Code, Codex, Anthropic, Gemini), and the real-Mercury dry run on a copy of `.data`, followed by turning on the daily sync.
- **Plan 3 items still open:** which cards the 74 old card payments paid, and the business's real name (it truncates the page title).
- **Plan 2:** whether reopening a month should be floored at 2025-12-31 (the 2024 and 2025 returns are filed).
- **Full EIN to the browser:** Plan 3 left `GET /business-profile` returning the full EIN to the local client, to be masked before hosting and listed as a Plan 4 backlog item. Plan 4's ledger doesn't say it was done (the CPA package masks it), so confirm before any hosting.
- **Coach, next:** Coach items 2, 4 and 5 (heads-up, Ahead, check a purchase) were deliberately left out of Plan 4.

**Dated follow-ups**
- **When the IRS publishes the final 2026 Forms 1120-S, 1120 and 1065 and the 2026 Schedule C instructions (expected Dec 2026 to Jan 2027):** add the 2026 catalogs, and re-point the 2025 catalogs' IRS links to the `irs-prior` copies (the "current revision" URLs will start opening 2026 documents; T1-m4). Update the e2e assertion "Based on the 2025 form; confirm against the final" at the same time. Until then the app labels 2026 "Based on the 2025 form".
- **Before 2026-12-28 (Plan 3):** wire `backfillFromMirror` into the Dec 28 refresh runbook. The runbook must say the export goes "into the mirror".
- **Before 2026-12-31 (Plan 3):** fix the Mercury-compare e2e. After that date it skips silently, and it builds "today" by hand instead of using `localToday`.
- **Plan 3's other limitation (FA-I5):** a transfer leg already posted to Uncategorized can't pair later; it needs its own design.

**Manual browser checks still owed** (the TIN field was checked for its attributes and masking in Chromium, not for real password-manager behaviour)
- Chrome and Safari don't offer to save the TIN.
- Firefox masks the TIN as it is typed (it may show plain text if `-webkit-text-security` isn't honoured).

## Backlog (deferred minors)
Every "minor (deferred)" line in the ledger (70), plus the new minors the final review raised that the ledger doesn't itemize (30, listed last). Items marked **Resolved** were fixed during the plan: 9 of the 70.

**Tax catalog and engine (14)**
- T1-m2: a mirror PUT with an unknown key answers 422 before 409.
- T1-m3: labels are shortened from the printed form (plan-mandated).
- T1-m4: the "current revision" irs.gov URLs will rot (dated follow-up above).
- T1-m5: the 2026 Schedule C cites 2025 rules without saying so (except meals).
- T23-m1: the Tax summary CSV has no combined line-20 total.
- T23-m3: `mustLine` is copied verbatim.
- T23-rr-m1: `checkChange` checks `clearYear` as a safe integer only (moot now that `clearYear` is gone).
- T23-rr-m2: the interest-income line is credit-positive but its section total is debit-positive.
- T45-m5: an `llc` entity type is always treated as reportable (an LLC taxed as a corporation should be exempt; over-reports, the safe side).
- T45-m6: reportable and excluded totals can go negative, unexplained.
- T45-m8: threshold sources for years before 2025.
- T67-m2: a future tax year gets an inverted owner-pay window.
- T67-m4: the corrections window is wider than needed (ruled: extra rows are harmless).
- T8-m8: the database doesn't enforce that the tax account is in the same company, and the rate has no CHECK (the engine does).

**CPA package and year end (6)**
- T67-m1: cancelling during a download still saves the file (masked IDs only).
- T67-m6: receipts are recompressed on the request path.
- T67-m9: `business-details.txt` shows raw values such as `s_corp_1120s` and `cash`.
- T67-r1: `includeTaxIds` isn't refused on the other GET routes (they carry no tax IDs).
- T67-r2: CloseDialog's "View uncategorized" uses the same bank-row-only link (the Plan 2 backlog item).
- T67-rr-m1: `receiptFiles` has a redundant null guard, a count-of-one assumption and a test restore-order nit.

**Tax mapping, Contractors and Home screens (23)**
- T1-m1: the "confirm against the final" caveat wasn't in the data. **Resolved:** `fallbackCaveat` now carries it into the mapping, summary, CSV and README, and both screens render it.
- T23-m4: a catalog load error was silent on Tax mapping. **Resolved** (fix wave C-I5b).
- T23-m5: the year picker offers years with no catalog, with the raw form key in the message.
- T23-m6: "Every year" cleared only the shown year's own choice. **Resolved** (fix wave C-I4, ruling 47).
- T23-m7: "Map" goes to the page, not the row; empty header cell.
- T23-m8: a global CSS rule sits in the Taxes block (`app.css:3250`).
- T23-m9, T8-m10: the IRS source link opens a new tab without saying so.
- T23-m10: drilling a parent ledger shows more than its own row.
- T45-m1: a stored TIN can't be removed from the UI (it can be overwritten).
- T45-m2: Enter in "Add a payee key" submitted the whole form. **Resolved** (fix wave C-I3).
- T45-m3: an empty header cell in the candidates action column.
- T45-m9: `dueSource` (Pub 1099) isn't linked in the UI.
- T45-m11: the browser could save a full TIN in its password store. **Resolved** (fix wave C-I2, with the typed-TIN cache fix C-I1); remaining trade-offs are FW-m2 and FW-m3.
- T45-rr-m1: no `:focus-visible` style on the "Not 1099 contractors" summary. **Resolved** in effect: the global `:focus-visible` style at `theme/app.css:76` covers it.
- T8-m5: negative amounts show as `$-50.00`.
- T8-m6: Settings' dates and accounts errors were never shown. **Resolved** (fix wave C-I5a).
- T8-m7: the edit form's fields don't repeat "(you entered it ...)".
- T8-rr-m1: the "Trying again..." state was dead and the card flickered out on retry. **Resolved** (fix wave C-I5c).
- T8-rr-m2: the hash scroll can land before the sections above load; a company switch rescrolls.
- FW-m4: Settings' Tax money alert names only one of two failed loads (retry refetches both).
- FW-m6: Tax mapping's saved-choices load error has no "Try again" (ruling 49).
- P4-copy-1: the "have no tax category" wording in the uncounted line (ruling 50).

**Tax ID field (3)**
- FW-m1: `TinFields` is 61 lines (extract a `TinInput`).
- FW-m2: a masked text field allows copying, a screen reader may read the digits, and there's no mask without `-webkit-text-security`.
- FW-m3: no `data-bwignore` beside `data-1p-ignore` and `data-lpignore`.

**Code size and process (9)**
- T1-m7, T45-m10: unexplained failures and flakes under parallel load (test-evidence noise).
- T23-m11, T67-m11: TDD order and RED evidence missing.
- T45-m4: `PayeeCandidates` is about 70 lines (the guideline is about 50).
- T67-m3: an orphaned doc comment.
- T67-m10, T8-m9: new files are already large (`year-end.ts`, `package.ts`, `tax-money.ts`, `TaxMoneySection.tsx`).
- FW-m5: "always masked" code comments in `routes/cpa-package.ts:9` and `types.ts:1315` (both about the refused `includeTaxIds`).

**Tests (14)**
- T1-m6: test gaps, including F4 on imported ledgers with a debit-side equity ledger.
- T23-m2: a UI test stub disagrees with the server shape.
- T45-m7: the server candidates test is near-vacuous.
- T67-m7: the server corrections test is near-vacuous.
- T67-m8: gaps in the tax-ID and audit tests.
- T8-m4: the failed-load UI test is near-vacuous.
- T8-m11: no RED capture for the server tests; no test for the archived account option or the `TAXES_FILED` floor.
- T9-m1: e2e duplicated seed constants. **Resolved** (1199fcd matches the card text by pattern).
- T9-m2: the e2e is one 240 s test.
- T9-m3: the browser and the server could disagree on "today" at midnight.
- T9-m4: `rowNamed(page, name, scope)` has an awkward signature.
- T9-m5: the corrections screen is checked in its empty state only.
- T9-fr-m1, T9-fr-m2: the spec copies the seed's four-month window constant, and the software line relies on the seed's merchant order (both fail loudly if the seed changes).

**Environment (1)**
- `apps/books-local/dist` is stale, untracked build output.

**New minors from the final review, not in the ledger's lines (30)** (details in `final-review-A.md`, `-B.md`, `-C.md` and `final-fix-rereview.md` in the SDD folder)
- Engine (11): duplicated small helpers; dead or test-only exports; `ledger_tax_lines.source` always `'user'`; no upgrade test for 0027; the package audits "downloaded" before the zip is built; exported CSVs don't neutralize spreadsheet formulas; engine messages show raw form keys; changing a stored TIN's type gives a confusing error; year-end item 4's "not checked yet" count includes card-paid vendors; owner-pay facts are silent when salary is booked to wages; duplicate reads in the year-end checklist and package.
- Server and docs (8): the includeTaxIds refusal (T67-r1); the year query accepts 0000-0999; query shapes only partly in the contract; package CSVs write bank text as is (formula injection); `prior-period-corrections.csv` has a static name; server test gaps; the e2e asserts the literal "Based on the 2025 form" text; the README slightly overclaims the source links.
- Screens (11): money formatting differs by screen; the OwnerPay amount cell isn't right-aligned; the `details.issues` parse is copied three times; functions over about 50 lines; plain-language copy; a new-tab hint on Contractors only; Tax mapping and Contractors disable controls silently on the Mercury mirror; Tax summary sections announce their name three times; an orphaned doc comment (T67-m3); "Export CSV" is a plain `<a download>`; a duplicated inline checkbox row.
