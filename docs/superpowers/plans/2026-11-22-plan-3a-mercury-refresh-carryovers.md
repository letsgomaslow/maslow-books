# Plan 3a: Mercury refresh carry-overs (before Dec 28)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the final Mercury Books refresh on **Dec 28, 2026** safe: a mirror refresh mirrors every field Mercury nulls, and a working re-run reports what Mercury recategorized in 2026 instead of only refusing.

**Architecture:** Two changes inside the existing importer (`packages/books-core/src/import/mercury-export/`) and the ledger upsert, a read-only change report, and a rehearsal test plus runbook. No new tables, screens or routes.

**Tech Stack:** Node ≥ 24.2, TypeScript strict, Drizzle over PGlite, Vitest, Biome (unchanged from Plans 1–2).

**Spec:** `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md` (§9.1, §14: later exports load only into the mirror) and `docs/superpowers/specs/2026-11-22-onboarding-import-and-tax-ready-design.md` (§6 decision 8). Carry-overs come from `docs/superpowers/plans/2026-11-21-plan-1-outcome.md` ("Plan 3, before the Dec 28 mirror refresh"). Plan 2's outcome lists none marked "before Dec 28".

**Out of scope:** everything in Plans 3 and 4. The export script (`scripts/mercury-books-export/`) and its `.env.local` token are unchanged; the Dec 28 run uses them as on Nov 21, and the owner deletes the token afterwards (`docs/mercury-books/06-export-plan.md` §5).

## Global Constraints

- **Runtime and types:** Node ≥ 24.2. Strict TypeScript, no `any`. Functions of about 50 lines or fewer. Biome lint and format pass.
- **Money:** bigint cents in TypeScript. JSON cents are integer strings in fields ending `Cents`.
- **Dates:** ISO date strings, handled with string date math. Never `new Date("YYYY-MM-DD")`. Use the one local-calendar "today" helper (`localToday` in `src/dates.ts`).
- **Locking:** the mirror stays read-only (`READ_ONLY_COMPANY`). Locked periods (`CLOSED_PERIOD`) and the `TAXES_FILED` floor are never bypassed by import. (The importer's own `books.bypass_lock` stays limited to the importer's transaction, as today.)
- **Writes:** every write is atomic and audited.
- **Module boundaries:** books-ui never imports books-core at runtime. The type-only contract test in `apps/books-local` must be extended for new JSON shapes (none expected in this plan).
- **Server:** loopback-only, with the existing Host/Origin guard.
- **UI:** Maslow design tokens and the app density layer (Plan 2 Global Constraints). Status is always shown as text. Every control is keyboard-operable and labelled. Dialogs and panels trap focus, close on Esc, and return focus. One `h1` per screen. (No UI in this plan.)
- **Data safety:** tests never touch `.data/`, and no real financial data is ever committed. Export variants are made from the synthetic mini fixture in a temp dir.
- **Commits:** Conventional Commits, each ending with `Authored-By: Rakesh David <rakesh@maslow.ai>`. Stage only `maslow-books/` paths, by explicit path.
- **Shared tree:** `packages/books-core/src/cli.ts` has an uncommitted mode change (100644 → 100755) from someone else. Keep it; don't revert or stage it unless the task edits that file, and then say so in the commit body.

## Review Focus

1. **Clearing a parent on a ledger with closed-period lines.** The mirror is closed through the export end, so nearly every ledger is structure-locked. A refresh that nulls a parent must succeed (the import runs with `books.bypass_lock`), not fail on Dec 28.
   *Pinned in:* Task 1 `mirror refresh clears a structure-locked ledger's parent`.
2. **A working re-run after the mirror refresh.** Working mode must not start sending nulls, or the next working re-run throws `WORKING_REIMPORT_WOULD_CHANGE` for chart changes the owner never asked to follow.
   *Pinned in:* Task 1 `working re-run ignores fields Mercury nulled`.
3. **The owner's own edits read as "Mercury changed it".** A 2026 entry the owner recategorized in the app differs from the new export too. The report must list it as edited in the app, not as a Mercury change to apply.
   *Pinned in:* Task 2 `entries edited in the app are reported separately`.
4. **A recategorization that only moves money between two ledgers with the same total.** Comparing totals per entry would miss it; the report compares line sets.
   *Pinned in:* Task 2 `a swap between two expense ledgers is reported`.
5. **Running the refresh in the wrong order.** If the mirror is refreshed before the report, nothing is lost: the report's baseline is the working books, not the mirror.
   *Pinned in:* Task 3 `report is the same before and after the mirror refresh`.

---

## File Structure

```
packages/books-core/
├─ src/ledger/chart.ts                    (modify) LedgerInput: null clears parentKey/requiredPurpose/financialAccountType
├─ src/ledger/upsert.ts                   (modify) apply null clears; read-only mirror guard in the public upsert
├─ src/import/mercury-export/load.ts      (modify) mirror mode passes Mercury's nulls; working re-run error carries the report
├─ src/import/mercury-export/changes.ts   (create) reportMercuryChanges (read-only)
├─ src/cli.ts                             (modify) `books changes --export <dir>`; working import prints the report on refusal
├─ test/helpers.ts                        (modify) withFixtureCopy + export editors, moved from import.test.ts
├─ test/refresh.test.ts                   (create) Tasks 1 and 3
├─ test/changes.test.ts                   (create) Task 2
└─ README.md                              (modify) "Dec 28 refresh" runbook
```

---

### Task 1: A mirror refresh clears the ledger fields Mercury nulls

**Files:** Modify `packages/books-core/src/ledger/chart.ts`, `src/ledger/upsert.ts`, `src/import/mercury-export/load.ts`, `test/helpers.ts`, `test/import.test.ts` (move `withFixtureCopy` and `addLocked2025Entry` into `test/helpers.ts`). Create `test/refresh.test.ts`.

**Interfaces:**
- Produces:
  - `LedgerInput` widening, in `chart.ts`:
    - `parentKey?: string | null`: `null` clears the parent; `undefined` leaves it.
    - `requiredPurpose?: string | null`, `financialAccountType?: string | null`: `null` stores SQL null.
    - `isRequired?: boolean`: unchanged type. Mercury's null maps to `false` (the column is `NOT NULL`).
  - `suppliedFields` keeps `null` values (it already drops only `undefined`); `wantedParents` treats `parentKey === null` as "parent = null" and audits it like any parent change.
  - Importer mapping in `importLedgers(ctx)`:
    - `ctx.mode === 'mirror'`: `parentKey: l.parentId ?? null`, `requiredPurpose: l.requiredLedgerPurpose ?? null`, `financialAccountType: l.financialAccountType ?? null`, `isRequired: l.isRequired ?? false`.
    - `ctx.mode === 'working'`: unchanged (`?? undefined`). **Decision:** the working books stop following Mercury's chart after the first import; only the mirror mirrors.
  - Seed adoption (`adoptableSeed`) still keys on a non-null purpose; a seeded ledger whose Mercury twin now has no purpose is not adopted (it stays the seed).
  - Test helpers in `test/helpers.ts`:
    - `withFixtureCopy(edit: (dir: string) => Promise<void>, run: (dir: string) => Promise<void>): Promise<void>` (moved, unchanged).
    - `editLedger(dir: string, sortCode: string, patch: Partial<Record<'parentId'|'requiredLedgerPurpose'|'financialAccountType'|'isRequired', null>>): Promise<void>`: rewrites `ledgers.json`.

- [ ] **Step 1: Write the failing tests** in `test/refresh.test.ts` (mirror and working imports of the mini fixture, then a second run on an edited copy):
  - `mirror refresh clears nulled fields`: edit 54020 `parentId: null`, 19000 `requiredLedgerPurpose: null, isRequired: null`, 1101 `financialAccountType: null`; refresh the mirror → 54020 `parent_id` is null; 19000 `required_purpose` is null and `is_required` is false; 1101 `financial_account_type` is null. One `ledger.update` audit row exists per changed ledger, with the before values.
  - `mirror refresh clears a structure-locked ledger's parent`: the mirror is closed through 2026-03-31 and 54020 has lines on or before it; the refresh above does not throw.
  - `working re-run ignores fields Mercury nulled`: the working import, then a working run on the same edited copy → `importMercuryExport` resolves (no `WORKING_REIMPORT_WOULD_CHANGE`), and 54020 keeps its parent.
  - `upsertLedgers with parentKey null clears the parent` (direct call on a working company, open period).
  - Unchanged: every existing `import.test.ts` test still passes after the helper move.
- [ ] **Step 2:** `npm test -w packages/books-core -- refresh` → the new tests FAIL.
- [ ] **Step 3:** Implement as above.
- [ ] **Step 4:** `npm test -w packages/books-core`, `npm run typecheck`, `npm run lint` pass.
- [ ] **Step 5:** Commit `fix(core): mirror refresh clears ledger fields Mercury nulls`.

### Task 2: Report Mercury's recategorizations of existing 2026 entries

**Files:** Create `packages/books-core/src/import/mercury-export/changes.ts`, `test/changes.test.ts`. Modify `src/import/mercury-export/load.ts` (error details), `src/index.ts` (export), `src/cli.ts`, `test/cli.test.ts`, `test/helpers.ts` (two more editors).

**Interfaces:**
- Consumes: `readMercuryExport`, `ImportError`.
- Produces:
  - ```ts
    type LineKey = { ledgerExtId: string | null; ledgerCode: string; ledgerName: string; amountCents: Cents };
    interface MercuryChange {
      extBooksId: string; entryId: string; date: string; description: string | null;
      kind: "recategorized" | "editedInApp" | "missingFromExport";
      ours: LineKey[];      // the working entry's non-bank lines now
      theirs: LineKey[];    // the export's non-bank lines (empty for missingFromExport)
      locked: boolean;      // dated on or before the working close date
    }
    interface MercuryChangeReport {
      exportDir: string; exportEnd: string; workingCompanyId: string; since: string; // since = day after WORKING_CLOSE_DATE
      changes: MercuryChange[];
      newInExport: { count: number; firstDate: string | null; lastDate: string | null };
      unchanged: number;
    }
    reportMercuryChanges(db: DbOrTx, workingCompanyId: string, exportDir: string): Promise<MercuryChangeReport>
    ```
  - **Baseline is the working books, never the mirror.** For each working entry with an `ext_books_id` dated after 2025-12-31:
    - compare the multiset of its non-bank lines `(ledger ext id, amountCents)` with the export entry's (lines on ledgers without an ext id compare by sort code);
    - equal → `unchanged`;
    - different and the entry has any `entry.recategorize`/`entry.update` audit row, or `categorization_method='user'` → `editedInApp`;
    - different otherwise → `recategorized`;
    - export no longer lists it → `missingFromExport`.
  - Export entries whose ext id the working books lack are counted in `newInExport` (base spec §14: post-export activity is not imported into the working books).
  - Read-only: no write, no audit row. `READ_ONLY_COMPANY` does not apply; it throws `ImportError('COMPANY_KIND_MISMATCH')` for a mirror company.
  - `ImportError` gains `readonly details?: { report: MercuryChangeReport }`. A working re-run that would change anything still throws `WORKING_REIMPORT_WOULD_CHANGE` and writes nothing, now with `details.report` (computed in the same transaction before rollback).
  - CLI:
    - `books changes --export <dir> [--data-dir <dir>]` prints the report: one line per change, `<date> <description>  ours: <ledger> <amount>…  →  Mercury: <ledger> <amount>…  [kind]`, then the counts.
    - `books import --mode working` on refusal prints the same report after the error line, then exits 1.
  - Test helpers: `recategorizeExportEntry(dir: string, label: string, fromCode: string, toCode: string): Promise<void>` (moves the entry's line(s) on `fromCode` to `toCode`); `addExportEntry(dir: string, entry: { label: string; date: string; lines: [code: string, debitCredit: 'debit'|'credit', amount: number][] }): Promise<void>`.

- [ ] **Step 1: Write the failing tests** in `test/changes.test.ts` (working import of the mini fixture; edited copies):
  - `a 2026 recategorization is reported`: in the copy, E8 moves from 59900 Uncategorized Cash Outflow to 55500 Meals → one change, `kind 'recategorized'`, `ours` [Uncategorized Cash Outflow 750n], `theirs` [Meals 750n], `locked false`.
  - `a swap between two expense ledgers is reported`: E6 moves from 54020 Software to 55500 Meals (same amount) → reported.
  - `entries edited in the app are reported separately`: recategorize E9 in the app (`recategorizeEntry`), and in the copy move E9 to 41000 → E9 is `editedInApp`.
  - `2025 entries are not compared`: moving E4 (2025) in the copy produces no change.
  - `new export entries are counted, not imported`: add a 2026-03-15 entry → `newInExport.count 1`; working books unchanged (entry count equal before/after).
  - `missing entries are reported`: remove E7's record (its JSON line) from the copy's `2026-02.jsonl` and E7's transaction from `transactions/` → `missingFromExport`.
  - `a working re-run's refusal carries the report`: `importMercuryExport` on the E8 copy rejects with `code 'WORKING_REIMPORT_WOULD_CHANGE'` and `details.report.changes.length === 1`; the audit row count is unchanged.
  - `cli.test.ts`: `books changes` prints `E8` and `recategorized`; `books import --mode working` on that copy exits 1 and prints the same line.
- [ ] **Step 2:** `npm test -w packages/books-core -- changes cli` → FAIL.
- [ ] **Step 3:** Implement. One SQL query for the working entries with their non-bank lines and ledger ext ids; compare in memory.
- [ ] **Step 4:** All books-core tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): report Mercury's recategorizations of 2026 entries on a working re-run`.

### Task 3: Refresh rehearsal, mirror guard and the Dec 28 runbook

**Files:** Modify `packages/books-core/src/ledger/chart.ts` (`upsertLedgers` guard), `README.md`. Extend `test/refresh.test.ts`.

**Interfaces:**
- Produces:
  - `upsertLedgers(db, companyId, inputs, actor)` (the public function, not `applyLedgerUpserts`) refuses a mirror company with `EntryValidationError('READ_ONLY_COMPANY')` (Plan 1 backlog item; the importer keeps using `applyLedgerUpserts`).
  - README section "Dec 28 refresh", in this order:
    1. stop the app (one process per data folder);
    2. back up `.data/books.db` (copy the folder);
    3. run the export into a new folder (`node --env-file=.env.local scripts/mercury-books-export/export.ts`), then read `verify-report.md`;
    4. `books changes --export <new>` and keep the output for the owner;
    5. `books import --mode mirror --export <new>`;
    6. `books parity --export <new>` → 0 mismatches expected;
    7. delete the token from `.env.local` and in Mercury (Settings → API Tokens).

- [ ] **Step 1: Write the failing tests** (extend `test/refresh.test.ts`):
  - `public upsertLedgers refuses the mirror` → `READ_ONLY_COMPANY`.
  - `rehearsal: v2 export refreshes the mirror and leaves the working books alone`: base import (mirror + working), then a v2 copy with the Task 1 nulls, the Task 2 E8 recategorization and one new 2026-03-20 entry:
    - `reportMercuryChanges(working, v2)` → 1 recategorized, `newInExport.count 1`;
    - mirror refresh → `replacedExisting true`, close date 2026-03-31 (`manifest.range.end`), nulled fields cleared, `balanceSheet` for 2026-03 balances (Assets = Liabilities + Equity);
    - working books' `booksSnapshot` (helper in `import.test.ts`, move it to `helpers.ts`) is byte-identical before and after.
  - `report is the same before and after the mirror refresh`: `reportMercuryChanges` before and after the refresh returns deep-equal results.
- [ ] **Step 2:** Run → FAIL (the guard and rehearsal are new).
- [ ] **Step 3:** Implement the guard; write the README runbook.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run lint` pass. Manually run `books changes --export packages/books-core/test/fixtures/mercury-export-mini --data-dir <temp dir after a working import>` and check it prints "0 changes".
- [ ] **Step 5:** Commit `test(core): Dec 28 refresh rehearsal; guard upsertLedgers on the mirror; runbook`.

---

## Done when
- `npm test`, `npm run typecheck` and `npm run lint` pass.
- On a **copy** of the real data dir (never `.data/` itself), the controller runs `books changes` against the Nov 21 export and reports "0 changes". The real Dec 28 run follows the README runbook.
