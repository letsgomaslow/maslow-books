# Hosted H1, Postgres foundation: outcome

**Status:** merged into `main` on 2026-12-03 (`161ddb6`, PR #2), after both CircleCI jobs passed on `3cf373e`.
**Spec:** `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md`
**Plan:** `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md`
**Neon report:** `docs/superpowers/spikes/2026-12-neon-spike.md`

H1 lets the bookkeeping engine run on a hosted Postgres server as well as on the local PGlite database. Nothing is
hosted yet, and the local app works as before.

## What is on the branch

| Task | What you get | Commits |
|---|---|---|
| 1. Place of record and CI | `CLAUDE.md` names the GitHub repo as the record, with the clone layout. CI has two jobs: `check` (lint, typecheck, all tests) and, from Task 4, `core-pg`. | `9261450`, `0bf4258` |
| 2. Any Postgres driver | `BooksDb` is typed over any Drizzle Postgres driver. `closeDatabase` closes any of them, once. | `c59cce6` |
| 3. Hosted open and migrate | `openPostgres` (pool), `migratePostgres` (one connection holds an advisory lock), `npm run db:migrate` (reads `DATABASE_URL_DIRECT`). Errors go through `describeDbError`, which drops URLs, hosts and passwords. | `d8d6068`, `bc3660d` |
| 4. The core suite on the hosted driver | `npm run test:pg`, driver-parity tests, the `core-pg` CI job. | `e82ccb6`, `f0ca01d`, `9d8a1da`, `4b62621`, `9ea2e2a` |
| 5. Neon spike | The suite on a real Neon branch, three test-setup fixes, and the report. | `04731a7`, `cd49807`, `769f456` |
| Final review | Three reviewers, nothing critical or important. One bug they found was fixed, and its re-review found a second one, also fixed: a hosted connection that dropped in the middle of a transaction or a migration crashed the whole process, and one that dropped at `begin` lost its pool slot for good. Now only that transaction or migration fails. Empty test variables also count as unset everywhere. | `97f758a`, `937ada4` |

No migration was added. The engine's bookkeeping code did not change.

## Root causes found by running on another driver

| Where | Cause | Fix |
|---|---|---|
| Local pg run, 3 tests in `invariants.test.ts` | `node-postgres` wraps an error raised at commit; the trigger's text is on `cause` | The tests read `cause` too (`f0ca01d`) |
| Neon, `55006` | Something was connected to the test template while it was being copied; probably Neon's own sessions, not confirmed | The template refuses connections (`04731a7`) |
| Neon, `53100` | Tests left ~9.4 MB databases open until the project's 1,024 MB limit was full | `test/open-dbs.ts` closes them after each test (`cd49807`) |
| Neon, one timeout | A demo build takes ~155 s from a laptop | 600 s limit on a real server (`769f456`) |

## Verification

| Check | Result |
|---|---|
| Lint and typecheck | Clean at `937ada4` |
| `npm test` | Core at `937ada4`: 1,400 passed (2 skipped). UI 1,101 and local 431 passed at `769f456`; no file of theirs changed after it |
| `npm run test:pg` (local socket server) | Pass at `937ada4`: 1,400 (2 skipped) |
| `test:pg` on Neon | At `cd49807`: 1,396 passed, 1 timed out, 1 skipped. The timed-out test passes at `769f456`, where only its file was run. The dropped-connection fixes came later and were tested locally only |
| e2e, in installed Google Chrome (Playwright's own browser is not on this Mac) | 126 passed, 1 failed at `937ada4`: `workflows.spec.ts` test 8, "Tab never reached a Transactions grid row". It fails the same way, 3 of 3, on `93b4d11`, before this branch, so H1 did not cause it. Cause not found |
| CI | CircleCI on `3cf373e`: `check` passed (17m 53s) and `core-pg` passed (1,400 passed, 2 skipped, 15m 2s), using 659 credits. GitHub Actions has never run a test: "your account is locked due to a billing issue" |

The two local skips are the real-Mercury parity test and the two-migrations-at-once test, which needs a real server and
passes on Neon.

**PGlite-only tests.** They open PGlite or a data folder directly, so `test:pg` runs them on PGlite again:
`db.test.ts`, `db-backup.test.ts`, `migrations.test.ts`, `tax-money.test.ts`, `cli.test.ts` and
`support/mirror-backfill.ts`.

## How to check it

```sh
npm test
npm run test:pg -w @maslow/books-core
```

The Neon commands are in the spike report. The owner's own terminal holds the connection strings.

## Rulings

- **One branch and one PR** for all of H1, instead of a separate PR for CI and `CLAUDE.md`.
- **No raw-PGlite helper** (`pgliteOf`): no test needed it.
- **The commit-error parity test** reads `cause` when there is one and the message otherwise, because PGlite doesn't wrap
  the error.
- **The template refuses connections** instead of retrying the copy.
- **Leftover test databases are closed in one setup file**, not in 29 test files.
- **No second full Neon run** after run 5. Later changes are a time limit, comments, documents and the dropped-connection
  fix, which is tested locally.

## Owner steps

- After merging and pulling, run `npm install` before `npm start`: the app now needs the `pg` package to start.
- Fix the GitHub billing lock when convenient. CircleCI runs the same two jobs meanwhile.
- Reset (if not done yet) the `neondb_owner` password on the `spike` and `production` branches. `neonctl branches create` printed it in a
  terminal that the agent then read.
- Move `.data` to the new clone only after 2026-12-31 (the steps are in `CLAUDE.md`).

## Backlog

**For H2 and H3**
- H2 Task 1: try Clerk with Express 5 on Vercel. H3 Task 1: bundle size and cold start.
- H3: measure a demo build and a large import from `iad1`; from a laptop the demo takes ~155 s.
- H3: confirm `node-postgres` on Vercel. `neon-serverless` was not evaluated.

**Small items, not blocking**
- Find out why keyboard test 8 fails in installed Chrome: the browser, the date, or a real keyboard problem on Transactions.
- The end-of-file half of `test/open-dbs.ts` has no test of its own; the end-of-run sweep backs it up.
- Dropping a Neon test database could fail if one of Neon's own sessions is connected to it. Not seen. Add a retry if it is.
- Runs that share one Neon branch collide. Add a per-run name if CI ever uses Neon.
- `describeDbError` has no depth limit if an error is its own `cause`.
- An int8 array column would come back as strings on `node-postgres`.
- The `core-pg` job's 30 s hook limit holds on CircleCI but is untested on GitHub's runners, and `ci.yml` has no `permissions` or `concurrency`
  block.
- A database error's message can include the database or user name (never the host or password).
- `pglite-socket` brings seven extra dev-only `pglite-*` packages.
