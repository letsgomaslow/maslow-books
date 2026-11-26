# Plan 5 outcome: Mercury parity

Completed 2026-11-25 on branch `feature/plan-5-mercury-parity` (f7e604e..0e792e5, 56 commits plus this outcome doc; started 2026-11-24 from main after the Plan 4 merge). Built subagent-driven in a separate worktree, so the main checkout stayed on `main` while the owner ran the app on the real books:
- a pre-flight conflict scan first (97 rows, 29 findings, all adopted as rulings G1–G29);
- then a builder and a reviewer for each task or task pair, with fix rounds where needed (19 tasks, plus Task 7b added by the controller after copy run 2);
- then a final whole-branch review split three ways by area (engine; server, contract and e2e; screens);
- then one fix wave and its re-review, which came back clean;
- then copy run 3, a full check on a fresh copy of the real books with real Mercury read-only;
- then a guard for the copy run's single Important finding, built in three rounds. Each round was re-reviewed, and the last two were checked again on fresh copies of the real books (checks 3b and 3c).

Plan: `docs/superpowers/plans/2026-11-24-plan-5-mercury-parity.md`. Design: `docs/superpowers/specs/2026-11-24-plan-5-mercury-parity-design.md`.

## Result
**What the owner can now do:**
- **Reconcile any bank or card account by month** against Mercury's own statements:
  - the statements load from Mercury (history and daily);
  - the difference is shown per period, and a register and diff finder points at the rows that explain it;
  - a reconciled period can be marked.
  - Home shows the count of unreconciled months, and the close checklist lists them without blocking the close (owner decision).
- **Card sign fixed (Task 7b).** The Mercury card now syncs and reconciles. Its transaction amounts and statement balances are signed independently, so the card is no longer paused forever (it was on main).
- **Invoices from Mercury Invoicing** sync daily and on demand:
  - invoices already in the export are adopted, and new ones are created;
  - each open invoice suggests the deposit that paid it, with "Pays INV-…" on the matched row;
  - match and unmatch are both available;
  - reversed deposits never match.
- **Card-payment worksheet** for the open "card payment to card payable" tasks:
  - pick the card that was paid;
  - preview exactly what would post (19300, the card's own ledger, or resolve only), then record;
  - closed periods get a prior-period correction;
  - the worksheet refuses anything that would leave a stray balance;
  - **the post-copy-run guard:** when the chosen card has rows in the books and no counterpart for the payment, the worksheet also refuses to post onto that card if either:
    - any stored Mercury statement of the card ends on or after the date the posting would land, which is the correction date for a closed-period payment; or
    - the card came from Mercury or is mapped to it, and none of its statements are loaded yet. The worksheet then says "Refresh accounts and load this card's statements".
  - A CSV export is available.
- **Tags** on transactions:
  - a Tags filter, add and remove on an entry, and bulk tagging;
  - tags stay editable in closed and filed years (owner decision), while amounts, categories and dates stay locked.
- **XLSX export** for reports and Transactions, with real numeric cells formatted `#,##0.00`.
- **Receipt links from Mercury** on the transaction panel ("Receipts in Mercury"):
  - fetched only when the section is opened;
  - links are never stored or logged.
- **D-U-N-S Number** in Business details, also printed in the CPA package's `business-details.txt` ("Not on file" when empty).
- **AI provider adapters** (Claude Code, Codex) now run for real:
  - "Test a run" is in Settings;
  - the live Claude Code check passed 3/3.
- **Carried fixes:**
  - the Dec 28 refresh now runs `backfillFromMirror`;
  - the Mercury-comparison e2e runs on any date;
  - the close dialog links its uncategorized count to the General ledger;
  - the Tax mapping wording is clearer.

**Checks (at 0e792e5):** books-core 1153 tests passing (+1 skipped), books-ui 466, books-local 403. Playwright e2e passes 24/24 (two new workflows: reconcile a month, match an invoice payment). Typecheck and Biome lint are clean. All run sequentially by the controller at 0e792e5.

## Copy run 3 (real books, on a fresh copy, at 389b8d2)
The real `.data` folder was not touched. The copy was taken with a before/after manifest. Mercury was called only with GET, through the app's own secret store (owner consent given 2026-11-24), with no request or response bodies logged. The report is figure-free.

| # | Check | Result |
|---|---|---|
| 1 | Open and migrate: 0028–0031 additive (41 tables byte-identical); 48/48 report keys equal to main | PASS |
| 2 | Refresh and mapping: 6 mapped, 4 need mapping, 12 closed. The card is ready, sign as-is (327/327 overlap, 54/54 statements). | PASS |
| 3 | Statement history: 113 statements; a second load writes 0. Zero difference on 85/85 bank and 28/28 card periods. | PASS |
| 4 | Daily sync: 14 new rows, all after the sync start; no false card-statement task | PASS |
| 5 | Invoice sync ×2: 33 adopted, 2 created; the rerun changes nothing | PASS |
| 6 | Invoice matching: 34/34 Mercury payment ids equal a bank row; match/unmatch round trip | PASS |
| 7 | Card-payment worksheet gate | **Triggered**: see below |
| 8 | Receipts: 34/34 lookups 200; 1 receipt found | PASS (link lifetime is a manual check) |
| 9 | Mercury comparison: 17/17 ledgers resolve | PASS |
| 10 | Timings: every call under 0.2 s except the worksheet (~2.4 s) | PASS (minor in backlog) |
| 11 | Tags, D-U-N-S "Not on file" in the CPA package | PASS |
| 12 | XLSX: every P&L amount is a number | PASS |

**The check 7 gate.** All 74 open card-payment tasks have **no counterpart on any card in the books**:
- They are dated Nov 2022–Apr 2025, all in the closed and filed period.
- They are ACH payments to 7 outside payees from 3 accounts.
- Their payable ledger (21000) has carried a one-sided debit since 2022.
- They are not payments to the Mercury card: that card reconciles in 28 of 28 periods, and recording one of them to it broke 11 periods on a clone.

So the target has to be re-decided with the owner (design §6) before anything posts.

**The guard, checked on fresh copies of the real books** (previews only; nothing recorded; previews changed 0 of 43 tables):

| State | Mercury card | All 74 single previews | All 7 "Mark all" groups |
|---|---|---|---|
| As migrated, before Refresh accounts (the state right after merge) | linked by origin, 0 statements | refused: CARD_STATEMENTS_NOT_LOADED | refused |
| After Refresh accounts | mapped, 0 statements | refused: CARD_STATEMENTS_NOT_LOADED | refused |
| After the statement history load | mapped, 28 statements | refused: CARD_STATEMENTS_ALREADY_BALANCE | refused |

"Add a card" still previews to 19300. Rounds 1 and 2 of the guard each failed a state here (round 1 checked the payment's own date, not the 2026 correction date; round 2 missed the unmapped card), which is why there were three rounds.

## Owner decisions
**Made during the plan (2026-11-24):**
- New invoices after Nov 21: yes, through invoice sync.
- Unreconciled months are shown, not blocking.
- Tags are editable in closed years.
- Real Mercury read-only, on a copy first.
- AI is tested live through Claude Code only. API-key (Anthropic, Gemini) live tests are tabled until after Plan 5.
- Business name "Maslow AI, Inc." with EIN (masked), plus D-U-N-S.
- The 74 card payments are identified by the owner through the worksheet.
- The UI/UX revamp and Coach items come in later phases.

**Open, for the owner:**
1. **The 74 card payments.** Which card(s) did they pay? Choose one:
   - (a) name the other issuer cards, so they can be added and their statements brought in;
   - (b) leave the filed years alone and ask the CPA how to clear the 21000 balance;
   - (c) park them in 19300 with a standing balance.
2. **The 4 active quiet checking accounts.** Map them (create), or mark them "Don't sync". Every sync flags them until then.
3. **Two Oct 2026 Mercury card charges are categorized to 21000.** This looks like a miscategorization to check on the real books.
4. **The one 2026 shared deposit** can't be unmatched on its own. Accept that, or ask for group unmatch later (backlog).
5. **Sales tax** books to a revenue ledger the owner picks (ruling G26). Confirm with the CPA.
6. **Manual checks:**
   - open the P&L XLSX in Numbers or Excel;
   - receipt link lifetime of at least 10 minutes;
   - the light and dark browser look;
   - after the merge, Refresh accounts then Sync now on the real books should reproduce copy run 3's checks 2–5.

## Dated follow-ups
- **Before 2026-12-01:** decide on the Mercury Books subscription. Subscribing by Dec 1 keeps it free through Dec 31.
- **2026-12-28:** run the Dec 28 refresh (`books backfill`). Task 1 wired `backfillFromMirror` into it.
- **Before 2026-12-31:**
  - walk the §12.6 side-by-side checklist (a full month in Maslow Books against Mercury Books);
  - go live: Refresh accounts, map the 4 quiet accounts, Sync now, reconcile the open months.
- **After Plan 5:**
  - rerun the AI live checks with API keys (Anthropic, Gemini). Live-check rows 8 and 10 wait on the owner's keys;
  - the Codex live check (row 7).
- **When the final 2026 IRS forms publish** (carried from Plan 4): add the 2026 catalogs.

## Rulings made during execution (with cost if wrong)
108 rulings, in the order they were made. G1–G29 come from the pre-flight scan; the rest from task reviews, the final review, copy runs and the three guard rounds.

- G1 Task 19 test 11 reconciles February (type 950.00 → −7.50 with Unknown Merchant; 942.50 → 0.00; mark reconciled) — E8 is dated Feb 10 — cost if wrong: e2e edit.
- G2 Task 5 adopted exported invoices keep exported remaining_cents/status; gross−applications only for sync-created invoices — cost if wrong: an adopted invoice's balance lags until matched.
- G3 Task 5 daily sync reports invoice outcome in counts.invoices only; only POST /invoices/sync writes an audit row; mock world serves empty /ar lists by default — cost if wrong: no audit row for background unavailability.
- G4 Tasks 5/17 mount POST /invoices/sync and GET /entries/:id/mercury-attachments in routes/mercury.ts (same URLs); no token → notConnected — cost if wrong: route file placement.
- G5 Task 3 testProviderRun takes companyId, shares one helper with runAiTask; off provider refused; test runs count in usage — cost if wrong: one extra usage row per test.
- G6 Task 3 env filter via Object.keys(process.env).filter(stripEnv) in claude-code.ts; run-cli.ts unchanged — cost if wrong: none.
- G7 Task 12 closed and open paths post to the chosen target (19300 or card ledger); already-on-target → resolve only; row carries chosen target; tests add 19300 — cost if wrong: worksheet target wording.
- G8 invoice statuses open/paid/cancelled (export words); unmatch leaving money owed sets paid→open — cost if wrong: status label mismatch.
- G9 Task 10 InvoiceDetail gains mercury:{status,payments[]}|null for Task 11 — cost if wrong: none.
- G10 Task 11 files add books-core/src/queries/entry.ts and server/routes/entries.ts (invoicePayments) — cost if wrong: none.
- G11 Task 7 statement windows start on the 1st of since's month; daily sync passes max(syncStart, today−89); sync.ts added to Task 7 — cost if wrong: 1–2 extra calls per account.
- G12 run every task in plan order (no parallel); phases T1–T2 then one task at a time except where tiny — cost if wrong: slower wall clock.
- G13 Task 16 one row walker feeds reportSheet and reportCsv; CSV bytes unchanged (parity test) — cost if wrong: none.
- G14 Task 10 drops zero-cent allocations before recategorizing (avoid ZERO_LINE) — cost if wrong: none.
- G15 Task 1 seed helper = seedSyncedWithMirror(dataDir) in test/support/ — cost if wrong: helper location.
- G16 Task 2 e2e deep-imports src/dates.ts and src/mercury/books-pull.ts (no barrel; no PGlite in Playwright runner) — cost if wrong: e2e load time.
- G17 each task fixes the existing tests it breaks (lifecycle.test.ts:296 checklist count; settings checklist fixtures `blocks`; UI fixtures lastRun/unreconciled/tags/duns), named in its dispatch — cost if wrong: none.
- G18 Task 10 adds MATCHED_TO_INVOICE in ledger/errors.ts; Task 11 adds it to the server 409 list — cost if wrong: none.
- G19 Task 14 also asserts entry and line rows unchanged (booksSnapshot compares reports only) — cost if wrong: none.
- G20 "locks never bypassed" covers amounts, categories, dates; tag edits on closed/filed years allowed (owner decision) — cost if wrong: closed-year tags editable.
- G21 copy: "Not on file" for empty D-U-N-S; plain AI error message (no raw codes); "1 unreconciled month"/"n unreconciled months" — cost if wrong: wording.
- G22 Task 4 changes only the "no tax category" note strings and their two assertions — cost if wrong: none.
- G23 Task 6 typed end date defines its own period, replacing that month's month-end period; future dates and pre-books-start refused; clearing removes the period — cost if wrong: one period per month only.
- G24 Task 13 "Add a card" preselects credit card via initialKind="creditCard" — cost if wrong: none.
- G25 Task 12 CSV reuses tax/csv.ts helpers; formula guard on text columns only — cost if wrong: none.
- G26 sales-tax line books to a revenue ledger the owner picks (spec); noted in outcome as a question for the tax professional — cost if wrong: sales tax in revenue until the CPA says otherwise.
- G27 fixed route paths before :param paths; unmatch DELETE 404 unless the payment belongs to that invoice — cost if wrong: none.
- G28 Task 16 opening the XLSX in Numbers/Excel is a controller/owner manual check — cost if wrong: none.
- G29 migration order 0028 (T5) → 0029 (T6) → 0030 (T10) → 0031 (T18) — cost if wrong: none.
- e2e asserts the screen's "Dec 31, 2026" (Plan 3 spec + screen unit test), not the brief's "December 31, 2026" — the brief's text was wrong — cost if wrong: none.
- three tests in apps/books-local/server/test/mercury-comparison.test.ts fail from 2027-01-01 (found with a faked clock) — same dated-failure class Task 2 exists to remove; confirmed gap -> fix round after review (pull test: fixed date range in body; the two sync tests: inject "today" through the app's existing clock/today dependency if one exists, else a test-only server option — no new product route parameter) — cost if wrong: small test-only seam.
- "Test a run" refused on the mirror (READ_ONLY_COMPANY), button disabled there — consistent with every other write on the mirror — cost if wrong: owner switches to working books to test.
  - ⚠️1 live behaviour -> controller live check (Claude Code) in progress. Ruling: Codex live run not re-checked in Plan 5 — owner said test AI with Claude Code only — cost if wrong: Codex receipts may still fail until checked (Settings now shows the last run's error, so a failure is visible).
- ⚠️4 AI runs write no audit row — the ai_runs table is their own record (as Plan 3's runAiTask) — cost if wrong: AI runs absent from the audit view.
- checklist balance items gain `ledgerId: string | null` (close/checklist.ts + UI ChecklistItem type) so the close dialog can add &ledger= — books-ui can't reuse core's Year end logic at runtime — cost if wrong: one extra field.
- C1 same number + different amount must NOT create a second open invoice (could take a second payment) — skip it as a conflict, report it in the sync result ("needs review") and audit nothing for it — Mercury invoice numbers are unique per account; an amount change after export needs the owner's eyes -> fix round after review — cost if wrong: an edited invoice isn't synced until the owner resolves it.
- C2 adopted invoice later cancelled in Mercury stays open under G2 -> carry into Task 10: suggestions exclude invoices whose ar_status is cancelled — cost if wrong: none.
- C3 Mercury "Paid" stays open until the owner matches a deposit (brief + G8) -> carry into Task 11: show Mercury's status beside the books status so card-paid / marked-paid invoices are visible — cost if wrong: AR shows those as owed until handled.
- C4 notConnected as 200 {status} accepted (Task 17's planned shape).
- C5 daily sync writes per-row invoice.sync/customer.sync audit rows (every write audited); G3 applies to the run outcome only — accepted.
- C6 a 404 on one invoice's detail must skip that invoice (counted as skipped), not fail the run as "Invoicing unavailable" -> fix round — cost if wrong: one invoice missing until the next run.
  - ⚠️1 shared tree: Plan 5 code could run on real .data if the owner restarts npm start in the main checkout -> Ruling: move Plan 5 work to a git worktree; main checkout back on main — protects real books — cost if wrong: a second checkout on disk.
  - ⚠️2 adoption needs exact number match; ⚠️3 sales-tax remainder sanity; ⚠️7 throttling; ⚠️8 null dates / missing lineItems -> Ruling: all four are checks on the copy-first real run (Done when), plus ⚠️8 guarded in fix round (null-safe dates/lineItems skip the invoice as malformed, not fail the run) — cost if wrong: one invoice skipped.
- a reconciled mark's end date counts as a period end (RF2: an undone reconciled batch stays visible as "Changed since reconciled") — cost if wrong: extra periods in the list.
- $0 statements on unused cards — follow design P5-6: the unreconciled COUNT (Home, close checklist) includes only accounts with activity or a non-zero balance in the period; the period list may still show them as ready -> carry into Task 9 (and reviewer to say whether the engine should expose the filter) — cost if wrong: Home count inflated by idle cards.
- loan accounts and accounts with no ledger are not listed (UNKNOWN_ACCOUNT) — Mercury parity covers checking/savings/credit — cost if wrong: a loan can't be reconciled in the app.
- C1 quarter windows (≤92 days) vs Mercury's "3 months total" — keep; a rejected window fails the load loudly (no silent gap); verify on the copy run, shrink to months if Mercury refuses — cost if wrong: one code change after the copy run.
- C3 card statements now page through full history (100/page) in both history load and daily sync — correctness fix (default page was newest 25) — cost if wrong: more calls per sync.
- C4c StatementHistoryResult added to books-ui + contract (new JSON shapes go in the contract) — cost if wrong: none.
- C4a keep one audit row per load (brief asks for it; idempotency = statements unchanged) — cost if wrong: one audit row per no-op load.
  - ⚠️1 window size, ⚠️2 endDate timezone, ⚠️3 closed accounts (notMapped vs notListed; 400/403 fails whole load), ⚠️4 timing -> Ruling: run the copy-first real Mercury check NOW (before Tasks 8-9 build on it) in a detached scratch checkout at 874ef5e, read-only Mercury, copy of .data; results decide any fix — cost if wrong: none (copy only).
- run 2 waits for the owner to save the Mercury token in Settings (owner action; I never type tokens); then fresh copy → refresh accounts → accept suggested mappings on the copy → sign check → load statements ×2 → invoices ×2 → report. Real "Sync now" only after the owner sees run 2 — cost if wrong: parity checks of Tasks 5/7 against real data wait on the owner.
- don't undo the real sync blindly — first check on copies what it wrote (figure-free); Plan 3's sync is merged, reviewed and undoable from Import history — cost if wrong: the owner may need to undo one batch.
- card sign bug (copy-run-2 bugs 1+2) is Important and in Plan 5 scope (reconciliation parity; Task 7 stores card statements) -> new Task 7b "card sign: transactions and statement balances each get their own confirmed sign; the sign check compares like with like" dispatched after Task 8 completes (G12 sequential) — cost if wrong: the owner's card stays paused/unreconcilable.
- owner must not press "Refresh accounts" in the real app until Task 7b lands — cost if wrong: banks start posting from Nov 22 before the card is decided.
- Differences.signReversed added (statement = −ledger, the copy-run-2 card case) — reporting only; Task 9 shows it first — cost if wrong: one extra field.
- I1 fix now — before trusting a running-balance break inside a period, check the bank's opening (first row's running balance − amount) equals the books' opening; if not, report the earlier period — a wrong divergence date misleads the owner — cost if wrong: none.
- I2 fix now — pair a bank line with a same-amount transfer line from another account's entry within 3 days (no similarity floor), inside the existing periodLines query — a transfer posted twice is the commonest duplicate — cost if wrong: an extra suspect shown.
- ⚠️1 first divergence = first period of the disagreeing RUN that ends at the asked period (not earliest disagreement in all history); update test 7 — an old corrected offset must not haunt later agreeing periods — cost if wrong: an older root cause is shown one level less deep (the owner can step back).
- a period with no statement stays transparent to the run (breaking it could hide an open difference) — cost if wrong: unrelated differences may chain (Jan −5 / Feb none / Mar −20 reports Jan). Possible tightening (end run when amount changes) deferred as T8-rr-m1.
- the card's true posting sign is asIs. Fix the overlap check to compare Mercury's amount with the LINKED CARD-LEDGER LINE (the ledger effect), falling back to amount_cents only for rows with no linked line; statement balances use Mercury's documented "owed is negative" as-is; the gate then agrees and the card un-pauses. Supersedes the brief's "transaction sign stays the overlap CardSign" — cost if wrong: card posts with the wrong sign (guarded by the new tests and copy run 3).
- the implementer must trace every consumer of bank_transactions.amount_cents for Mercury credit-card accounts (sync dedupe vs exported rows incl. the dedupe hash, Transactions grid display sign, 1099 contractor totals, card-payment worksheet, diff finder) so exported (+charge) and newly synced (asIs) card rows behave consistently. If consistency needs a stored-data change or a migration, STOP and report NEEDS_CONTEXT (G29).
- C4 Plan 4 1099 visible change accepted (candidates include exported card charges; card payment-received rows leave the transfer exclusion; reportable totals unchanged, pinned) — cost if wrong: more candidates listed.
- ⚠️2 performance — real size ≈1.4k bank rows (≈0.2–0.3 s est.); Task 10's migration 0030 also adds an index on journal_lines.bank_transaction_id; time 1099 calls on copy run 3 — cost if wrong: slow 1099 screen until 0030.
- C5 Home hides the Reconciliation line on the read-only mirror (unactionable full-history count) — cost if wrong: mirror shows no count.
- C1 close now counts unreconciled inside the checklist transaction (~0.37 s worst case on 18 accounts with no close date) — acceptable — cost if wrong: slower close.
- C2 the copy's already-synced cancelled Feb 2025 invoice keeps remaining=gross (sync skips settled unchanged rows); excluded from open everywhere; real .data stores 0 on its first sync — cost if wrong: one stale number on the copy only.
- C3 additions accepted: invoice_lines.sort_order (deterministic rounding), MATCHED_TO_INVOICE guard in batch undo / Mercury change apply / manual edit+delete (fixes an FK crash), optional {invoiceId} on unmatch (G27 404), listInvoices({open:true}) — cost if wrong: small scope growth.
- I1 fix (b) — refuse unmatching a deposit that carries more than one imported application with a distinct code, and flag those payments `unmatchable` (with the reason) in invoiceDetail so Task 11 hides Unmatch and explains; no group unmatch (one-way door) — cost if wrong: the owner fixes that one deposit with a correcting entry instead of Unmatch.
- I2 fix — the invoice.match audit `after` records the picked ledgerForUnmapped and the affected line descriptions — cost if wrong: none.
- ⚠️7 backfill invoice_lines.sort_order in migration 0030 (not yet on main, so amend it) with a deterministic order; test on a pre-0030 DB fixture with multi-line invoices — cost if wrong: tie pennies land on a different line.
- synced invoices list lines largest first, not Mercury's order (no order survives for existing rows; one rule everywhere) — cost if wrong: line order differs from Mercury's PDF.
- copy runs must use a fresh copy (0030 edited after first commit) — cost if wrong: stale sort_order on a reused copy only.
- C2 core additions accepted (InvoiceRow.mercuryStatus; getSyncStatus.lastInvoiceSync without the diagnostic) — cost if wrong: small scope growth.
- C3 Unmatched deposits lists only deposits fitting an open invoice (brief) — cost if wrong: a deposit for a not-yet-synced invoice appears only after sync.
- I1 fix in core — ask for a ledger only when an unmapped line gets a non-zero share; UI asks the same way; test the zero-share case — cost if wrong: none.
- I2 replace the UI copy of allocatePayment with a server-computed split preview (a GET/POST preview route on a 3-segment path, debounced in the dialog); delete paymentSplit.ts — removes the drift risk and I1's class of bug — cost if wrong: one request per amount change.
- C4/M1 do the grid lock now — Transactions grid shows a matched deposit's category as locked with the reason visible (not tooltip-only) and a link to the invoice; bulk "Set category…" skips matched rows and says how many — before the §12.6 owner run — cost if wrong: small UI change.
- N1 fix — make the reason readable at the column's minimum width (shorter visible text, e.g. "Pays INV-…" as the link, with the full sentence as accessible name/title), verified by real-browser screenshots at 320 px column min and ~1280 px window; also fix N4 (gate PreviewState on previewFor === chosen) since it's in the same dialog — cost if wrong: none.
- Task 12 counterpart rule in books' terms — a payment's checking line books −A (money out); the card's own payment-received row books +A (bookedCentsSql, money in positive on the card's source ledger). Counterpart = card source-account row with bookedCents = +A within 5 business days; never compare amount_cents (exported Mercury card rows store the opposite sign) — cost if wrong: wrong 19300-vs-card-ledger target, caught by tests with an exported-sign card row.
- G7 overrides the brief's "open → 19300": open entries are recategorized to the chosen target (19300 or the card's own ledger) the same way closed ones are corrected to it; an entry already on the target is resolved only — cost if wrong: worksheet target wording.
- Security note (automated commit review, 2026-11-25): tax/csv.ts formulaSafe guards only leading = + - @; OWASP set also includes leading TAB (0x09) and CR (0x0D). Valid (shared by 1099/tax CSVs and Task 12's worksheet CSV). Ruling: fold into Task 12's fix round (it already reuses csv.ts per G25): extend to /^[=+\-@\t\r]/ with tests; leave leading-whitespace stripping out (spreadsheets don't evaluate " =1") — cost if wrong: a crafted Mercury description starting with TAB/CR could become a formula when the owner opens a CSV.
- C1 extra `unchanged` count and C2 `movedTo` on CardPaymentRow accepted (G7 needs the target on the row) — Task 13 consumes them.
- controller-chosen fix round 1 despite Approved: M1 silent skip of a task with no non-card bank line (throw + test), M2 formulaSafe TAB/CR (security scan) + leading '-' test, M3 rollback-after-savepoint test, M4 closed resolve-only test — cost if wrong: one short round.
- Task 13 confirm text comes from the server, not a UI copy of the target rule (same lesson as Task 11 I2): add a read-only engine `previewCardPaid(db, companyId, { taskIds, cardSourceAccountId, correctionDate? })` sharing `targetFor`/close-date logic with `recordCardPaid`, returning per task { taskId, action: "correct"|"recategorize"|"resolveOnly", date, targetLedger {id,name}, liabilityLines [{ledgerName, amountCents}] }, served at `POST /card-payments/preview` (no writes, contract-pinned); a test pins that record equals preview — cost if wrong: an extra route.
- fix round 1 also carries M1 (restore a test that a refusal after a write rolls the whole batch back; Task 12 had this guarantee tested and Task 13 lost it) — real money postings, atomicity must stay pinned — cost if wrong: one extra test.
  - ⚠️ real export tag placement (bank lines?) -> controller checked a scratch copy of the Nov 21 export (deleted after): tags.json is [], 0 of 2662 lines carry tags, 1302 entries; tag-groups.json small. Ruling: the bank-line-tag concern doesn't apply to the owner's books (no imported tags); kept as product note for Task 15 copy (usageCount counts any line) — cost if wrong: none for owner.
- fix round 1 also carries M1 (entry-level before/after compare: an entry whose tag set doesn't change is not counted or audited — brief says so), M2 (validate tags before the empty-entryIds return + tests for empty entryIds, same id in add/remove, bank-only entry), M7 (one-line note on UNGROUPED), M8 (imported duplicate names test) — cheap, M1/M8 are brief text — cost if wrong: one round.
- T15 I1 — tags are entry-level; unmatched new non-bank lines inherit the union of replaced non-bank lines' tags; explicit tagIds win; bank lines never tagged — cost if wrong: a split line carries a tag the owner meant for one half (fixable by retag).
- pull T15 M1 (cap add/remove + chunk/limit), M2, M3 (Add button, no write on change), M4, M5, M7 into fix round 1 — cheap; M6 deferred.
- accept shared shell header CSS change (app.css wraps header to 2nd row only when it doesn't fit) — needed so Export XLSX doesn't clip titles at 1280 / hide under picker at 760; screenshots t16-shots confirm — cost if wrong: one CSS revert.
- GL XLSX exports the rows on screen (≤100), as the brief says — cost if wrong: owner wants whole-period GL export → backlog item.
- books-ui csv.ts stays without formulaSafe (unchanged CSV is pinned); XLSX text cells are String so no formula risk — CSV formula-safety in UI goes to final-review triage.
- pull cheap minors M1 (GL export says it exports this page + page range in file name), M2 (named error class for too-large amounts), M3 (captureDownloads uses vi.spyOn so stubs restore), M4 (reportLines walks the footer's children) into fix round 1.
- the receipts disclosure is hidden on the demo and the mirror (neither can hold a token, so a Settings link would lead nowhere); server still answers notConnected 200 — matches the brief's intent (no dead end) — cost if wrong: one conditional to remove.
- the mirror does not borrow the working company's Mercury token for receipts — the mirror is a comparison view, receipts are on the working books; borrowing tokens across companies widens secret scope — cost if wrong: owner sees receipts only on working books (follow-up if asked).
- card-payment counterpart classification (fills the gap in the Task 12 rule) — classify each task by where the counterpart card row's other line is booked: on 19300 → post the payment to 19300; on the same ledger as the payment's current booking → resolve only (no journal entry, audit row); anything else → refused with a plain reason shown on the row; lives in the shared planner (record==preview), invariant tested: no ledger left with a stray ±A — reason: the pair must net to zero; posting blindly to 19300 strands balances that block every close — cost if wrong: worksheet outcomes per class change; nothing posts on real books before copy run 3 + owner choice.
- copy run 3 gate reports the 74 card-payment tasks counted by those three classes; if most are "refused", re-decide the target with the owner (design §6) before anything posts — cost if wrong: one extra owner conversation.
- a deposit that another entry corrects (reversal) is not matchable — guard on the write (match refuses with a new core code, mapped + contract pin + plain UI copy) and in suggestions/unmatched listing/rules apply — cost if wrong: owner must unreverse to match.
- toErrorBody table-driven refactor (T15-M6) only behind a new exhaustive test of every core error code's status+message written first and green before and after — cost if wrong: none (test guards it).
- D-U-N-S normalizer also strips Unicode dashes U+2010–2015 and U+2212 (owner was told pasted dashes would be fixed) — cost if wrong: none.
- leave (not fixed before merge): UI csv.ts formulaSafe (only ledger names/codes reach it), flushSync warnings (dev-only react-virtual noise), remaining Minors not marked fix-before-merge in the three final reports — go to the outcome-doc backlog.
- park re-review minors (no second fix wave per process): worksheet row shows only its first counterpart's outcome (multi-counterpart rows can read "moves there" while preview/record refuse); card row whose other side is on the card's own ledger is refused as "Split or reversed" though it nets (ruling would resolve) — safe, nothing posts; duplicate "Could not load tags" alert with panel open; misplaced doc comment; imprecise refusal wording — all go to copy run 3 observation + outcome backlog; reversed duplicate counterparts dropping from the agreement check is a copy-run-3-driven follow-up — cost if wrong: some legitimate card payments refused until follow-up; nothing posts wrongly.
- fix the copy-run-3 Important before merge (post-copy-run guard): in the shared planner, refuse "no counterpart" on a card whose stored Mercury statements cover the payment date (new code, 409, plain copy); cards without covering statements keep approach E; owner still decides the 74 targets — it is a safety invariant independent of that decision — cost if wrong: one small extra commit and re-review.
- worksheet build ~2.4 s for 74 rows -> backlog, not fixed — cost if wrong: a 2 s wait on open.
- guard round 2 — refuse "no counterpart" onto a card with rows when (a) any stored Mercury statement of the card ends on/after the POSTING date (correction date for a closed entry, entry date for an open one), or (b) the card is linked to Mercury and has no stored statements yet ("load statements first"); drops the period-start derivation (fixes PG-m1). Then verify on a fresh copy: preview all 74 before and after statement-history load, expect 74/74 refused both — cost if wrong: one more round + copy check.
- guard round 3 — a card also counts as Mercury-linked when its source account's origin is Mercury (not only a mercury_accounts mapping); Mercury-origin cards Mercury no longer lists stay refused until statements exist (fails safe; owner uses Add a card / something else) — cost if wrong: owner can't post a no-counterpart payment onto a closed Mercury card.
- a Mercury-export user who never connects the API can't post a no-counterpart payment onto their Mercury-origin card (refused NOT_LOADED) — accepted, fails safe; backlog for the product (allow statement upload / explicit owner override) — cost if wrong: future non-API users use Add a card / Something else.

## Backlog (deferred minors)
155 deferred minors across 24 groups. IDs point at the review that raised each one.

### Task 1-2

- **T12-m1** (e2e) mercury.spec.ts:141-145 pullAfterBooksEnded asserts a note that is visible from first load, so it does not prove "Pull again" finished; assert the status text instead.
- **T12-m3** (server) The mirror set-up is duplicated in mercury-shadow.test.ts:335-341 and support/mirror-backfill.ts:82-90; a shared createMirrorFrom helper would remove the copy.
- **T12-m4** (server) cli.test.ts:160-167 idempotence test checks only stdout, not that the second run wrote no extra audit row or categorization.
- **T12-m5** (server) The CLI prints "Filled 1 Mercury categorizations" (cli.ts:246), ungrammatical for a count of 1.
- **T12-rr-m1** (server) mercury-comparison.test.ts no longer calls POST /mercury/sync; that route is covered only in mercury-scheduler.test.ts.
- **T12-rr-m2** (server) mercury-comparison.test.ts:136 uses a hand-derived literal from:"2026-02-16" that is not tied to the fixture's sync start.

### Task 3

- **T3-m1** (core) run.ts:891-895 a test-run answer of {ok:false} is recorded as ok but reported INVALID_OUTPUT, so the row and lastRun disagree; untested.
- **T3-m2** (ui) settings/ai/lastRun.ts copies core's AI error wording; the contract pins codes, not wording, and there is no parity test.
- **T3-m3** (core) api/gemini.ts:476 the key check runs on any 400 lacking API_KEY_INVALID, costing one extra GET /models.
- **T3-m4** (ui) ProviderRow.tsx:1787-1789 "Test a run" is disabled with no text saying why (mirror, provider off, no business).
- **T3-m5** (core) ai-claude-code.test.ts:1133-1134 env test pins PATH but not HOME.
- **T3-m6** (core) cli/codex.ts:22 strips only CODEX_API_KEY and OPENAI_API_KEY, so OPENAI_BASE_URL still passes through; fix before Codex is turned on.
- **T3-m7** (ui) ProviderRow.tsx:1792-1794 every row renders an empty role="status" paragraph (intentional; may add a small gap).

### Task 4

- **T4-m1** (core) close/checklist.ts windowBalances SQL select line is very long and unformatted.
- **T4-m2** (core) ledgerId is also set on the clearing checklist item, which has no link; no test covers it.
- **T4-m3** (core) The GL window link includes prior-period corrections while the blocking count excludes them (same as Year end).
- **T4-m4** (server) The apps/books-local/dist bundle contains the old types; a build artifact, presumably untracked.

### Task 5

- **T5-m1** (core) invoices-sync.ts:242-247 customer adoption depends on list order; the name/email fallback can claim a row that a later customer id owns, creating a duplicate.
- **T5-m2** (core) invoices-sync.ts:241-263 Mercury customer deletedAt (design section 7) is ignored; a soft-deleted customer is created or adopted as live.
- **T5-m3** (core) invoices-sync.ts:434-443 linesOf labels a rounding residual, a discount or a missing lineItems as "Sales tax" with a null ledger.
- **T5-m4** (core) invoices-sync.ts:415-424 remaining can go negative (stored with status paid) if Mercury lowers a matched synced invoice; no CHECK constrains it.
- **T5-m5** (core) Test gaps: no sync-created invoice with nonzero applications (G2 branch) and no null-email customer case.
- **T5-m6** (server) invoices-tags.test.ts "the mirror is refused" covers the mirror but not the demo refusal.
- **T5-m7** (core) The migration upgrade test and the server route test were written after their code (process only).
- **T5-rr-m1** (core) invoices-sync.ts:408 two Mercury invoices sharing a number: the first adopts the exported row, so the second is created.
- **T5-rr-m2** (core) isDated checks truthiness only; a non-ISO date string passes and is stored via slice(0,10).
- **T5-rr-m3** (core) A malformed invoice (missing lineItems) is detected after the payments call, costing one extra request per run.
- **T5-rr-m4** (ui) The UI type repeats the four skip-reason literals instead of importing the core union; the contract Same check catches drift.

### Task 6

- **T6-m1** (core) reconcile/periods.ts:115-123 the spans x daily non-equi join grows with spans times days; a running window sum would be linear.
- **T6-m2** (core) No card file-batch reconcile test; card signs for file statements rest on the tie-out convention (gate.ts:38).
- **T6-m3** (core) periods.ts:9 imports addMonths from the synthetic-data module synth/ledger.ts; it belongs in dates.ts.
- **T6-m4** (core) periods.ts:152 statusOf ignores the statement source, so a typed balance with the same cents re-marks an undone file batch reconciled.
- **T6-m5** (core) reconcile.ts:144 assertTypedDate uses the real localToday(), unlike the injectable today on the read API.
- **T6-rr-m1** (core) reconcile.test.ts stale-ledger-0 test says "no activity" in its title but does not assert activity.
- **T6-rr-m2** (core) No test for a ready period with a zero ledger but activity (should count as unreconciled).
- **T6-rr-m3** (core) periods.ts:236 rebuilds a new object per period only to drop activity.

### Task 7

- **T7-m1** (core) statement-history.ts:87,92-96 notMapped lists one real account twice (the suggested source account is reported again).
- **T7-m2** (core) statement-history.ts:94 archived Mercury-origin source accounts are reported notMapped forever.
- **T7-m3** (core) No sync test for card paging (more than 25 cycles, limit=100, start_after) or statement idempotency (mercury-sync.test.ts:111,169).
- **T7-m4** (core) statements-check.ts:85 endDayOf has no test with a non-midnight or garbage timestamp.
- **T7-m5** (core) statements-check.ts:9 imports addMonths from synth/ledger.ts; it belongs in dates.ts.
- **T7-m6** (core) statement-history.ts:120-129 Mercury is read outside any lock, so a sign flip or re-map mid-load can write rows with a stale sign or ledger.

### Task 7b

- **T7b-m4** (core) test/mercury-card-export-sign.test.ts:147 "a genuine flip is still a flip" only exercises the no-linked-line fallback; rename it or add a linked-row case.

### Task 8

- **T8-m1** (core) Untested: same-date pair, 3-day boundary, register truncation at 2,000 lines, mid-month card register, and the earlier-period fallback.
- **T8-m2** (core) differences.ts:69-73 the direction CTE includes excluded and added rows and scans every posted batch of the account on each call.
- **T8-m3** (core) A single-day newest-first file uses the first/last-date heuristic (csv/parse.ts:101) and essentially cannot tie out; infer order from running balances.
- **T8-m4** (core) register.ts:57-60 periodEnding does not clip to today, so a future month end returns a register instead of INVALID_DATE.
- **T8-m5** (core) Duplicates that straddle a period boundary (Mar 31 / Apr 1) are missed.
- **T8-rr-m1** (core) differences.ts:111-126 runStart ignores the amount, so differences with different causes can chain across a no-statement period.
- **T8-rr-m2** (core) register.ts:136 uses a discard-destructure ({ transferLeg: _transferLeg, ...l }) to strip a field; build the RegisterLine explicitly instead.
- **T8-rr-m3** (core) No tests for a card period, several statement files on one day, or the 3-day transfer boundary.

### Task 9

- **T9-m1** (ui) ReconciliationScreen.tsx:118-120 month-pill label and status are sibling spans, so the name may read "JanReconciled"; add a separator or aria-label.
- **T9-m4** (ui) ReconciliationScreen.tsx:197-198 the no-statements note says "nothing is wrong with the books", more than the screen knows.
- **T9-m6** (ui) DifferencesPanel.tsx:79,88 says "No single row explains the difference" after a reversed-sign line, or when there is no difference at all.
- **T9-m7** (ui) ReconciliationScreen.tsx:166 "Find the difference" is offered for noStatement periods with no difference; relabel "Look for duplicates".
- **T9-m9** (core) close/checklist.ts:180,230 closeBooks computes the non-blocking unreconciled count it can never use (about 0.1-0.4 s).
- **T9-m10** (core) dashboard/metrics.ts:263 the mirror's Home count walks the whole history and is then hidden.
- **T9-m11** (server) reconciliation.test.ts:106 leaves a mercury_statements row in the shared harness; (ui) home.test.tsx:214 clears localStorage at the end of the test body, not afterEach.
- **T9-m12** (ui) MercuryStatements.tsx:112-115 checkSigns keeps only the last of several errors, and a stale error is not cleared by a later success.
- **T9-m13** (ui) Untested: a 409 from Mark in the ErrorAlert, a failed accounts load, periods refetch after a write, and "Go to that period" crossing a year.
- **T9-rr-m1** (ui) The not-connected advice still shows beside a failed connection check (and while the check is pending).
- **T9-rr-m2** (ui) reconcileText.ts "Nothing to check against yet" can be false when a closed statement exists but could not be read; soften the wording.
- **T9-rr-m3** (ui) reconcileText.ts "Settings lists the same evidence" names Settings but has no /settings link.
- **T9-rr-m4** (ui) MercuryStatements.tsx useLoadFailure hides an accounts refetch failure once data exists.
- **T9-rr-m5** (ui) The load result's "Sign couldn't be confirmed" list uses the books account name while step 3 uses the Mercury account name.
- **T9-rr-m6** (ui) The signUndecided list is tested only through statementLoadGroups, not rendered; "Nothing to check against yet" is tested only as a unit.

### Task 10

- **T10-m1** (core) invoices/match.ts:94-115 sequential partial payments drift a cent per line between ledgers when lines map to different ledgers; totals stay exact.
- **T10-m3** (core) mercury/changes.ts:107 the MATCHED_TO_INVOICE guard is untested, and a matched deposit reversed after its period closes can be neither applied nor unmatched.
- **T10-m5** (core) invoice-match.test.ts:792 is named "another company's is not found" but never creates a second company.
- **T10-m6** (core) invoices/match.ts:231-234 with invoices-sync.ts:468: unmatching after a Mercury cancel leaves a non-zero remaining on a cancelled invoice.
- **T10-rr-m1** (core) invoices/line-order.ts:285-288 the third sort key is the ledger id, which can vary per import for otherwise equal lines (cosmetic).
- **T10-rr-m2** (core) invoices-sync.ts:554-556 the in-place line update writes unchanged columns (.set(l)).
- **T10-rr-m3** (core) sharedDepositSql counts any other application, not only imported ones; its name and comment would be wrong if the unique index changes.

### Task 11

- **T11-m2** (ui) invoices.test.tsx:3582 the entry-panel "no split editor" test is vacuous: the fixture has no bank transactions, so the !paysInvoice gate is untested.
- **T11-m3** (ui) InvoicePanel.tsx:1612-1675 and InvoicesScreen.tsx:2003-2066 are each about 64 lines, over the 50-line rule.
- **T11-m5** (ui) InvoicesScreen.tsx:2122-2124 "Mercury: Unpaid" shows beside every Open or Overdue synced invoice; noisy.
- **T11-m6** (ui) invoices.test.tsx:3192-3196 test name claims no Sync button on the mirror but never renders the mirror.
- **T11-m8** (core) The core lastInvoiceSync assertions were written alongside the code, not run red first (process only).
- **T11-m9** (ui) MatchDialog.tsx:2263-2282 InvoiceChoice renders an empty select with no loading text while ?open=true loads.
- **T11-rr2-m1** (ui) The Pays-INV link's own accessible name is "Pays INV-..."; the reason is a preceding sr-only sibling.
- **T11-rr2-m2** (ui) The "Matched" method badge is hidden on invoice-paying rows, and EntryPanel shows no "Matched" label for them (the filter still offers it).
- **T11-rr2-m3** (ui) The wrapper title on the lock text is a hover-only fallback.

### Task 12

- **T12w-m5** (core) Two "card" definitions disagree (detectors.ts:19 NON_CARD_SOURCE_SQL vs classOf); see FR-core-M1 for the loan divergence.
- **T12w-m7** (core) One card counterpart row can back two equal payments within 5 business days (counterpart matching is not exclusive).
- **T12w-m8** (core) cleanup/card-payments.ts is long (about 490 lines); split point list/CSV from record if it grows.
- **T12w-rr-m1** (core) batchAudit relies on actor names (test helper style).

### Task 13

- **T13-m2** (ui) CardPaymentsScreen.tsx:1962 the open-row "Something else..." path (useOpenEntry) is untested.
- **T13-m5** (ui) The worksheet row action ("Paid card...") is off-screen at 760 px, reachable only by scrolling each group's table sideways.
- **T13-m6** (core) The MISSING_CLEARING_LEDGER message mentions 19000 and transfers on the card-payments screen (only if 19300 and 19000 are both missing).
- **T13-rr-m1** (ui) A 50 ms real-time wait in a UI test can only under-detect, never false-fail.

### Task 14

- **T14-m3** (core) queries/tags.ts:25-33 usageCount counts bank-line tags but row/filter counts (queries/transactions.ts:101-104,187-190) do not, so a bank-only tag shows used yet filters to 0 rows.
- **T14-m4** (core) Unmatch restores the pre-match line snapshot, silently overwriting any tag change made on the matched deposit.

### Task 15

- **T15-m6** (ui) TransactionsScreen() is 74 lines and useTransactionFilters is 51, over the 50-line rule.
- **T15-rr-m1** (ui) TransactionsFilters.tsx onBlur: the Tags filter stays open when focus leaves to browser chrome (closes on outside press or Esc).
- **T15-rr-m2** (core) resolveTags honours explicit tagIds on bank lines; no caller passes them.
- **T15-rr-m3** (ui) tagSummary says "any tag" when the URL holds only unknown tag ids, while the filter still applies and returns 0 rows.
- **T15-rr-m4** (core) core setEntryTags read phase is unchunked and non-HTTP callers are uncapped (the HTTP route caps 5,000 entries).

### Task 16

- **T16-m5** (ui) TransactionsExport.tsx:821-823 a batch-filtered Transactions export is named by the shell period, so its rows can fall outside the dates in the file name.
- **T16-m6** (ui) flushSync warnings from react-virtual in DataGrid test output (29 to 32); useFlushSync:false at DataGrid.tsx:139 would silence them.
- **T16-m7** (ui) export/xlsx.ts:346 imports write-excel-file statically; a dynamic import would trim the initial chunk.
- **T16-m8** (ui) screens/reports/csv.ts and export/xlsx.ts + ExportXlsxButton.tsx import each other's helpers; move centsToDecimal, downloadBlob, exportFileName into export/.
- **T16-u1** (ui) screens/reports/csv.ts has no formulaSafe; only ledger names and codes reach it today, and money columns must keep a leading "-".
- **T16-u2** (ui) At 760 px the one-row shell header clips titles and the Transactions header overflows (pre-existing, not from Task 16).
- **T16-u3** (ui) Export CSV on Cleanup tasks and Tax summary stays in the shell header, not in a report controls row.
- **T16-u4** (ui) The General Ledger export covers only the current page (labelled "Exports this page"), not the whole period.

### Task 17

- **T17-m2** (ui) MercuryReceipts.tsx:77 and :45 the mb-entry-receipts__list class is on both the wrapper div and the inner ul.
- **T17-m3** (ui) MercuryReceipts.tsx:78-80 loading, empty and not-connected text are not in a role="status" region.
- **T17-m4** (server) mercury-attachments.test.ts:49,60 depend on test order, and "an unknown entry is 404" (:82) passes with no route mounted; assert the message is not "No route for".
- **T17-m5** (core) No core test for a 200 with attachments [], and no server test that a demo or mirror company gets notConnected 200.

### Task 18

- **T18-m2** (ui) businessProfile.ts a separator-only D-U-N-S draft ("- -") blocks Save in the UI although the engine treats it as clearing the field.
- **T18-m3** (core) mercury/org.ts:52 the duns entry in MERCURY_UNAVAILABLE_FIELDS is pinned by no test (nothing reads the list).
- **T18-m4** (e2e) demo.spec 6b flakes when e2e runs concurrently with npm test; run them separately.
- **T18-m5** (core) demo/seed.ts:42 the demo profile has no D-U-N-S, so the CPA package line is not exercised in the demo.

### Task 19

- **T19-m2** (e2e) workflows.spec.ts:462 the April import tie-out result is not asserted; only that the Tie-out region is visible.
- **T19-m3** (e2e) workflows.spec.ts:361-366 saveStatementBalance's "Save balance is enabled" wait can pass before the click's request starts (cosmetic).
- **T19-m4** (e2e) e2e/seed.ts:40-45 customers and ledgers are loaded in full and filtered in JS instead of a where clause.

### Copy run 2

- **CR2-m1** (core) The Mercury sync run's duration is not recorded.

### Final review

- **FR-core-M1** (core) Card/bank defined three ways (detectors.ts:19, suggest.ts:75 DEPOSIT_SHAPE, classOf); DEPOSIT_SHAPE admits loans, so a loan inflow can be offered as an invoice payment.
- **FR-core-M2** (core) "End of last month" is computed twice (dashboard/metrics.ts:258, reconcile/reconcile.ts:99); add endOfPreviousMonth to dates.ts and move addMonths out of synth/ledger.ts.
- **FR-core-M3** (core) CardPaymentError lives inline in cleanup/card-payments.ts:38 while other domains have errors.ts; INVALID_DATE comes from two error classes.
- **FR-core-M4** (core) mercury/statements-check.ts:64 cardStatements re-implements cursor paging because getAllCursor hard-codes limit 1000 (credit endpoint max 100).
- **FR-core-M5** (core) mercury/statement-history.ts:62 signUnconfirmed gates card statements on the card's transaction sign, which expectedOf has ignored for credit accounts since 7b.
- **FR-core-M6** (core) The daily sync's statementChecks window drops card statements older than today minus 89 days, so stale ones are re-derived only by a history load.
- **FR-core-M7** (core) cleanup/card-payments.ts:482 a closed-year card-payment correction (correct()) carries no tags, while the open path (recategorize()) keeps them.
- **FR-server-M1** (server) server/errors.ts:240 passes NotFoundError text (with ids) to the owner on invoice, attachment and AI routes; card-payments wraps it via plainNotFound.
- **FR-server-M6** (docs) README.md:202-225 the CLI block omits `books backfill` (used by step 5a) and says nothing of Plan 5 flows (reconciliation, invoice sync, card worksheet, tags).
- **FR-server-M7** (server) schemas.ts:190 cardPaidBody.taskIds has no .max(); aiTestRunBody (:329) and statementsLoadBody are not .strict().
- **FR-server-M9** (e2e) workflows.spec.ts:368,:460 run two heavy workflows at the default 60 s timeout under 4 workers; add test.slow() on test 12 and a README note not to run e2e with npm test.
- **FR-ui-M1** (ui) Focus falls to body after in-place writes: TagPicker.tsx:101 chip removal, AddTag, TagsSection.tsx:68,:123 Delete, DifferencesPanel "Go to that period".
- **FR-ui-M2** (ui) StatementBalanceForm.tsx:60-87 and TagsSection.tsx:207,:215 field errors are not tied to their input (no aria-invalid or error id in aria-describedby).
- **FR-ui-M3** (ui) SyncInvoices.tsx:46 and MercuryStatements.tsx:71 mount role="status" already holding its text, so it may not be announced.
- **FR-ui-M4** (ui) InvoicePanel.tsx:277-278 UnmatchConfirm stays mounted and is never reset, so one payment's refusal reappears when the dialog opens for another.
- **FR-ui-M5** (ui) export/xlsx.ts:16-25 the moneyCell bound (MAX_SAFE_INTEGER cents) and its comment are wrong; bound at under 10^15 cents.
- **FR-ui-M6** (ui) Copy: reconcileText.ts:37 shows a signed difference; DifferencesPanel.tsx:88 contradiction; jargon "card liability"; InvoicePanel titles any load failure "Invoice not found".
- **FR-ui-M7** (ui) LEDGER_WRITE and INVOICE_PAYMENT_WRITE lack the tags scope; "company"-scope writes also invalidate mercuryAttachments and cardPaidPreview, contrary to keys.ts:37-50 comments.
- **FR-ui-M8** (ui) Over 50 lines: StatementBalanceForm 62 (:29), InvoicePanel 64, TransactionsScreen 74, useTransactionFilters 51, CardPaidDialog 51, AccountForm 71.
- **FR-ui-M9** (ui) Repeated helpers: who(d) x3, plural x4, humanize x2, dateText variants, and about a dozen query hooks repeating useBooksApi/useCompanyId/skipToken boilerplate.
- **FR-ui-M10** (ui) CardPaymentsScreen.tsx:178 the "Mark all N as paid to..." group button has no payee in its accessible name.
- **FR-ui-M11** (ui) hooks.ts:321 and MercuryReceipts.tsx: an open receipts list is never refreshed, so a link can expire while shown if Mercury's link lifetime is short.

### Final fix wave re-review

- **FFW-rr-m1** (ui) CardPaymentsScreen.tsx:268-277 a multi-counterpart row shows only its first counterpart's outcome while preview/record refuse; drop reversed duplicates from the agreement check.
- **FFW-rr-m2** (core) cleanup/card-payments.ts:260 a counterpart whose other side is on the card's own ledger is refused as "Split or reversed" though the pair nets; safe, nothing posts.
- **FFW-rr-m3** (ui) Two identical "Could not load tags" alerts (TransactionsScreen.tsx:98 and TagPicker.tsx:153) show when the entry panel is open after a failed tags load.
- **FFW-rr-m4** (core) Misplaced doc comments: profile/fields.ts:130 (duns() has none) and api/types.ts:170-175 (StatementHistoryResult undocumented).
- **FFW-rr-m5** (server) The COUNTERPART_BOOKED_ELSEWHERE message says "booked to another account" for every refusal, including split, reversed and disagreeing counterparts.

### Copy run 3

- **CR3-m1** (core) The card-payment worksheet build takes about 2.4 s for 74 rows (each single preview about 28 ms).
- **CR3-o1** (core) Observation: on the copy, the Mercury comparison disagrees on 8 of 14 rows, 6 of them because ours is uncategorized with AI off.
- **CR3-o2** (core) Observation: Unmatch re-creates the deposit's category line with a new id (content identical).
- **CR3-o3** (core) Observation: two Mercury card charges from Oct 2026 are categorized to 21000.

### Post-copy-run guard (c07fc73..0e792e5)

- **PG-m4** (core) The guard queries statements once per payment (39 queries for the largest Mark all); hoist to one query per card per batch if batches grow.
- **PG-m5** (ui) A batch preview with one refused row refuses the whole batch with the server message (as COUNTERPART_BOOKED_ELSEWHERE does); a per-row refusal in preview would let the rest be recorded together.
- **PG2-mB** (core) The guard runs before the action is known, so a payment already on the card's own ledger (resolve only, posts nothing) is refused too, with a "paid to a different card" message.
- **PG2-mC** (core) For a closed entry with an invalid explicit correctionDate, the statement refusal fires before INVALID_DATE / CLOSED_PERIOD (nothing is written either way).
- **PG3-m1** (core) No test of a Mercury-linked card whose statements all end before the posting date going to its own ledger (the own-ledger tests now use csv-origin cards).
- **PG3-m2** (core) card-payments.ts header comment (line 12, 160 cols) and the NOT_LOADED doc comment (135 cols) exceed 120 columns.
- **PG3-m3** (product) A Mercury-origin card that can never load statements (Mercury no longer lists it, or a Mercury-export user who never connects the API) is always refused for no-counterpart payments; allow a statement upload or an explicit owner override later.

### Excluded (fixed before merge or covered elsewhere)

T12-m2, T7b-m1 (index in 0030), T7b-m2/m3, T9-m2/m3/m5/m8, T10-m2/m4, T11-m1/m4/m7, T11-rr-m2/m3/m5, T13-m1/m3, T13-m4 (report wording only), T14-m5/m6 (Task 15 cap/chunk and mapped copy), T15-m1..m5/m7, T16-m1..m4, T17-m1, T18-m1 (dashes), T19-m1, G8/INV-0002 seed, T15-M6 toErrorBody half, T11-M7 contract pins.
