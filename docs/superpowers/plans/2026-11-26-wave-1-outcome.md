# Wave 1, one Sync and "Needs you": outcome

**Branch:** `feature/wave-1-sync-needs-you` (from main `1e97e5b`). **Spec:** `docs/superpowers/specs/2026-11-26-wave-1-sync-and-needs-you-design.md`. **Plan:** `docs/superpowers/plans/2026-11-26-wave-1-sync-and-needs-you.md`.

## What shipped (12 tasks + one fix wave)

| # | What the owner gets | Commits |
|---|---|---|
| 1 | Choosing a category counts as reviewed, with a restorable prior state | dfdbf56 |
| 2 | The owner's own earlier import picks are approved once (decision 3) | 3cec380 |
| 3 | Waiting uncategorized rows get "same as last time", then AI by payee group | 4570d44, aea6b53 |
| 4 | Sync loads only new statements and seeds a new account's starting balance from Mercury | 5efa614, 977ae85 |
| 5 | Months that match the bank are marked; certain invoice payments are matched | e1154c1, 5927931, 016cfa5 |
| 6 | One Sync runs every step in order, and categorizing never fails the sync | e23caaf, 1db588e |
| 7 | No more one cleanup task per uncategorized row; open ones are retired | 4318565 |
| 8 | One ordered "Needs you" list (`GET /needs-you`); lock offers the earliest passing month | 4a3f2a8, 5f6b910 |
| 9 | Home's Needs you list: approve, lock, continue, and real task fixes | 51b2d2f, 66e7449 |
| 10 | Change or pick a group's category with Undo and "Always do this" (teaches a rule) | 4d420cf, 1250675 |
| 11 | One header Sync; it maps new accounts and re-checks paused accounts; the manual sync, statement and re-check controls are gone | f2b71c8, 40e1359, 50c6571 |
| 12 | e2e: sync then approve; change with "Always do this" | 0d266e3 |
| fix wave | Seeding no longer double-counts staged rows; one account's 404/400 no longer fails every sync; one-time full statement history; honest paused items; invoice deposits only offered to match, labelled "Matched to invoice {n}"; Home follows every sync; header count for file-only businesses; "Archive it" works; auto-matches recorded as auto; restore takes only known methods | 1aab862..3141c38 |

## Verification (at 3141c38)

- core 1331 passed / 1 skipped; books-local 420; books-ui 550; typecheck and lint clean; e2e 27/27. The wave started at 1224 / 407 / 521 / 25.
- Every task passed a task review. The final whole-branch review found 1 Critical, 6 Important and 8 Minor problems, plus 6 MUST-FIX deferred minors. One fix wave followed, then a scoped re-review: 22 fixed, 3 deferred by ruling (M1, M5, M6), and 1 new Important problem (N1, below).

## Copy run on the owner's real books (cloned data folder, port 5181)

The copy ran with sync off, secrets kept in memory and the fake AI provider, so it made no Mercury call and never touched the Keychain.

- **Start-up:** the copy opened with no backup, because there was no pending migration.
- **Needs you · 7:**
  - 3 imports to continue (Mercury Checking ••8740, ••6330 and ••0507, 2 rows each);
  - 2 invoice payments to match (INV-35: $28.67 and $1,093.07);
  - 592 rows to check and approve, in 148 groups;
  - 16 rows that need a category, in 10 groups.
- **Close checklist through 2026-11-30:**
  - 610 transactions to review, which equals 592 + 16 + the 2 invoice deposits;
  - 0 open cleanup tasks (the retired kinds were resolved);
  - an uncategorized balance of 2 rows, $5,406.18;
  - ✓ Bank statements match;
  - 1 month with no statement.
- **Not exercised:** a real sync. It would call Mercury, and that needs the owner's consent. Tests cover the sync with the fake Mercury.

## After merge

- The owner's next `npm start` makes no backup, because there is no migration. The first sync that becomes due runs a **one-time full statement-history load** for each mapped Mercury account, so expect one long first sync.

## Fixed before merge (owner: "Fix both, then merge")

- **N1** (5794598): `countUnreviewed` skips corrections and the originals a correction points at, using the same SQL fragments as Home. Home, the close checklist, the dashboard and year end now agree, so a reversed, unreviewed entry no longer blocks the lock. Tests: `lifecycle.test.ts` and `needs-you.test.ts`, which now offers the lock after a reversal.
- **N7** (78fec65): the header wraps onto a second row instead of crowding. The title is never truncated, and Sync and "Needs you · N" stay visible from 1400px down to 375px (checked with screenshots).
- Scoped re-review: both fixed, nothing new that blocks.
- Suites at 78fec65: core 1333 (+1 skip), ui 553, local 420, typecheck and lint clean, e2e 27/27.

## Backlog (deferred)

- **Goal 8:** an owner-set sign for a truly ambiguous card. It needs its own design, because it would weaken Wave 0's sign-trust gate.
- **N2:** an account whose first sign check Mercury refuses stays paused, with no Needs-you item. The run's `unanswered` list is never read.
- **N3:** the statement-history load treats only a 404 as one account's problem. A 400 stops history loading for every account; the sync itself still finishes.
- **N4:** an account Mercury doesn't list as active (a frozen card, a brief empty listing) is shown as "closed", with "Archive it".
- **N5:** the same action has two names, "Post a correction" and "Post correcting entry". **N6:** the link from Home to a Cleanup task moves no keyboard focus.
- **M1:** a documented lag. **M5:** marking for file-only businesses. **M6:** the server routes stay.
- **M7:** the one-match-per-line index still names only `user`; the in-transaction check enforces the rule. **M8:** a method outside the known list comes back as null on undo.
- Header polish: at narrow widths the taller header no longer lines up with the sidebar brand border. Already true before this wave: a squeezed "Oct" chip at 800px, and the sidebar takes about 100px at 375px.
- The task-level deferred minors are in the appendix. The final review triaged them, and those not fixed in the fix wave are LEAVE.

## Rulings made on the owner's behalf (exhaustive, in order)

- Ruling: T4's integration test seeds explicitly (loadNewStatements → seedStartingBalances) before calling syncMercury; full in-sync wiring is proven in T6 — spec order is §5.1 and T6 owns it — cost if wrong: one duplicated assertion in T6.
- Ruling: T2 backfill runs at server start-up (not first sync) — covers file-only businesses; told the owner 2026-11-26 — cost if wrong: backfill timing only.
- Ruling: T5 owner-unmark test may change the period's books by any audited means (e.g. post an entry in the month and type/store a matching statement) — the assertion is what binds — cost: none.
- Ruling: all logs go to the workspace path above, not maslow-books/.superpowers — the sdd-workspace script places workspaces at the git root — cost: none.
- Ruling: "Same as last time" applies only the AI-suggestable ledger set (revenue/expense, not archived, requiredPurpose null); a latest approved entry on any other ledger, or a split, gives no history — spec "the category the owner last approved" + anti-goal of auto-booking unpaired transfers to another account — cost if wrong: fewer rows prefilled, AI fills them.
- Ruling: correction/reversal entries (corrects_entry_id set or creation_source='correction') are excluded from selection — they are system bookkeeping, not new bank activity — cost: such rows stay Uncategorized for the owner.
- Task 3: parked — one-row group sends that row's amount as the group total — Ruling: spec §5.2 sends count+total per group; a 1-row total is still the group total, no description/date/account goes out; privacy rule met.
- Ruling: seeding skips (does not throw) an account whose seed date is in a locked period — CLOSED_PERIOD for one account must not stop others or fail the sync — cost: that account waits for the owner (Needs you shows its mismatch/awaiting state).
- Ruling: no back-fill of statements before the latest stored one in loadNewStatements — new accounts get full history on first load (none stored), and the owner already ran the history load — cost: an older mapped account with only recent checks stored and no opening is never seeded (stays as today).
- Ruling: readyToLock walks months from first-after-close to last ended month and takes the first whose checklist passes — spec §5.3.7 text ("earliest month ... whose close checklist passes") overrides the brief's "first month after" reading — cost if wrong: an item for a later month while an earlier fails (locking through it is still checklist-valid).
- Ruling: chooseSign only in the paused state (cardSignEvidence present, cardSign null; reuse syncState) — spec goal 8 "card sign unclear" is the paused state; brief's "cardSign null" was a plan defect — cost if wrong: an unchecked account shows no prompt until its first sync checks it.
- Ruling: Task 9 renders matchPayment under "To fix" as "Match a payment to an invoice" (spec §5.5/§5.3 line 368) opening the invoice match; the double listing with checkAndApprove (Task 8 minor) stays for final review — cost: one deposit offered two ways.
- Ruling: e2e tests 1 and 3 (broken by Task 7's intended retirement of per-row tasks) are rewritten to the Needs-you flow in Task 12, which owns e2e — cost: e2e suite red until Task 12.
- Ruling: Task 10 hides [Change] on source "matched" groups (owner's undo for an invoice match is the existing unmatch, spec §5.3 line 367); "Matched to invoice {number}" needs invoiceNumber on ApproveGroup — deferred to final review — cost: matched groups show "Matched" without the number.
- Ruling: a rule made by "Always do this" is saved ahead of any enabled rule that already matches entry 0's description and direction (priority just below it); Undo stays a delete — spec §5.2 says every change teaches; brief silent on precedence — cost if wrong: an owner rule may outrank a narrower older rule.
- Ruling: e2e tests 1 and 3 stay red through Task 11 (Task 12 rewrites them per the Task 9 ruling); Task 11 keeps every other e2e green and updates specs that click removed controls.
- Ruling: plan defect — spec goal 1 "one Sync does everything" + §5.1 step 1 "accounts and signs" absorb the removed controls' work: planAccounts calls proposeMapping after refreshMercuryAccounts when any account is unmapped (not ignored), and re-runs detectCardSign for paused accounts (evidence present, cardSign null) each run; separate core commit inside Task 11 with a core test — cost if wrong: one extra Mercury transactions fetch per unmapped account per sync, and a paused sign re-check per sync.
- Ruling: C1 — inside seedOne's transaction, exclude the account's staged mercuryApi rows dated ≤ E and mark their mercury_transactions skipped (audited) — direct and keeps E unchanged — cost if wrong: a row dated ≤ E that the statement did not include is dropped (bank mismatch would show it).
- Ruling: R-T4b accepted — step 2 runs a one-time full statement-history load per Mercury account (current ledger), with an audit marker, and storedThrough is keyed by current ledger (#23) — the load control is gone — cost if wrong: one long first sync per account.
- Ruling: I4 — make the paused item honest ("See why" + what will settle it, or Don't sync); no owner-set sign in this wave — an owner-set sign weakens Wave 0's sign-trust gate and needs its own design — cost if wrong: goal 8's one-question choice is deferred to backlog; owner of a truly ambiguous card can only wait or Don't sync.
- Ruling: R-T9+R-T10 superseded — exclude invoice-fit deposits from Check and approve (#37); carry invoiceId/invoiceNumber on invoice-match groups, label "Matched to invoice {n}" with a link to the invoice, hide Change only there; transfer matches keep Change (M2).
- Ruling: I3 — mercuryChangedAfterPost links to the Cleanup task with its existing Apply action; locked entries link to the correction flow — cost if wrong: one extra click vs inline apply.
- Ruling: fix wave also takes M3 (mark missing accounts closed), M4 (header count for file-only), M7 (auto-match method), M8 (constrain restore method); LEAVE M1 (documented lag), M5 (file-only marking → backlog), M6 (plan said server routes stay; backlog).
- Ruling: N1 (reversed unreviewed entry still counted by countUnreviewed but hidden from Home, so the month can't lock while Home says all caught up; verified at changes.ts:80, checklist.ts:88, rows.ts:107) — parked: no second fix wave; surface to the owner at finish with the fix (apply NOT_CORRECTED_SQL in countUnreviewed or mark the original reviewed in reverse(), plus a needsYou lock test) as a pre-merge option — cost if wrong: after a Mercury reversal of an unreviewed row, the owner can't lock that month and Home doesn't say why.
- Ruling: N2 (Mercury refuses an account's first sign check → it stays paused with no evidence and no Needs-you item; `unanswered` unread) — backlog — cost if wrong: that account silently never syncs until Mercury answers.
- Ruling: N3 / fix concern 4 (history load isolates only 404; a 400 fails step 2 for all accounts) — backlog — cost if wrong: no statements load anywhere until Mercury answers; the sync itself still succeeds.
- Ruling: N4 (any account Mercury doesn't list as active is shown closed with "Archive it") — backlog — cost if wrong: a frozen card shows a false "closed" item until a later refresh.
- Ruling: N5 ("Post a correction" vs "Post correcting entry") and N6 (no focus move on the Home→Cleanup link) — backlog (Wave 2 copy/a11y pass) — cost if wrong: two names for one action; keyboard users land without focus.
- Ruling: fix concerns M7 (one-match index still names only `user`; enforced by in-transaction check) and M8 (unknown method restored as null on undo) — backlog — cost if wrong: a concurrent double-apply would rely on the in-txn check alone; an odd imported method reads "imported" after undo.
- Ruling: N7 — offer as a pre-merge fix with N1 (both small); otherwise backlog — cost if wrong: Home's title is cut off and the header overlaps on narrow windows.
- Ruling: copy run did not exercise a real sync (scheduler off; no consent to call Mercury) — sync paths are covered by tests with the fake Mercury world — cost if wrong: first real Wave-1 sync (with one-time full statement-history load) is first seen on the owner's machine.
- Ruling: N1 fixed in countUnreviewed (exclude corrections and corrected originals, same fragments as Home) rather than reverse() — one definition for Home, close, dashboard and year end, and it covers already-reversed originals with no data migration — cost if wrong: a reversed original never counts as to-review even if the owner wanted to review it.

## Appendix: deferred minors from the task reviews

- Task 1: minor (deferred): restore has no staleness check — stacked Undo can revert a later pick (Task 10 UI should offer Undo only for the latest pick).
- Task 1: minor (deferred): restore body entryId silently overridden by URL param (entries.ts:154).
- Task 1: minor (deferred): restore test doesn't assert amounts/memos/tags.
- Task 1: minor (deferred): edit.ts:482-493 dense audit ternaries.
- Task 2: minor (deferred): main.ts:54 listCompanies outside try/catch — a failure there aborts start-up.
- Task 2: minor (deferred): approve and marker are two transactions (tiny re-run window).
- Task 2: minor (deferred): one inArray for all picks — bind-param limit at huge backlogs.
- Task 2: minor (deferred): closed-period test lacks a positive assertion for later-dated picks.
- Task 3: minor (deferred): auto writes pass no `reason`, so audit rows don't record method source.
- Task 3: minor (deferred): no test that method 'ai' rows are untouched.
- Task 3: minor (deferred): bankCents ?? 0n silent fallback.
- Task 3: minor (deferred): empty-description rows all share key " (out)"/" (in)".
- Task 3: minor (deferred): history query scans all reviewed entries per sync.
- Task 3: minor (deferred): unused _today/_opts params (plan-mandated).
- Task 3: minor (deferred): re-check before write doesn't re-check for a new invoice-match proposal gained during the AI call.
- Task 3: minor (deferred): the original entry a reversal points at can still be categorized.
- Task 3: minor (deferred): countStillWaiting unbounded in(...) list (bind-param limit).
- Task 3: minor (deferred): history may pick a reviewed correction/reversal entry as "latest".
- Task 4: minor (deferred): flipped depository accounts eligible for seeding (seed from expectedCents would fix).
- Task 4: minor (deferred): window rule could match a manual/export opening on a statement end.
- Task 4: minor (deferred): missing booksStartDate falls back to today silently in loadNewStatements.
- Task 4: minor (deferred): seeding eligibility check not atomic with the write (owner UI race).
- Task 4: minor (deferred): remapped accounts keep old ledger on stored statements until full history load.
- Task 4: minor (deferred): seed mark still applies after owner removes a non-zero opening.
- Task 4: minor (deferred): audit_log used as logic state for seed marks — any future audit pruning would drop them.
- Task 4: minor (deferred): locked-period seed skip retried every sync, not surfaced.
- Task 5: minor (deferred): owner review can land between appMayRebook check and match (small window).
- Task 5: minor (deferred): every EntryValidationError swallowed in auto-match with no trace.
- Task 5: minor (deferred): clearing a typed balance counts as an owner unmark (conservative, undocumented).
- Task 6: minor (deferred): G11 test asserts only tail of statements requests; step-2 window no longer asserted.
- Task 6: minor (deferred): categorizeDiagnostic stored in run counts but not exposed in UI types / MercurySyncStatus.
- Task 7: minor (deferred): no comment on why retireKinds opens a nested transaction (savepoint).
- Task 7: minor (deferred): retired-kind resolution not covered by the asOf lifecycle test.
- Task 8: minor (deferred): missing tests — matchPayment kind, needsCategory skipping proposed deposits, stale periods + dedupe, "Mercury: {account}" batch name, cpaReady disappearance, corrections exclusion.
- Task 8: minor (deferred): syncedAt null without a saved token (deviation from brief's unconditional rule; defensible).
- Task 8: minor (deferred): task re-detection only happens when lockItems calls closeChecklist; comment overstates it.
- Task 8: minor (deferred): GET /needs-you writes via closeChecklist's detection; refetched after every write — watch contention with a running sync.
- Task 8: minor (deferred): stale period with no statement renders bank = books; consider omitting.
- Task 8: minor (deferred): empty-company guard means a quiet business with no entries since close never gets readyToLock.
- Task 8: minor (deferred): needs-you does one checklist read per ended month for never-closed companies (~24 for 2 years).
- Task 9: minor (deferred): Approve all {unlocked} vs heading {total} mismatch (deliberate? record).
- Task 9: minor (deferred): split bank-total formula repeated 3x; LINK_BUTTON duplicates FixLink class.
- Task 9: minor (deferred): group totals use bare formatCents vs dollars() elsewhere.
- Task 9: minor (deferred): AccountsScreen ?add=loan / ?edit= linger in URL after close.
- Task 9: minor (deferred): toFix entry-panel links still shown in locked months (Task 8 item lacks priorPeriod).
- Task 9: minor (deferred): Lock toast says "Books closed through" vs button "Lock {Month}".
- Task 9: minor (deferred): caughtUpText uses new Date() despite today prop.
- Task 9: minor (deferred): ToFix link names collide if two tasks share a title; ?ledger= picks first account if two share a ledger.
- Task 10: minor (deferred): ledger refused by assertRuleCategory with box ticked fails the whole pick; empty-payee skip says plain "Saved." — say "No rule could be made for {label}".
- Task 10: minor (deferred): Undo rolls back entirely if its rule was deleted meanwhile (NOT_FOUND) — skip the delete when gone.
- Task 10: minor (deferred): Undo overwrites changes made within the toast window (known, like Task 1 restore).
- Task 10: minor (deferred): "Always do this" checkbox comes after the auto-opened picker in DOM order; Enter saves without a rule.
- Task 10: minor (deferred): focus jumps to heading after every write, even if owner moved on; prefer next group.
- Task 10: minor (deferred): redetect failure after commit looks like a failed pick (no Undo).
- Task 10: minor (deferred): Saved/Undo toast waits on every invalidated refetch (pre-existing).
- Task 10: minor (deferred): in/out same-payee accessible-name collisions — add direction to names.
- Task 10: minor (deferred): messageOf duplicated 3x; partial grid Save offers no Undo for saved rows; missing tests (assertRuleCategory rollback, undo after unmount).
- Task 10: minor (deferred): only the older rule catching row 0 is outranked; rows of a group caught by different older rules keep them.
- Task 11: minor (deferred): "Don't sync never looked at" test doesn't exercise proposeMapping's filter (no account unmapped in scene).
- Task 11: minor (deferred): unmapped/paused accounts refetch + write propose/detect audit every run (audit growth).
- Task 11: minor (deferred): header press during an unseen scheduled run shows "Could not sync: SYNC_RUNNING" — treat as already syncing.
- Task 11: minor (deferred): no header test for mirror/demo; AutoCategorizeSwitch aria-disabled untested.
- Task 11: minor (deferred): workflows test 4 opens/cancels Close only to run detectors (brittle).
- Task 11: minor (deferred): two mercury-scheduler test names still say "Sync now" (not owner copy).
- Task 12: minor (deferred): Undo pressed after visiting Rules inside 10s toast — low flake risk.
- Task 12: minor (deferred): syncFromHeader can pass vacuously (real wait is the Home assertion); test 1 "Open cleanup tasks 0" check now weak; stale app.ts comment.
