# Wave 0 trust fixes: outcome

**Branch:** `feature/wave-0-trust-fixes` (from main `ce4d89f`; head below). **Spec:** `docs/superpowers/specs/2026-11-26-wave-0-trust-fixes-design.md`. **Plan:** `docs/superpowers/plans/2026-11-26-wave-0-trust-fixes.md`.

## What shipped (11 tasks + one fix wave)

| # | What the owner gets | Commits |
|---|---|---|
| 1 | A full copy of the books before any pending database update; a failed copy leaves nothing half-made and migrates nothing | 033ba2b, 73b4990 |
| 2 | A real 404 page; the Mercury Books copy is out of the business picker | 6591e1f |
| 3 | Mercury sync runs on its own while the app is open (start + hourly check, due after 20 h); `BOOKS_MERCURY_SCHEDULER=off` turns it off | d7f5e52, 6740876 |
| 4 | One-click "set starting balance" when an account is off from the bank by the same amount every month | a2d4a23, ddd8174 |
| 5 | Edit account (name, institution, last 4, starting balance, archive) | e9852f5 |
| 6 | Every statement file is checked against the books, first import included; the offer appears only where it can't double-count or hide a missed month | f41a6ab, ae2c40c, 2064422, 1bc7c47 |
| 7 | "Doesn't match your bank: N" counts real mismatches; missing statements are a quiet line | 9d0c9f8 |
| 8 | Closing a month is blocked when a statement in it doesn't match the bank (missing statements never block); the fix sits beside it | 94b9d81, ec2aa1a, fde50af |
| 9 | Year end checks the bank; the CPA package downloads from Year end only; receipts are asked, never assumed | ecf442d, 7d7b299 |
| 10 | Discard a stuck file (column mapping, waiting file imports), one shared dialog | 7fa78c4 |
| 11 | Import groups and saved rules skip bank prefixes (`WIRE IN`, `ACH DEBIT`, `CHECKCARD 1104`) and keep accents; 1099 payee grouping unchanged | 388abbc (spec), 2e81de8 |
| fix wave | aria-disabled buttons; "Cannot close" says what's wrong; "N months" = calendar months everywhere; "Starting balance" wording; 20 h next-run | 6740876..fde50af |

## Verification (at fde50af)

- core 1224 passed / 1 skipped; books-local 407; books-ui 521; typecheck 0; lint clean (616 files); e2e 25/25 (the plan's Done-when count).
- No leftover `firstImport`, `countUnreconciled`, `unreconciledText`, `PlaceholderScreen`, `"✓ Ties out"`.
- Every task passed a task review (Task 4: 1 fix round; Task 6: 3; Task 9: 1); final whole-branch review "with fixes" → one fix wave → scoped re-review: all addressed, nothing open.

## Copy run on the owner's real books (cloned data dir, port 5181)

- Opening the copy made **no backup** (no pending migration).
- The log said `Mercury daily sync: on`. No sync ran at start: the last good sync was 13.5 h old and a sync is due after 20 h (as specified).
- Home: `Doesn't match your bank 0`, `No statement yet 0`.
- Close checklist through 2026-11-30: `✓ Bank statements match`. (Closing is still held by pre-existing items: transactions to review, open cleanup tasks, an uncategorized balance.)
- Year end 2025: `✓ Bank accounts match statements through Dec 31` (`No statement yet for 7 months`).
- 18 accounts; 3 have a starting balance, 0 shared. 0 saved rules, so no old prefix-only rule exists.

## After merge

- The owner's first `npm start` makes no backup (no migration) and starts the Mercury sync on its own once a sync is due (more than 20 h since the last good one), for the working business only.

## Backlog (deferred, none blocks)

- **Wave 1:** m19, an opening dated on a statement's first day shows a gap with no fix (changes `ledgerBalanceBefore`, which Tasks 4/6 rely on); saved rules have no direction, so a counterparty that is both client and vendor (WIRE IN/OUT ACME) shares one group and rule; seeding starting balances for Mercury-created accounts.
- **Wave 2 copy pass:** "Unlock the books from {date}" when taxes are filed past it; UNMARKED_TEXT mixes the owner's mark with the computed match; "Tie-out" heading; server "Opening balance date" error wording.
- **Hardening/tests:** native `disabled` on Add account Save, Reopen, Taxes filed Save/Clear, Import Post; copyDataDir rmSync-in-catch masking + fresh-path guard; shared-opening server refusal (needs an error class); `EditAccountForm` 86 lines, `PackageDialog` ~60; the test gaps listed as m3–m58 in the ledger (mirror/no-name/error-path tests, a few vacuous assertions).

## Rulings made on the owner's behalf (exhaustive, in order)

- Ruling: starting-balance fix offered only when every statement period from the fix date is off by the same amount (≥2 periods, or one file showing the gap at its start) — cost if wrong: a missing first-period transaction could be booked to opening equity in one click.
- Ruling: gap never blocks posting an import; close is where D1 bites — cost if wrong: wrong books stopped only at close.
- Ruling: shared-opening-entry accounts (from Mercury export) read-only, no fix — cost: manual/CPA fix for those.
- Ruling: archived accounts don't count toward the D1 block; reconciled-but-changed months that still match don't count — cost: archived-account mismatch never blocks.
- Ruling: sync due after 20 h, hourly check; new token waits ≤1 h — cost: slightly more syncs.
- Ruling: Mercury sync batches get no starting-balance offer (no beginning balance; seeding is Wave 1) — cost: none now.
- Ruling: "Include receipts" required choice; Tax summary links to Year end for the download — cost: one click.
- Ruling: Discard for waiting CSV/PDF only, not Mercury batches — cost: minor.
- Ruling: "Waiting for your OK" for all waiting file imports; "✓ Matches your statement" replaces "✓ Ties out"; "Tie-out" heading stays to Wave 2 — cost: mixed words until Wave 2.
- Ruling: Year-end window: mismatches for periods ending in the year; missing statements through last month — cost: minor.
- Ruling: mirror unreachable from picker except when sole business; saved mirror choice falls back; e2e 7 becomes API-refuses-writes — cost: mirror screens lose e2e coverage.
- Ruling: backups plain folder copy under <parent>/backups/<first-pending-migration>[-n], never deleted — cost: disk growth per migration.
- Ruling (controller): A4 added as Task 11 — it was in the review's Wave 0.
- Ruling: D2 means the owner's first restart after merge syncs the real books on its own; owner is told before merge — cost: none if told.
- Ruling: F1 Task 11 adds a separate groupKey for import review + rules; payeeKey (1099 aliases, contractor totals, card-payment grouping) unchanged — cost if wrong: none (tax grouping protected).
- Ruling: F2 rule matcher compares against both the old normalization and the accent-folded one — cost: none.
- Ruling: F3 A4 in scope by controller ruling (review Wave 0); new string per Task 11; order table: Task 11 independent — cost: none.
- Ruling: F4 red tests only for genuinely failing cases; ruleSkipped contract pin + audit field mandatory.
- Ruling: F5 Task 4 strips startingBalance (bigint) from auditable(); add a test.
- Ruling: F6 Task 4 extracts ledgerBalanceBefore in gate.ts; Task 6 reuses it (Task 4 before 6).
- Ruling: F7 Task 4 offer null when the statement starts before the existing starting-balance date; test.
- Ruling: F8 name the import_batches query; route 404 for any non-reconcilable account.
- Ruling: F9 one shared helper for the shared-opening-entry rule (reuse openingEntryIds logic).
- Ruling: F10 Task 4 updates fixtures (startingBalance: null in 6 UI test files + toEqual views in core/server).
- Ruling: F11 Task 7 owns reconcile.test.ts unreconciledOpen/countUnreconciled cases and dashboard.test.ts attention.unreconciled; port countUnreconciled cases onto bankMatch.
- Ruling: F12 test stale no-statement period; archived accounts count 0; one shared lastMonthEnd helper.
- Ruling: F13 no-statements note: replace first sentence only, keep "That's expected…".
- Ruling: F14 Task 8 step 4 runs demo.test.ts, tax-mapping.test.ts, api.test.ts, taxes-filed.test.ts; a demo mismatch is fixed in the demo seed, not the rule.
- Ruling: F15 computeChecklist stays free of startingBalanceFixes; closeChecklist adds them.
- Ruling: F16 Task 9 owns taxes.spec.ts checkYearEnd (8 labels, N of M).
- Ruling: F17 add the tax scope to RECONCILE_WRITE.
- Ruling: F18 dedupe months per account in Year end detail.
- Ruling: F19 Task 10 reuses ReviewScreen's existing Discard dialog / DiscardAndRestart instead of a third copy; rewrite imports.test.tsx 264, 699, 873, 877-880 as needed.
- Ruling: F20 order: 1,2,3 independent; 4 before 6; 7→8→9; 10 after 6; 11 independent; merge points README.md, accounts.test.tsx, imports.test.tsx, workflows.spec.ts — run in plan order, one at a time.
- Ruling: F21 accept e2e 7 loses mirror UI coverage. F22 fix the stale "24 hours" comment. F23 Task 1 test tag = journal entry at index n.
- Task 1: complete (commits faf04d7..033ba2b, review clean; Approved). Parked Minors for the final fix wave: (m1) backup.ts copyDataDir leaves a partial dir on cpSync failure — rm it before rethrow; (m2) LOCK_FILE duplicated backup.ts:51 vs client.ts:122 — define once; (m3) no direct test of *.takeover skip. Ruling: park — not required by brief, final fix wave picks them up — cost if wrong: a failed copy leaves a half folder under a normal backup name.
- Task 2: complete (commits 033ba2b..6591e1f, review clean; Approved). Parked Minors for final fix wave: (m4) mockFetch onlyStoredMirror shim is implicit (helpers.tsx:438) — prefer explicit per-test lists; (m5) no test for mirror-current + demo select (CompanySwitcher.tsx:232); (m6) 404 test uses hand-built Routes not routes.tsx. Ruling: park — test hygiene only — cost if wrong: a route regression slips past unit tests (e2e still hits it).
- Task 3: complete (commits 6591e1f..d7f5e52, review clean; Approved; controller verified §5 copy verbatim and e2e mercury 4 passed in task-3-verify.log). Parked for final fix wave: (m7) core sync-status nextRunAfter still lastOk+24h (sync-status.ts:38,49,139; test mercury-sync.test.ts:1039) — align to 20h; (m8) no test at exactly 20h boundary. Ruling: park — unused by UI — cost if wrong: a stale API field.
- Task 4: Ruling: F7 hides the offer when the opening is dated on the first statement's first day (books-start) — constantGapFix labels the gap dayBefore(first.startDate) but measures at period ends (ledgerAt counts <= endDate), so any opening dated <= first.endDate moves every period-end balance. Decided: on the constantGapFix path allow current.date <= first.endDate (offer keeps date = startingBalance.date); keep strict F7 (gap.on < startingBalance.date -> null) for the import-evidence/staged path Task 6 uses. Why: the owner's books-start-dated openings are the main real case; cost if wrong: an offer that doesn't close the gap (pinned by the new apply round-trip test).
- Task 6: Ruling (I1 staged siblings): in review.ts linkOf, withhold startingBalanceFix when the same account has another staged, non-mercuryApi batch with an earlier periodStart (gap line still shows). Why: statementPeriods/newStartDate see only posted batches/ledger lines, so bulk upload Jan+Feb offers a double-counting or overwriting opening. Cost if wrong: owner must post earlier file first to see the offer.
- Task 6: Ruling (I2 missed month): on the import path (startingBalanceFix / fixFor strict mode), when the account ALREADY has a starting balance, offer a "Change" only if (a) the opening is dated exactly gap.on (no room for a missed month), or (b) at least one posted statement period with endDate >= opening date shows the same difference (non-vacuous evidence). Otherwise null — gap line shows, no button. No-opening ("Start at") offers unchanged; constantGapFix (reconcile path) unchanged. Why: with no evidence between opening and file, a missed month and a wrong opening look identical; overwriting a correct opening is worse than no button. Cost if wrong: a genuinely wrong opening gets its button only after one statement posts (reconcile-side constantGapFix then offers it).
- Task 6 fix round 1 commit ae2c40c. Ruling: rule (b) counts any stored statement (posted file, Mercury statement, typed balance) as evidence — all are bank-issued balances; Mercury statements are the owner's main source. Re-review dispatched (opus).
- Task 6: Ruling (re-rule I2b): rule (b) evidence requires a stored statement period WITH activity (ledger lines inside it, PeriodWithActivity.activity) and endDate >= opening date. A statement for a month with no activity is the missed month itself, not evidence. Supersedes "any stored statement" — still counts Mercury/typed/posted when the month has activity. Cost if wrong: a wrong opening whose only evidence month is empty gets no button (reconcile path still offers once activity exists).
- Task 6: Ruling (sibling, minor promoted into round 2 — same harm): the sibling guard also blocks when another staged non-mercuryApi batch for the account has NULL periodStart (a plain CSV with rows) — it may hold earlier rows. Strengthen the Finding-1 test so its post-apply check depends on the sibling guard alone.
- Task 6: Ruling (refine I2b again): evidence month = a stored statement period with endDate >= opening date, the same difference, AND at least one ledger line that is NOT the opening entry and is dated AFTER the opening's date, within the period span. Why: the opening line itself and lines before it say nothing about whether the stretch after the opening was imported. Accepted residual: one stray line still counts (inherent to the signal; conservative enough).
- Task 8: complete (commits 9d0c9f8..94b9d81, review clean; Approved). Rulings: copy "1 month doesn't match your bank" singular accepted as grammatical §5 variant; owner-close real-data check (bankMatch(after closeDate, through 2026-11-30).mismatched === 0) deferred to COPY RUN. Minor (deferred): (m34) CloseBlockedError "Cannot close: Bank statements match" reads inverted (checklist.ts:47-55) — FINAL WAVE: append the count text; (m35) settings.test.tsx:244 title promises singular branch, untested; (m36) CloseDialog Close button native disabled (pre-existing; joins m14 aria-disabled sweep); (m37) no test: mismatch after the closed month doesn't block; (m38) hooks.ts:1143 stale comment; (m39) UNMARKED_TEXT mixes owner mark with computed match — Wave 2 copy pass; (m40) today computed twice checklist.ts:215,217.
- Task 9: Ruling (I2): count DISTINCT calendar months (YYYY-MM of the noStatementEnds on/before the cutoff) across all accounts — "month(s)" then means months. Test: two accounts missing the same month → 1; a card cycle + month-end in the same month → 1. Cost if wrong: the owner can't tell from the count how many accounts lack it (the Reconciliation link shows that).
- Task 10 implementer: sonnet ae61165154837c885. Ruling F19: ReviewScreen's Discard dialog reuses DiscardFileDialog (one component); DiscardAndRestart reused only if it duplicates the same logic, else justified in report.
- Task 11 DONE_WITH_CONCERNS 2e81de8. Ruling: demo/statements.ts:121 → groupKey ACCEPTED (it looks up an import group, not a 1099 payee; F1's intent is payees/contractors/card payments, which stay on payeeKey). Ruling: REFUND merging with the payee's group accepted (a refund belongs with the vendor; categorizing it to the same account is correct). Noted for owner/Wave 1: rules ALREADY saved with prefix-only keys (e.g. "WIRE IN") still match broadly — check the owner's saved rules on the copy run. Review dispatched (opus).
- Final: Ruling: fix wave = F-A aria-disabled sweep (m14,m36,+DiscardFileDialog), F-B close refusal text (m34), F-C bankMatch counts mismatched AND noStatement as DISTINCT calendar months used by Home/close/Year end (plan defect; per-account arrays unchanged), F-D backup partial-folder cleanup + single LOCK_FILE (m1,m2), F-E nextRunAfter 20h (m7), F-F "Starting balance" in Add form + stale comment. Cost if wrong: count semantics — "Doesn't match your bank: 1" when two accounts mismatch in one month (Reconciliation lists the accounts).
- Final: Ruling: m19 (opening dated on statement's first day shows a no-remedy gap) deferred to Wave 1 — changing ledgerBalanceBefore touches Task 4/6 double-count rules; owner unaffected (Mercury statements have no continuity check). Cost if wrong: a new user picking the first-day date sees a confusing warning.
- Final: Ruling: shared-opening server refusal deferred (needs a new error class). Cost if wrong: an API-only caller could double-count; UI never sends it.
- Final: Rulings on "Declined to judge": all accepted as listed (prefix word list product choice; archiving removes mismatches from close block; no Mercury-batch offer; stray-line residual; c2 copy; conservative offer; copy-run checks; sync-during-dialog pre-existing).
- Ruling: copy-run "runs one sync" not observed because the sync wasn't due — the 20h rule is the specified behaviour; scheduler candidate filtering (working, non-demo, token) is covered by tests. Cost if wrong: first real auto-sync unobserved until the owner's next start after 20h.
