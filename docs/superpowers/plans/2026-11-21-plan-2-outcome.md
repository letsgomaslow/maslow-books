# Plan 2 outcome: local app and screens

Completed 2026-11-22 on branch `feature/maslow-books-engine` (58cd301..1a31fff, 44 commits). Built subagent-driven:
- a builder and a reviewer for each task, with fix rounds where needed;
- then a whole-branch review on the most capable model;
- then one fix wave and its re-review, which came back clean.

## Result
- **Local app:** `npm start` serves Maslow Books at `http://127.0.0.1:5180`. The screens are:
  - Home, Transactions (with the entry side panel and split editor), Cleanup tasks (with prior-period corrections) and Journal entries;
  - Invoices (read-only), Chart of accounts and Settings (month close and reopen);
  - Balance sheet, P&L and Cash flow, with drill-down and CSV export;
  - General ledger and Trial balance.
- **Real-data check:** I ran the build on a copy of `.data/books.db` (the real data folder was not touched).
  - It shows 1,299 bank transactions and 112 open cleanup tasks. A re-check left the task count unchanged.
  - Six September 2026 cells match Mercury's exported reports to the cent: the Balance sheet's Asset, Liability and Equity totals, and the P&L's Operating revenues, Operating expenses and Net profit.
- **Checks:** books-core has 205 tests passing (+1 skipped), books-ui 127 and books-local 60. Typecheck and Biome lint are clean. Playwright e2e passes 8/8 workflows.

## Decisions made during execution (with cost if wrong)
1. **Correction link (R1):** the locked-entry "Post correcting entry" button goes to `/cleanup-tasks?correct=<id>`, which opens CorrectionDialog. *Cost:* none (it is wired).
2. **CLI output (R2):** the `books tasks` CLI prints the new detection result shape. *Cost:* none.
3. **UI types (R3):** books-ui defines its own JSON types and never imports books-core at runtime. A type-only contract test in `apps/books-local` makes drift fail typecheck. *Cost:* some duplicated types.
4. **Lock takeover:** it uses a mutex directory (`.books.lock.takeover`). *Cost:* a 30 s block after a crash mid-takeover.
5. **Working import review state:** the working import marks entries on or before the close date as reviewed. *Cost:* none.
6. **Control radius:** controls have a 2 px radius, per the plan's Global Constraints rather than DESIGN.md's 0 px. *Cost:* a one-line token change.
7. **Entry side panel:** it is modal. Prev/Next and `j`/`k` move between entries, and closing returns focus to the row. *Cost:* the grid can't be used while the panel is open.
8. **Unsaved splits:** unsaved split-editor edits count as pending edits. The app prompts before close, step, navigation (including browser Back), company switch and unload. *Cost:* one extra prompt.
9. **Cash-flow drill:** the drill uses a server-side `cashMovement` filter that shares the cash-flow report's SQL predicate. *Cost:* one query parameter.
10. **Long balance drills:** a drill with more than 500 lines shows the latest 500, so the running balance ends at the clicked cell. *Cost:* earlier history is reached through the General ledger.
11. **Corrections and tasks:** posting a correction resolves that entry's open tasks in the same transaction, and corrected entries aren't re-detected. Task status the user sets wins in both directions, and a task the user reopened blocks close until the user resolves it. *Cost:* a task stays open until the user resolves it.
12. **Invoice status:** draft, void and cancelled invoices show their own label and appear only under All. Mercury's `processing` invoices still count as owed. *Cost:* a status may land in the wrong tab.
13. **Task freshness:** detection runs inside the close checklist and the close itself, and after every entry or close write. Whether a task is "prior period" is decided live from the close date. *Cost:* about 30 ms per write on real-size data; a bulk save of 100 rows re-detects 100 times (about 3 s).
14. **Close checklist (spec §14):** its balance items block only on open-period activity. Anything carried over from closed periods, including prior-period corrections dated in the open window, shows as a non-blocking line. *Cost:* a month can close with a visible prior-period imbalance.
15. **Correction date:** it is editable. It defaults to the first open day and must fall after the close date.
16. **"Today":** the server and UI share one local-calendar "today". *Cost:* hosting must revisit this per user time zone.
17. **Mercury fields not editable:** the ledger update API no longer accepts `openingBalanceCents` or `financialAccountType`. *Cost:* both are deferred to Plan 3.
18. **Host/Origin guard:** it allows only the server's own port, Vite's 5173 and the e2e ports.

## Carried into later plans
**Owner decision (open):**
- Should reopening be floored at 2025-12-31? The 2024 and 2025 returns are filed. Today, reopen only requires typing the date.

**Plan 3:**
- The spec's §13 "Prior-period corrections" report.
- Editing opening balances and `financialAccountType`.
- A Tags column on Transactions, XLSX export and receipt links (spec §11).

**Hosting plan:**
- Type the services against a generic Drizzle Postgres database (the Neon path).
- Per-user "today" and time zone.

**Backlog (deferred minors from the reviews):**
- **Performance:**
  - Bulk save re-runs detection for every row.
- **Behaviour gaps:**
  - A failed re-detection is only logged.
  - "View uncategorized" misses activity from manual journal entries.
  - Prev/Next stops at the last loaded row.
  - The General ledger page doesn't reset when the period changes.
  - Home shows negative "Cash coverage" when cash is negative.
- **Layout and styling:**
  - Chart of accounts parent rows show their own balance, not a roll-up.
  - The active nav label truncates when bold.
  - `TransactionsScreen.tsx` (about 700 lines) and `app.css` should be split.
- **Tests:**
  - e2e has no reload persistence checks, and workflow 7's zero-count checks are vacuous.
- **CLI:**
  - `books-core/src/cli.ts` still defaults to the UTC date.
