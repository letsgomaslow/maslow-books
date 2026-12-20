# Hosted H1: Postgres Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the books engine run unchanged on a hosted Postgres (Neon) as well as on PGlite. Prove it by running the core test suite through the hosted driver. Make the GitHub repo the place of record, with CI.

**Architecture:**
- `BooksDb` stops being typed to PGlite. It becomes a Drizzle Postgres database over a small shared result type that both drivers satisfy.
- `openDatabase()` (PGlite, used by the local app and tests) keeps its behaviour.
- A new `openPostgres()` (a node-postgres `Pool`) serves the hosted app. Its type parsers make raw rows look like PGlite's.
- In the hosted app, migrations run as a deploy step (`migratePostgres`) instead of on open.
- This Mac has no Postgres or Docker, so the hosted driver is tested locally against PGlite served over the Postgres wire protocol (`@electric-sql/pglite-socket`).
- An owner-run pass covers a real Neon branch.

**Tech Stack:** TypeScript (Node ≥ 24.2, type stripping), Drizzle ORM 0.45.4 (`drizzle-orm/pglite`, `drizzle-orm/node-postgres`), `pg`, `@electric-sql/pglite` 0.5.17 + `@electric-sql/pglite-socket` **0.2.20** (an exact pair), Vitest 5, Biome, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` (§5 constraints, §7 data-layer row, §11–§12 spikes and Phase 1).

**Where work happens:** the GitHub repo `letsgomaslow/maslow-books` has `package.json` at its root; it was split from CodeVault's `maslow-books/`. Task 1 clones it. Every task, including Task 1's own change, runs in a **worktree of that clone** on a `feature/`, `fix/`, `docs/` or `refactor/` branch. The clone's main checkout stays on `main`.

## Phase 1 plan series (decided 2026-12-01)

The design's Phase 1 is five plans. Each one ships working, tested software and is merged before the next is written.

| Plan | Scope | Depends on |
|---|---|---|
| **H1 (this plan)** | Repo of record + CI; driver-generic `BooksDb`; `openPostgres`; deploy-time migrations; core suite on the hosted driver; Neon spike (spec spike 1) | – |
| H2 Identity & tenancy | **Task 1 = spike: `@clerk/express` on Express 5 deployed to Vercel (spec spike 2).** Then: Clerk; `company_members`; invite-only sign-up (allowlist + approved list); app-owned Invite/People screens; Clerk membership webhook bind + reconcile (revocation); roles table from spec §8; membership-checked `companyScope` (URL `:companyId` governs); actor = user id + role; accountant closed-period changes shown to the owner on Home; "taxes filed through": the accountant proposes, the owner confirms; CSRF + `authorizedParties` replacing `loopbackOnly` in the hosted entry; time zone chosen at onboarding; the tenancy test gate | H1 |
| H3 Hosted runtime | **Task 1 = spike: esbuild bundle size + cold start (spec spike 3).** Then: Vercel entry (Express 5 function + SPA); Vercel wired to `main`; Neon Launch installed through the Vercel integration; `db:migrate` on the direct URL as the deploy step; FileStore on Blob with direct browser uploads (4.5 MB body limit) and the CPA zip by signed URL; `DbSecretStore`; cron + lease rows; `localToday(company.timezone)`; boot work moved to cron; a demo per user, or no demo, when hosted; `app_settings` and `ai_provider_keys` scoped; owner-only features and CLI AI providers hidden | H2 |
| H4 Bank & AI per business | Live Mercury sync per business (pasted read-only token, encrypted; Mercury routes opened per business; apply for Mercury OAuth); bring-your-own AI key screen; per-business AI settings and usage | H3 |
| H5 Imports, backups, paperwork | OFX importer: already in `books-core` (2026-12 local plan); H5 only checks it on the hosted upload path; nightly `pg_dump` to separate storage; per-business export and restore-into-a-copy; privacy policy and terms (AI + Plaid as subprocessors); one-page security program (GLBA Safeguards style) | H3 |

## Global Constraints

- Money is integer cents (`bigint`) end to end. Never floats (spec §5).
- The hosted driver must support interactive transactions and `SELECT … FOR UPDATE`: `node-postgres` or the `neon-serverless` WebSocket Pool, **never the HTTP driver** (spec §5).
- Neon region `aws-us-east-1`; Vercel region `iad1` (spec §5).
- The local app's behaviour does not change: PGlite 0.5.17, `.books.lock`, backup-before-migrate, all stay (spec §2.3). Do not upgrade PGlite in this plan.
- The 33 migrations (`0000`–`0032`) are reused as they are. No migration is edited.
- Never touch `.data/` or `.env*`. Never use port 5180. No real Mercury or AI calls in tests (repo CLAUDE.md).
- Agents never handle database passwords: connection URLs are only read from environment variables by name, and are never printed, logged, inlined in a command or written to a file.
- Commits: Conventional Commits, explicit `git add <paths>`, message ends with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- No `any` types.
- Lint: `npx biome check packages apps scripts biome.json package.json`.

## Review Focus

1. **Money and counts returned as strings by node-postgres.** In raw `db.execute` rows, `int8` and `count(*)` arrive as strings (PGlite gives numbers, or BigInt when beyond 2^53). Reports must still give exact cents.
   - The design fix is the type parsers in `openPostgres` (Task 3).
   - Pinned by `driver-parity.test.ts` "int8 sums come back exact" and the full pg run (Task 4).
2. **Timestamps and the server's time zone.** Neon runs in UTC.
   - A `timestamptz` read back must be the same instant on both drivers.
   - `date` columns must come back as `YYYY-MM-DD`, never shifted a day.
   - Pinned by `driver-parity.test.ts` (Task 4).
3. **Deferred constraint triggers through a pooled connection.** An unbalanced entry written with raw inserts must be rejected at commit on the hosted driver. Pinned by `invariants.test.ts`, which Task 4 switches to `newTestDb`, plus `driver-parity.test.ts`.
4. **Two deploys migrating at once.** The second must wait, then find nothing to do.
   - The local socket harness cannot prove this: every socket connection shares one PGlite session, and advisory locks are re-entrant within a session.
   - Proven only by the Neon run of `migrate.test.ts` (Task 5).
5. **`set local books.bypass_lock` leaking to the next request.** It must be gone after the transaction. Pinned by `invariants.test.ts` on pg and `driver-parity.test.ts` (Task 4), with a pool of `max: 1` so the "next query" uses the same connection.

---

### Task 1: The GitHub repo becomes the place of record, with CI

**Files (in the clone):**
- Modify: `CLAUDE.md` (hard rules, commits, commands sections)
- Create: `.github/workflows/ci.yml`
- Create, if not already on the clone's `main`: `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` and `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md`. Copy them from CodeVault's `.claude/worktrees/hosted-design/maslow-books/docs/superpowers/` at the same relative paths.

**Interfaces:**
- Produces: a CI workflow named `ci` with job `check` (lint + typecheck + tests) and, from Task 4, job `core-pg`.

- [ ] **Step 0: Confirm the repo.** Run: `gh repo view letsgomaslow/maslow-books --json visibility,defaultBranchRef && gh api repos/letsgomaslow/maslow-books/contents/ --jq '.[].name'`. Expected: `PRIVATE`, `main`, and `package.json`, `packages` and `apps` at the root.
- [ ] **Step 1: Clone (the owner confirms the path; the default is `~/Documents/maslow-books`) and make a worktree.** Run: `git clone https://github.com/letsgomaslow/maslow-books.git ~/Documents/maslow-books && cd ~/Documents/maslow-books && git worktree add ../maslow-books-wt/record -b docs/record-and-ci && cd ../maslow-books-wt/record && npm ci`. Expected: install succeeds.
- [ ] **Step 2: Update `CLAUDE.md`.** Change only these rules; keep every other rule word for word.
  - "There is no git remote" becomes:
    - The place of record is `github.com/letsgomaslow/maslow-books` (private).
    - Work happens on feature branches in worktrees of the clone (`../maslow-books-wt/<task>`), and merges by pull request into `main`, still only with the owner's OK.
    - The CodeVault copy is frozen and read-only.
  - The main-checkout rule now names the clone, which stays on `main`.
  - Add: "Vercel deploys `main` (from H3). Never put `.data/`, `.env*` or real exports in a PR. Database URLs are read from environment variables only, never printed or committed."
  - Rewrite the e2e note's rsync example to use the new worktree path.
- [ ] **Step 3: Write `.github/workflows/ci.yml`.**
  - Triggers: `pull_request`, and `push` to `main`.
  - Runner: `ubuntu-latest`, Node 24, with job-level `env: TZ: America/Los_Angeles` so CI matches the machine the counts come from.
  - Steps: `npm ci`; `npx biome check packages apps scripts biome.json package.json`; `npm run typecheck`; `npm test`.
  - No secrets.
- [ ] **Step 4: Commit, push and open the PR.** Run `git add CLAUDE.md .github/workflows/ci.yml docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation.md`, commit with message `docs(repo): make GitHub the place of record and add CI`, then run `git push -u origin docs/record-and-ci && gh pr create --fill`.
  Expected: `ci / check` passes. The typical counts are core 1381 (+1 skipped), ui 1101, local 431. If a timing test fails, re-run it on its own before treating it as real (rule R10/R11). The owner merges.
- [ ] **Step 5: Owner step, after the Mercury Books cutover (not before 2026-12-31).** The owner moves the local app to the clone:
  1. Stop the app by its PID.
  2. `cp -R` (not move) `.data` into the clone.
  3. Run `npm start` there and check that the books open and the totals match.
  4. Only then retire the CodeVault copy.

  Agents never copy `.data`.

### Task 2: `BooksDb` becomes driver-generic (no behaviour change)

**Files:**
- Create: `packages/books-core/src/db/types.ts`
- Modify: `packages/books-core/src/db/client.ts` (`BooksDb` re-export, `openDatabase`, `closeDatabase`)
- Modify: every test in `packages/books-core/test/` that uses `$client`. That is 45 uses in about 26 files, e.g. `import.test.ts`, `parity.test.ts`, `reports.test.ts`, `db-backup.test.ts:81`, `db.test.ts:71`. Also the three tests that build `drizzle(PGlite)` by hand: `migrations.test.ts`, `tax-money.test.ts`, and the one `grep -rln "drizzle(" test` finds.
- Test: `packages/books-core/test/db.test.ts`

**Interfaces:**
- Produces, in `src/db/types.ts`:
  ```ts
  import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
  import type { Assume } from "drizzle-orm/utils";
  export interface BooksQueryResult<T> { rows: T[]; rowCount?: number | null }
  export interface BooksQueryResultHKT extends PgQueryResultHKT {
    type: BooksQueryResult<Assume<this["row"], Record<string, unknown>>>;
  }
  export type BooksDb = PgDatabase<BooksQueryResultHKT, typeof schema>;
  ```
  A PGlite drizzle instance is assignable to this type with no cast (checked against drizzle 0.45.4). `client.ts` re-exports `BooksDb`, so the 100+ importers don't change.
- Produces in `client.ts`:
  - `registerCloser(db: BooksDb, close: () => Promise<void>): void`
  - `closeDatabase(db: BooksDb): Promise<void>`: calls the registered closer exactly once; a second call is a no-op. Closers live in a module `WeakMap`.
- Produces in `test/helpers.ts`: `pgliteOf(db: BooksDb): PGlite`, for the few PGlite-only tests that need the raw client. It reads from a test-only `WeakMap` that `openDatabase` fills through an exported `__pgliteClients` map, with the name marked test-only.

- [ ] **Step 1: Write the failing test** in `db.test.ts`:
```ts
it("closeDatabase closes through the registered closer, once", async () => {
  const db = await openDatabase();
  await closeDatabase(db);
  await expect(db.execute(sql`select 1`)).rejects.toThrow();
  await expect(closeDatabase(db)).resolves.toBeUndefined();
});
```
- [ ] **Step 2: Run it and check it fails.** Run: `cd packages/books-core && npx vitest run test/db.test.ts -t "registered closer"`. Expected: FAIL, because the second close throws on a closed PGlite.
- [ ] **Step 3: Implement.**
  - Add `types.ts` and switch `client.ts` to it. Register `client.close` (lock release included, as today) with `registerCloser`.
  - Replace every `db.$client.close()` in `test/` with `closeDatabase(db)`.
  - Rewrite `db-backup.test.ts:81` to count rows with ``db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`)``.
  - Rewrite `db.test.ts` "releases the lock when the client is closed directly" to close through `closeDatabase`, and keep its lock assertion.
  - Tests that build `drizzle(PGlite)` by hand assign it to `BooksDb` directly. No cast should be needed; if one is, stop and report.
- [ ] **Step 4: Run the full checks.** Run: `npm run typecheck && npm test -w @maslow/books-core`. Expected: typecheck clean; core 1382 passed (+1 skipped). A `.rows` typing error means a call site relied on PGlite-only result fields: fix the call site, never the HKT.
- [ ] **Step 5: Commit.** `git add` the two `src/db` files and every changed test file by path, then commit with message `refactor(core): type BooksDb over any Postgres driver`.

### Task 3: `openPostgres()` and deploy-time migrations

**Files:**
- Create: `packages/books-core/src/db/postgres.ts`
- Create: `packages/books-core/scripts/migrate.ts` (CLI: reads `DATABASE_URL_DIRECT`)
- Modify: `packages/books-core/package.json`:
  - dependencies gain `pg`;
  - devDependencies gain `@types/pg` and `"@electric-sql/pglite-socket": "0.2.20"`, pinned exactly; it must move together with pglite;
  - scripts gain `"db:migrate": "node scripts/migrate.ts"`.
- Modify: `packages/books-core/src/db/backup.ts` (`pendingMigrations` takes a minimal client)
- Modify: `packages/books-core/src/index.ts` (export `openPostgres`, `migratePostgres`)
- Create: `packages/books-core/test/pg-server.ts` (test helper)
- Test: `packages/books-core/test/migrate.test.ts`

**Interfaces:**
- Produces:
  - `openPostgres(opts: { url: string; max?: number }): Promise<BooksDb>`.
    - A node-postgres `Pool` (`max` defaults to 5) wrapped by `drizzle-orm/node-postgres` with `{ schema }`.
    - Registers `pool.end()` as its closer.
    - **Does not migrate.**
    - Before the first pool is created, it installs type parsers once per process with `pg.types.setTypeParser`. The parsers make raw rows match PGlite:
      - OID 20 (int8): `Number(v)` when `Number.isSafeInteger`, otherwise `BigInt(v)`.
      - OID 1700 (numeric): PGlite's behaviour, which Task 4's parity test checks; leave it as a string if PGlite returns strings.
    - A pool-level `types` option does not work, because drizzle's per-query config overrides it.
  - `migratePostgres(opts: { url: string; migrationsFolder?: string; log?: (line: string) => void }): Promise<{ applied: string[] }>`:
    1. Check out **one** `PoolClient`.
    2. `select pg_advisory_lock(727274)`. The key is the constant `MIGRATE_LOCK_KEY`.
    3. Read the applied tag set.
    4. Run `migrate(drizzle({ client: poolClient }), { migrationsFolder })` from `drizzle-orm/node-postgres/migrator` **on that same client**.
    5. Read the applied set again. `applied` is the tags that are new.
    6. Unlock in `finally` and release the client.
  - `pendingMigrations(client: { query<T>(sql: string): Promise<{ rows: T[] }> }, folder)`: the same rule as today. Both PGlite and `PoolClient` satisfy the parameter.
  - Test helper `startPgServer(): Promise<{ url: string; stop(): Promise<void> }>`:
    - A fresh in-memory PGlite behind `new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 10 })`.
    - `url` = `postgres://postgres@${server.getServerConn()}/postgres`.
    - Never port 5180.

- [ ] **Step 1: Write the failing tests** in `migrate.test.ts`. They use the direct URL `BOOKS_TEST_DATABASE_URL_DIRECT` when it is set (Task 5), otherwise `startPgServer()`:
```ts
it("applies all 33 migrations to an empty database, then nothing", async () => {
  expect((await migratePostgres({ url, log: () => {} })).applied).toHaveLength(33);
  expect((await migratePostgres({ url, log: () => {} })).applied).toEqual([]);
});
it("two concurrent migrations end with each migration recorded once", async () => {
  await Promise.all([migratePostgres({ url, log: () => {} }), migratePostgres({ url, log: () => {} })]);
  const db = await openPostgres({ url, max: 1 });
  const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
  expect(rows[0]?.n).toBe(33);
  await closeDatabase(db);
});
it("openPostgres reads and writes after migration", async () => {
  await migratePostgres({ url, log: () => {} });
  const db = await openPostgres({ url });
  const { companyId } = await seedBasicCompany(db);
  expect(typeof companyId).toBe("string");
  await closeDatabase(db);
});
```
  Each test gets a fresh database: a new `startPgServer()` locally, or a fresh `books_test_<n>` from Task 4's helper on Neon.

  The concurrency test is exact only on real Postgres. Leave this comment above it: "the socket harness shares one session, so advisory locks are re-entrant; Review Focus 4 is proven by the Neon run". If the shared session makes the second migrator fail locally with "relation already exists", mark the test `.skipIf(!process.env.BOOKS_TEST_DATABASE_URL_DIRECT)` and keep the comment.
- [ ] **Step 2: Run them and check they fail.** Run: `npx vitest run test/migrate.test.ts`. Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 3: Implement.** Write `postgres.ts`, `scripts/migrate.ts` and `test/pg-server.ts` per the interfaces above, and give `pendingMigrations` the minimal client type. `scripts/migrate.ts` exits with code 1 and prints a plain message when `DATABASE_URL_DIRECT` is missing, and never prints a URL or host.
- [ ] **Step 4: Run them and check they pass.** Run: `npx vitest run test/migrate.test.ts test/db-backup.test.ts && npm run typecheck`. Expected: PASS. `db-backup` still passes, which shows PGlite works with the new `pendingMigrations`. The typecheck shows `NodePgDatabase` is assignable to `BooksDb`; if it isn't, stop and report.
- [ ] **Step 5: Commit.** `git add` the files listed above, then commit with message `feat(core): open and migrate a hosted Postgres database`.

### Task 4: The core suite runs on the hosted driver

**Files:**
- Modify: `packages/books-core/test/helpers.ts` (`newTestDb`)
- Modify: `packages/books-core/test/invariants.test.ts` (use `newTestDb` and `closeDatabase` instead of `openDatabase`)
- Modify: `packages/books-core/package.json` (script `"test:pg": "BOOKS_TEST_DRIVER=pg vitest run"`)
- Modify: `packages/books-core/vitest.config.ts`. When `BOOKS_TEST_DATABASE_URL_DIRECT` is set: `globalSetup: "test/pg-global-setup.ts"`, and `hookTimeout`/`testTimeout` raised to 120 000.
- Create: `packages/books-core/test/pg-global-setup.ts`
- Create: `packages/books-core/test/driver-parity.test.ts`
- Modify: `.github/workflows/ci.yml` (add job `core-pg`: same env as `check`; `npm ci && npm run test:pg -w @maslow/books-core`)
- Modify: whichever `src/` files the pg run shows still depend on PGlite-specific result shapes once the parsers from Task 3 are in. Each fix is a minimal conversion at the read site.

**Interfaces:**
- Consumes: `startPgServer`, `migratePostgres`, `openPostgres` (Task 3); `closeDatabase` (Task 2).
- Produces: `newTestDb(): Promise<BooksDb>` chooses its driver in this order of precedence:
  1. **`BOOKS_TEST_DATABASE_URL` and `BOOKS_TEST_DATABASE_URL_DIRECT` both set (real Postgres, Task 5).**
     - On the direct URL: `CREATE DATABASE books_test_<worker>_<n> TEMPLATE books_test_template`. `pg-global-setup.ts` creates and migrates `books_test_template` once per run, and drops it at teardown.
     - Open with `openPostgres` on the pooled URL, pointed at that database, with `max: 1`.
     - The closer ends the pool, then runs `DROP DATABASE … WITH (FORCE)` on the direct URL.
  2. **`BOOKS_TEST_DRIVER=pg`:** its own `startPgServer()`, then `migratePostgres`, then `openPostgres({ url, max: 1 })`. The server stop is chained into the closer.
  3. **Otherwise:** PGlite in memory, as today.
- **PGlite-only by design** (they open PGlite or a data dir directly, so `test:pg` runs them on PGlite again): `db.test.ts`, `db-backup.test.ts`, `migrations.test.ts`, `tax-money.test.ts`, `cli.test.ts`, `mirror-backfill.test.ts`. Write this list in a comment at the top of `newTestDb`.

- [ ] **Step 1: Write `driver-parity.test.ts`.** It runs on whichever driver `newTestDb` picks, and has these tests:
  - **"int8 sums come back exact":**
    - Post a balanced entry whose amount is 9_007_199_254_740_993 cents.
    - `trialBalance` debit total equals `9007199254740993n`.
    - A raw ``db.execute(sql`select count(*) as n from journal_lines`)`` gives `n` as the same type on both drivers.
  - **"date columns stay YYYY-MM-DD; timestamptz keeps its instant":**
    - Inside `db.transaction`, run ``tx.execute(sql`set local time zone 'Pacific/Kiritimati'`)``.
    - Post an entry dated `2026-12-31`. Read `journal_entries.entry_date` through the query builder and through raw `execute`; both are `"2026-12-31"`.
    - Insert a `bank_transactions` row with `posted_at` = `2026-12-31T23:30:00Z`. Its read-back `.getTime()` equals `Date.parse("2026-12-31T23:30:00Z")`.
  - **"a raw unbalanced entry is rejected at commit":**
    - Inside one `db.transaction`, insert a `journal_entries` row and two `journal_lines` (debit 100, credit 99) with raw `tx.insert`, the same shape as `invariants.test.ts:53`.
    - Expect a rejection whose `cause` message names the balance trigger.
  - **"set local bypass does not leak":**
    - Run the demo reset that uses `set local books.bypass_lock`.
    - The next ``db.execute(sql`select current_setting('books.bypass_lock', true) as v`)`` gives `v` `null` or `""`. The pool is `max: 1`, so this is the same connection.
- [ ] **Step 2: Run it on both drivers.** Run: `npx vitest run test/driver-parity.test.ts && BOOKS_TEST_DRIVER=pg npx vitest run test/driver-parity.test.ts`. Expected: PGlite passes; write down which pg cases fail.
- [ ] **Step 3: Switch `newTestDb` and `invariants.test.ts`, then run the whole suite through pg.** Run: `npm run test:pg -w @maslow/books-core 2>&1 | tail -60`. Write down every failing file and its first error.
- [ ] **Step 4: Fix each pg failure, one commit per root cause.**
  - Prefer the type parser in `openPostgres` when the root cause is a type mismatch that is the same everywhere.
  - Otherwise convert at the read site.
  - Keep the PGlite run green.
  - Never weaken an assertion.
  - Never branch on the driver inside `src/`.
- [ ] **Step 5: Run both suites.** Run: `npm test -w @maslow/books-core && npm run test:pg -w @maslow/books-core`. Expected: the same pass counts on both (1382 + the new tests, 1 skipped); timing re-runs per R10/R11.
- [ ] **Step 6: Add the `core-pg` CI job, then commit.** `git add` the helper, config, global setup, tests, workflow and fixed `src` files by path, then commit with message `test(core): run the core suite through the hosted Postgres driver`.

### Task 5: Neon spike (owner-run commands)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-neon-spike.md` (results only: counts and timings; no URL, host or password)

**Interfaces:**
- Consumes: the `BOOKS_TEST_DATABASE_URL` / `BOOKS_TEST_DATABASE_URL_DIRECT` support in `newTestDb` and `migrate.test.ts` (Tasks 3–4).

- [ ] **Step 1: Owner step.**
  1. Create a Neon project in `aws-us-east-1` (the Free plan is fine for the spike), with a branch named `spike`.
  2. Copy its **pooled** and **direct** connection strings.
  3. In their own terminal, inside the worktree, export them as `BOOKS_TEST_DATABASE_URL` (pooled) and `BOOKS_TEST_DATABASE_URL_DIRECT` (direct).

  Agents never create the account or see the strings.
- [ ] **Step 2: Owner runs the suite and pastes the summary lines to the agent.** Run: `npm run test:pg -w @maslow/books-core -- --maxWorkers=2 2>&1 | tail -15`. Expected: the same counts as Task 4, with `migrate.test.ts`'s concurrency test now passing for real. Any new failure becomes a Task 4-style fix. The agent writes the test and the fix, and the owner re-runs.
- [ ] **Step 3: Owner runs `driver-parity` with the pooled URL also used as the direct URL, and pastes the result.** Run: `BOOKS_TEST_DATABASE_URL_DIRECT="$BOOKS_TEST_DATABASE_URL" npx vitest run test/driver-parity.test.ts -w @maslow/books-core`. This records whether a transaction pooler breaks anything beyond migrations. Either way, the rule stays: `db:migrate` uses the direct URL, and the app uses the pooled URL.
- [ ] **Step 4: Write the spike doc and commit it.** The doc records:
  - pass/fail counts and run time;
  - the pooler finding;
  - the URL rule;
  - "node-postgres confirmed; neon-serverless not evaluated (only needed if node-postgres fails on Vercel; revisit in H3)".

  Commit with message `docs(spike): Neon results for the hosted driver`.

### Task 6: Outcome doc

**Files:**
- Create: `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation-outcome.md`

- [ ] **Step 1: Write the outcome doc** in the repo's usual outcome-doc form. Include:
  - what merged;
  - each Task 4 root cause and its fix;
  - the PGlite-only test list;
  - the Neon spike verdict;
  - the backlog for H2;
  - how to check this work: `npm test`; `npm run test:pg`; the owner-run Neon commands.
- [ ] **Step 2: Commit and open the PR.** Commit with message `docs(hosted): H1 outcome`, then open the PR for H1. Merging waits for the owner's OK.
