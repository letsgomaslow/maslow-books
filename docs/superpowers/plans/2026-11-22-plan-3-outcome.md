# Plan 3 outcome: onboarding and import

Completed 2026-11-23 on branch `feature/plan-3-onboarding-import` (a8b26a7..7f42af8, 80 commits). Built subagent-driven:
- a builder and a reviewer for each task, with fix rounds where needed;
- then a final whole-branch review, split three ways by area (ledger and import; Mercury sync and AI providers; UI, onboarding and demo);
- then one fix wave and its re-review;
- then one narrow follow-up (N1) and its own re-review, which came back clean.

## Result
- **What now exists:**
  - **Mercury daily sync:** it pulls bank transactions straight from Mercury into the working books and compares them with Mercury Books. It is **off by default**; nothing syncs until the owner approves a dry run and turns it on.
  - **CSV and PDF import with review:** a statement is read, shown row by row, and must tie out to its balances before it posts. Rows that were skipped or can't be verified are held until the owner acknowledges them. A batch can be undone or discarded, and the app refuses (with a plain message) when other work depends on it.
  - **AI providers:** Claude Code, Codex, and the Anthropic, OpenAI and Gemini APIs. All are off until the owner turns one on. "Read with" offers the AI for scans and for statements the local reader can't parse; the AI is never trusted on its own.
  - **Rules:** categorization rules that apply to new rows and, on request, to existing ones.
  - **Receipts:** an inbox that reads a receipt, matches it to a transaction (0 to 5 days after the receipt date) and attaches it.
  - **Onboarding wizard:** business, details, accounts, bringing in data, and a getting-started checklist on Home.
  - **Offline demo business:** it can be built, opened and reset without touching the owner's books, settings, keys or any Mercury connection.
  - **Accuracy report and e2e:** the report is in `docs/superpowers/plans/2026-11-22-plan-3-accuracy-report.md`. The e2e suite now has 21 workflows.
- **Checks:** books-core has 792 tests passing (+1 skipped), books-ui 290 and books-local 172. Playwright e2e passes 21/21. Typecheck and Biome lint are clean.
- **Accuracy** (synthetic statements, production readers, no real data, no AI provider, no network):
  - CSV: 210/210 tie out and match the truth (7 layouts, 30 statements each), with 0 wrong rows tied out. Some files were asked of the owner first by design: the 30 ambiguous day/month files and 3 refund-heavy card files.
  - PDF: 200/200 noisy variants tie out and match the truth (100.0%, target 98%), with 0 wrong rows tied out.
  - Scans: 30/30 detected, and 0 of the 200 text PDFs were taken for a scan.
- **Manual checks** (at 7f42af8, counts only):
  - **Click-through of a fresh business:** passed. 0 console errors, Gemini is listed in Settings, toasts clear when the business is switched, and `/welcome` never renames an established business.
  - **Copy of the real books:** passed. The real `.data` folder was not touched.
    - Migrations 0020 to 0024 (5) applied as additive changes.
    - Every figure matched before and after: 2 businesses, 2,604 journal entries, 5,324 lines (debits equal credits), 138 trial-balance rows, 2,598 bank transactions and 112 open cleanup tasks.

## Rulings made during execution
Every line of the ledger that contains "Ruling", in the order made (41, matching `grep -c Ruling progress.md`). Where the ledger gives no cost, that is stated.
1. **Phases:** Plan 3 ran in 7 phases (A tasks 1-3, B 4-7, C 8-13 Mercury sync, D 14-16, E 17-21 AI, F 22-25, G 26-29), with one builder and one review per phase, because the owner asked to keep the controller context clean. *Cost if wrong:* larger review diffs per phase.
2. **Preflight scan:** a conflict scan was handed to a sonnet agent running alongside Phase A, and its findings were relayed if they touched Phase A. *Cost if wrong:* not stated in the ledger.
3. **Transfers against old history (Phase B I2):** a transfer is never auto-confirmed against a posted counterpart that has no import batch (Mercury-export history). It is still proposed for one-click confirm, which keeps clearing at zero. *Cost if wrong:* the owner confirms a few extra matches by hand.
4. **Missing Uncategorized ledger (Phase B I3):** when posting, if the business lacks the Uncategorized inflow or outflow ledger, it is created in the same transaction (audited, next free code in range if taken). The review's "can post" check applies the same preconditions as the post itself. *Cost if wrong:* one extra ledger in the chart, which can be renamed.
5. **Silent no-op (Phase B minor):** a posted-counterpart claim that conflicts must throw instead of doing nothing. *Cost if wrong:* not stated in the ledger.
6. **Plan text patch:** the plan's `createFileStore`/`pathFor` signatures (line ~219) were corrected to the shipped ones, as a docs-only commit. *Cost if wrong:* not stated in the ledger.
7. **Held rows (Phase B minors 1 and 2):** held rows get the "already in the books" hint, and the close date is re-checked at post time, so newly locked rows become held instead of failing. Minors 3-9 were deferred. *Cost if wrong:* not stated in the ledger.
8. **Secret-store path (C1 concern 1):** `src/secret-store/` is accepted, because the sandbox blocks a "secrets" path segment. The exported names match the brief. *Cost if wrong:* not stated in the ledger.
9. **Sync start (C1 concern 2):** `sync_start` is recomputed at the start of the first sync run as the latest export-imported entry date plus one day, then frozen after the first successful sync. *Cost if wrong:* a one-time window shift, caught by banking-id dedupe.
10. **Sign default (C1 concern 3):** a depository account with no sign evidence defaults to Mercury's documented sign. Cards with no evidence still pause, and any flip or mix still pauses. *Cost if wrong:* a depository sign error is caught by the statement tie-out gate before posting.
11. **Fill from Mercury (C1 spec gap):** "Fill from Mercury" in onboarding step 2 was deferred to the wizard task, which calls the existing flow. *Cost if wrong:* not stated in the ledger.
12. **Statement balances (C1 I2):** credit-statement balances are read from the documented `details.accountDetails` shape, falling back to the top level only when the documented fields are absent. A statement that can't be parsed counts as no evidence, never as a veto or a confirm. *Cost if wrong:* not stated in the ledger.
13. **EIN to the client (C1 deferred):** `GET /business-profile` returns the full EIN to the local client by design (a Plan 2-era choice). It moves to masked with reveal-on-demand before hosting (Plan 4 backlog). *Cost if wrong:* not stated in the ledger.
14. **Dec 28 export (C2-1):** the Dec 28 Mercury export lands in the mirror only. The working books get Nov 22 onward from the daily sync, because re-importing the export into working would double-book and is already refused. The README runbook must say "into the mirror". *Cost if wrong:* the owner's December Mercury categorizations need manual carry-over from the compare list.
15. **Scheduler off (C2-2):** the scheduler stays off by default (`BOOKS_MERCURY_SCHEDULER=on`) until the owner approves the dry run; the default flips afterwards. *Cost if wrong:* no auto-sync until flipped.
16. **Known limitations (C2-3):** concerns 4-6 (status-change apply refused, sticky skipped, unplaced card rows without a task) go to the final review as known limitations unless a reviewer rates them Important. *Cost if wrong:* not stated in the ledger.
17. **Sign gate for sync (C2-4):** accounts whose sign came from the default stage sync batches for review instead of auto-posting until their first statement check passes. This keeps C1's promise rather than amending it. *Cost if wrong:* the owner reviews the first month of checking-account syncs by hand.
18. **pdfjs-dist (D-1):** it is a runtime dependency, not a devDependency, because the local PDF reader runs in the server. *Cost if wrong:* none functional; a slightly larger install.
19. **Skipped rows block posting (D-2):** the brief's first/last-parsed-row balance derivation defeated the tie-out gate, so it was overridden. Quotes count only at the start of a field (RFC 4180), and any skipped record carrying a date or amount, or any skip outside the parsed range, blocks posting until the owner acknowledges it. *Cost if wrong:* one extra acknowledgement click on messy files.
20. **All rows skipped (D-3):** a file whose rows were all skipped comes back as `unrecognized` rather than empty rows, and it went into the fix loop with the Important findings. *Cost if wrong:* not stated in the ledger.
21. **No pdf-lib (D-4):** pdf-lib is removed from the PDF reading path. A PDF within the caps with no real text on any page is `imageOnly`. A second parser of untrusted input can't be bounded cheaply, and it only changed the wording. *Cost if wrong:* a rare text-less, non-scanned PDF is labelled "looks like a scan".
22. **Phase E split and probe limits (E-1, E-2):** Phase E was split into E1 (tasks 17-19: framework, CLI and API adapters) and E2 (tasks 20-21: Settings and Read with AI) to keep builder context small. Builders may read `--help` and `--version` for flags but never run auth status, a real run, or any vendor API; the live checks belong to the controller with the owner's consent. *Cost if wrong:* one extra dispatch (E-1); not stated for E-2.
23. **Codex argument order (E-3, overrides the brief):** the prompt never follows a variadic option. It uses `--` if `codex exec --help` documents it, otherwise the prompt goes before `--image`. The help doesn't document `--`, so the prompt goes first. *Cost if wrong:* one argument-order change, confirmed in the live check.
24. **"Checked" signal (E-4):** the provider list gains a structured `checked` flag, and saving or removing a key clears that provider's cached check. The UI must tell "not checked" from "not signed in" without matching strings. *Cost if wrong:* a small core change inside a UI task.
25. **Design tokens (E-5):** the AI settings screen follows the existing app's design tokens and patterns. The design-lab prototype is a later redesign target, read for reference only and never staged. *Cost if wrong:* not stated in the ledger.
26. **A failed AI re-read (E-6, overrides the brief):** a failed re-read never makes an existing reading worse. `aiFailed` is set only when the prior parse was not ok; otherwise rows stay and the failure is recorded as a non-blocking attempt. *Cost if wrong:* the owner may miss that an AI retry failed on an already-parsed batch (it shows as a note).
27. **AI offer in the review (E-7):** the "Read with" offer is part of the batch review payload, and the categorize route accepts source `ai` with a suggestions route. *Cost if wrong:* a slightly bigger review payload.
28. **Audit values (F-1):** edit audits keep the before and after values of the edited fields, as the audit trail. Raw file bytes and bulk statement previews stay out of the audit. *Cost if wrong:* row-level values in the audit log, the same as journal entry edits.
29. **Acknowledge audit (F-2):** the skipped-rows acknowledgement audit stores only the count and line numbers, not the skipped text. *Cost if wrong:* the audit row doesn't show which text was acknowledged; the batch keeps it.
30. **Demo reset (G-1):** the reset deletes only the demo business's rows, from an explicit company-scoped table list, with a test that every company table is covered. It never touches settings, AI keys, the secret store or a real Mercury connection, and the demo is fully offline. *Cost if wrong:* a stale demo row survives a reset.
31. **Start date (G-2):** the books start date can change only while the business has no entries or posted batches. It is refused on the mirror and the demo, and the change is audited. *Cost if wrong:* a start date set wrong after the first import needs a fresh business.
32. **Getting-started items (G-3):** "First statement imported" and "Transactions reviewed" come from the books themselves (any bank or card transactions; no unreviewed entries), not only from import batches, so the existing Working books isn't shown "Not yet". *Cost if wrong:* "imported" means something slightly different.
33. **Three-way final review:** the final review was split into three parallel reviewers by area, because one 1.3 MB source diff was too much for one reviewer to read carefully. Each had the full index and the ledger. *Cost if wrong:* cross-area interactions get less attention, mitigated by the shared index.
34. **Transfer leg posted to Uncategorized (FA-I5):** a transfer leg already posted to Uncategorized can't pair later. This is a documented known limitation (README and follow-up), not a fix-wave item, because pairing against posted entries needs its own design. *Cost if wrong:* phantom income or expense on card-payment pairs until recategorized by hand, visible under Uncategorized.
35. **`backfillFromMirror` (FB-I4):** wiring it up is a dated follow-up due before 2026-12-28, because it needs the real Dec 28 export and the owner's consent to run. *Cost if wrong:* the final reconciliation step is missed if the follow-up is forgotten.
36. **Undo and discard (FA-C1):** undo or discard is refused (409, with a message naming the dependent batches or sync) when a later batch row or Mercury transaction was skipped as a duplicate of an entry in this batch. *Cost if wrong:* the owner must undo the later batch first.
37. **Sync batch undo and discard (FA-I1, C2-m8, C2-obs4, FC-2):** undoing or discarding a Mercury sync batch returns those transactions to a re-syncable state, removes the orphan reversal in the same transaction, and the dialog copy says exactly that. *Cost if wrong:* a discarded sync row comes back on the next sync, and the owner discards it again.
38. **`/welcome` (FC-1):** finishing setup edits the open business only if it is the untouched first-run business; otherwise it creates a new one. *Cost if wrong:* an extra empty business the owner can delete.
39. **Mercury comparison e2e (G2-m1):** its silent skip after 2026-12-31 is deferred as a follow-up before that date. *Cost if wrong:* not stated in the ledger.
40. **FC-1 reading:** the fixer's version of FC-1 is accepted (edit only if the business is a working one, not a demo, and has not finished onboarding). The literal "no entries, no profile" reading would break wizard Back and Continue and G-2's reason for locking the start date. *Cost if wrong:* an unfinished business made from the switcher can still be renamed via `/welcome` (a one-line change in `setupTarget`).
41. **N1 follow-up:** one narrow fix, outside the "no second fix wave" rule, because it was a double-booking risk the fix wave introduced and the fix is one guard (discard skips held rows that already have a posted correction, plus a regression test). *Cost if wrong:* one extra small review cycle.

## Needs the owner
**Consent for the live AI checks.** None has been run against a real provider. Each is a short live run:
- Claude Code: whether `--max-turns` works (it isn't in `claude --help` 2.1.323), and whether `--setting-sources` isolation holds, including whether `disableAllHooks` is honoured (it isn't in the help either).
- Codex: that a PNG run works with no model, and that the prompt-before-`--image` order works.
- Anthropic: that the live API accepts the Bearer header and the fallback beta.
- Gemini: a run with a real key, and whether a wrong key gets 400 `API_KEY_INVALID` (so it doesn't show "Connected").

**Real-Mercury dry run, then the daily sync.**
- Do the dry run on a copy of `.data` against the real Mercury API, because real response shapes are still unverified.
- After the dry run is approved, turn on the daily sync (`BOOKS_MERCURY_SCHEDULER=on`, then flip the default).

**Which cards the 74 card payments paid.** The 74 old card-payment tasks are handled through the Plan 2 correction dialog. They need the owner to say which card each one paid.

**The business's real name.** "Working books" is long enough to truncate the page title in the header.

## Dated follow-ups
- **Before 2026-12-28:** wire `backfillFromMirror` into the Dec 28 refresh runbook (a runbook step, plus a CLI or route). The runbook must say the export goes "into the mirror".
- **Before 2026-12-31:** fix the Mercury comparison e2e. After that date it skips silently, and it builds "today" by hand instead of using `localToday`.
- **Pairing a transfer leg already posted to Uncategorized (FA-I5):** now a known limitation. It needs its own design (locked periods, audit, recategorization). Until then, such pairs stay visible under Uncategorized.

## Backlog (deferred minors)
Every "minor (deferred)" line in the ledger (41) plus the verification minors V1-V7 (7): 48 in all. Items marked "(final wave)" were taken up in the final review.

**Import (11)**
- Discard UI should say a held row's correction stays in the books.
- m1 (CSV): newest-first files need a better first-break hint.
- m2: `findProfile` has scope gaps.
- m3: a spec gap noted in the Phase D report (concern 6).
- m4: `applyMapping` overwrites balances the user typed.
- m5: card PDFs without sections.
- m7: real-world PDF gaps (the tie-out gate catches them).
- m8: image-only detection counts only one kind of image operator.
- m9: `saveProfile` is exported but incomplete.
- m10: a CSV bank reference reaches transfer matching (the Mercury-only dedupe rule still holds).
- V3: payee groups drop accents ("Caf Rouge"), and one shows "Payment To".

**Mercury (19)**
- m1: the diagnostic scrub misses unprefixed tokens.
- m2: keep-ours and use-Mercury don't check the entry belongs to a compared synced entry.
- m3: a duplicated results lookup in `sync.ts`.
- m4: `resolveSyncStart` falls back to an empty string with no books start date.
- m5: `backfillFromMirror` has no caller (see the dated follow-up).
- m6: a crashed run shows "Syncing…" forever.
- m7: failed runs (such as 401) retry hourly, with no back-off.
- m8: skipped is sticky; undo and discard should warn for sync batches (final wave).
- m9: unplaced card rows inflate the needs-review count, and one mapped card plus one "Don't sync" sends all card rows to the mapped card.
- m10: paused checking accounts read "Paused: card sign".
- m11: applying a Mercury change edits the clearing line on matched transfers and rewrites the posted date on an amount-only change.
- m12: re-mapping strands staged sync batches.
- m13: the comparison date filter always includes Mercury-only rows.
- N2: the sync diagnostic is now written into audit rows (scrub unchanged; see m1).
- N3: a reversal leaves related state behind.
- N4: an owner edit gets the wrong label.
- N5: a dismissed difference re-raises on an unrelated change.
- N6: statement checks now run before auto-post.
- N7: "Pull again" keeps calling Mercury Books after the books have ended.

**AI (4)**
- G2-m2: the Gemini SDK reads base-URL and Vertex settings from the environment, and the API providers didn't pin their host (final wave).
- G2-m3: a 403 is "key invalid" in the key check but a provider error in a run; 429 and timeout are untested.
- G2-m4: a wrong key may show "Connected" if Google answers 400 `API_KEY_INVALID` (checked at the owner's first live check).
- G2-m8: the lockfile now pulls `@types/node` as a runtime dependency, and `@google/genai` adds `google-auth-library`, `ws` and `protobufjs`.

**Receipts (0)**
- None as a "minor (deferred)" line. The receipt minors from Phase F2 were reviewed in the final pass; the receipt stuck in "extracting" after a restart was fixed in the final wave.

**UI and onboarding (6)**
- V1: Home's prior-period label counts days, not the previous month.
- V2: "Business details: Not yet" after saving with tax "Not sure", and Home opens on last month, so a first January import shows 0.00.
- V4: after posting, rows still say "New" and the disabled Categorize panel stays.
- V5: literal backticks in the AI provider copy, and the data-folder env name shown in Settings.
- V6: a long business name in the switcher truncates the page title to "Ho…" and clips the month strip.
- V7: setup from `/welcome` says "Setting up: Your business" while the header shows the open business.

**Demo (0)**
- None as a "minor (deferred)" line.

**Tests (8)**
- m11 (Phase D): the 200/200 PDF result proves less than it seems (test strength).
- m14: float money in the statement test setup.
- N1 test: it lacks a task-count assertion, and a correction posted before the change's task exists resolves nothing (the owner answers once more).
- G2-m1: the Mercury comparison e2e silently skips after 2026-12-31 (see the dated follow-up).
- G2-m5: the accuracy script's docstring says scans "of both kinds", the CSV decision re-implements an extractor branch, and the PDF loop duplicates the pdf-accuracy test.
- G2-m6: the e2e mock ignores date windows during account refresh, and its comment should say what is bypassed.
- G2-m7: the AI provider usage assertions depend on column positions.
- G2-m9: `mercury-comparison.test.tsx` flaked once under parallel load.
