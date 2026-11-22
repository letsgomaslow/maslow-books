# Plan 1 outcome: ledger engine, Mercury import, parity proof

Completed 2026-11-21 on branch `feature/maslow-books-engine` (a0b8d7c..HEAD). Built subagent-driven: one builder and one reviewer per task, then a whole-branch review and one fix wave.

## Result
- **Parity with Mercury:** `books parity` on the real 2026-11-21 export finds **0 mismatches over 25,390 cells** (balance sheet 8,624; P&L 11,172; cash flow 5,594, including totals and nesting), Nov 2022 → Nov 2026.
- **Local data:** `.data/books.db` holds "Mercury mirror" (read-only, closed through 2026-11-21) and "Working books" (closed through 2025-12-31). Each has 1,302 entries, 2,662 lines, 1,299 bank transactions and 33 invoices, with 0 skipped.
- **Cleanup tasks (as of 2026-11-21):** 112 total.
  - cardPaymentToCardPayable: 74
  - automatedEquityCategorization: 21
  - uncategorizedBalance: 12
  - clearingBalanceNonZero: 4
  - debtWithoutOrigination: 1
- **Checks:** 126 tests pass (+1 real-data test, gated by `BOOKS_EXPORT_DIR`); typecheck and Biome lint are clean.

## Decisions made during execution (with cost if wrong)
1. **Branch, no worktree.** Built on an isolated branch in place, not a worktree; agents staged only explicit `maslow-books` paths. *Cost:* a stray `git add -A` could sweep the repo root's unrelated `client/` changes into a commit.
2. **Migration numbering.** Follows drizzle-kit's own numbering, not the plan's file names. *Cost:* none.
3. **Database rejects entries with no lines** (migration 0003). The importer bypasses `postEntry`, so the database is the only guard on imported data. *Cost:* none.
4. **Creation source checked at runtime.** An unknown `creationSource` is rejected with `INVALID_SOURCE`. *Cost:* one extra check.
5. **Corrections only for locked periods.** Prior-period corrections are allowed only for entries on or before the close date; otherwise they fail with `NO_CLOSED_PERIOD`. *Cost:* the caller edits instead.
6. **Plan typo fixed.** The February equity total was corrected to 143225n, proven by A = L + E. *Cost:* none.
7. **Cash-flow fields match Mercury's shape.** Cash-flow ledgers carry `totalNetCashFlows` and `children`. *Cost:* two extra fields.
8. **Retained Earnings / Current Year Earnings = computed net income + any stored lines.** This deviates from the plan's "computed only". *Cost:* a parity mismatch if Mercury ever posts to them; none today.
9. **Close date never moves backwards on import.** *Cost:* none.
10. **Import counts what it skips.** `ImportSummary.skipped` counts skipped references, and payment applications fall back to matching by id. *Cost:* none.
11. **Working-books re-import must change nothing.** It fails with `WORKING_REIMPORT_WOULD_CHANGE` otherwise, and every ledger update is audited. *Cost:* reloading working books means starting fresh.
12. **Parity also compares cash-flow totals and nesting.** *Cost:* none.
13. **Equity cleanup task covers bank-feed entries only.** *Cost:* misses an AI equity pick on a non-transaction entry (none exist).
14. **A mirror refresh replaces the mirror's data entirely,** including customers and tasks. *Cost:* none; the mirror is derived.
15. **Ledger structure is locked** once the ledger or any child has closed-period lines. *Cost:* restructuring needs the bypass.
16. **The balance sheet fails if either earnings ledger is missing.** *Cost:* Plan 2's company setup must seed both.

## Carried into later plans
**Plan 2 setup:**
- Fix the lock-file race: an empty pid is read as a dead holder; two stale-lock takeovers can both succeed; ENOENT is not mapped to `DatabaseLockedError`.
- Explain how to clear a stuck `.books.lock` (pid reuse after a reboot), in the error message and the README.
- Type services against a generic Drizzle Postgres database or transaction (the Neon path).
- `createCompany` must seed the Retained Earnings and Current Year Earnings ledgers.

**Plan 2 screens:**
- Redesign the cleanup-task lifecycle: refresh, re-raise and auto-resolve, and decide what prior-period means for balance tasks.
- Decide the trial balance's fiscal-year roll.
- Define what editing `opening_balance_cents` does.
- Map the ledger-structure-lock database error to a typed code.

**Plan 3, before the Dec 28 mirror refresh:**
- A mirror refresh must clear ledger fields that Mercury nulls (parent, requiredPurpose, financialAccountType, isRequired).
- Report Mercury recategorizations of existing 2026 entries when a working re-run is attempted.

**Backlog:**
- Add read-only mirror guards to `upsertLedgers` and `detectCleanupTasks`.
- Guard against parent cycles at the database level, not only in `upsertLedgers`.
- The task reviews also deferred minor test-coverage gaps and polish items. The whole-branch review judged them all able to wait.
