# Hosted H1: Postgres Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the books engine run unchanged on a hosted Postgres (Neon) as well as on PGlite. Prove it by running the whole core test suite through the hosted driver. Make the GitHub repo the place of record, with CI.

**Architecture:** `BooksDb` stops being typed to PGlite. It becomes a Drizzle Postgres database over a small shared result type, so either driver fits. `openDatabase()` (PGlite: local app and tests) stays exactly as it is. A new `openPostgres()` (node-postgres `Pool`) serves the hosted app. In the hosted app, migrations run as a deploy step instead of on open. Locally, the hosted driver path is tested against PGlite served over the Postgres wire protocol (`@electric-sql/pglite-socket`), because this Mac has no Postgres or Docker. An opt-in run covers a real Neon branch.

**Tech Stack:** TypeScript (Node ≥ 24.2, type stripping), Drizzle ORM 0.45 (`drizzle-orm/pglite`, `drizzle-orm/node-postgres`), `pg`, `@electric-sql/pglite-socket`, Vitest 5, Biome, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` (§5 constraints, §7 data-layer row, §12 Phase 0 spikes and Phase 1).

## Phase 1 plan series (decided 2026-12-01)

The design's Phase 1 is five plans. Each one ships working, tested software and is merged before the next is written.

| Plan | Scope | Depends on |
|---|---|---|
| **H1 (this plan)** | Repo of record + CI; driver-generic `BooksDb`; `openPostgres`; deploy-time migrations; core suite on the hosted driver; Neon spike | – |
| H2 Identity & tenancy | Clerk, `company_members`, invites (invite-only), roles table from spec §8, membership-checked `companyScope`, actor = user, tenancy test gate | H1 |
| H3 Hosted runtime | Vercel entry (Express 5 function + SPA), Clerk-on-Vercel spike, FileStore on Blob, `DbSecretStore`, cron + lease rows, `localToday(company.timezone)`, owner-only features hidden | H2 |
| H4 Bank & AI per business | Live Mercury sync per business (pasted token, encrypted), bring-your-own AI key screen, per-business AI settings/usage | H3 |
| H5 Imports, backups, paperwork | OFX/QFX importer, nightly `pg_dump`, per-business export and restore-into-a-copy, privacy policy, terms, security page | H3 |

## Global Constraints

- Money is integer cents (`bigint`) end to end. Never floats (spec §5).
- Hosted driver must support interactive transactions and `SELECT … FOR UPDATE`: `node-postgres` or the `neon-serverless` WebSocket Pool, **never the HTTP driver** (spec §5).
- Neon region `aws-us-east-1`; Vercel region `iad1` (spec §5).
- The local app's behaviour does not change: PGlite, `.books.lock`, backup-before-migrate, all stay (spec §2.3).
- The 33 migrations (`0000`–`0032`) are reused as they are. No migration is edited.
- Never touch `.data/` or `.env*`. Never use port 5180. No real Mercury or AI calls in tests (repo CLAUDE.md).
- Commits: Conventional Commits, explicit `git add <paths>`, message ends with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- No `any` types.
- Lint: `npx biome check packages apps scripts biome.json package.json`.

## Review Focus

1. **Money and counts returned as strings by node-postgres.** `int8`, `numeric` and `count(*)` arrive as strings in raw `db.execute` rows (PGlite may differ). A report that adds them must still give the exact cents. This is pinned by running the full suite through the hosted driver (Task 4), plus `driver-parity.test.ts`.
2. **Timestamps and the server's time zone.** Neon runs in UTC. A `timestamptz` read back must be the same instant on both drivers, and `date` columns must come back as `YYYY-MM-DD` strings, never shifted a day. Pinned in `driver-parity.test.ts` (Task 4).
3. **Deferred constraint triggers through a pooled connection.** An unbalanced journal entry must still be rejected at commit on the hosted driver. Pinned in `driver-parity.test.ts` (Task 4).
4. **Two deploys migrating at once.** The second must wait, then find nothing to do, never applying a migration twice. Pinned in `migrate.test.ts` (Task 3).
5. **`set local books.bypass_lock` leaking to the next pooled request.** It must be gone after the transaction. Pinned in `driver-parity.test.ts` (Task 4).

---

### Task 1: The GitHub repo becomes the place of record, with CI

**Files:**
- Modify: `CLAUDE.md` (hard rules, commits, commands sections)
- Create: `.github/workflows/ci.yml`
- Create: `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` and this plan. Both come from the CodeVault branch `docs/hosted-design`, which is already pushed to GitHub as the docs PR.

**Interfaces:**
- Produces: a CI workflow named `ci` with jobs `check` (lint + typecheck + tests) and, from Task 4, `core-pg`.

- [ ] **Step 1: Clone the repo to its own folder (owner confirms the path).** The default is `~/Documents/maslow-books`.

Run: `git clone https://github.com/letsgomaslow/maslow-books.git ~/Documents/maslow-books && cd ~/Documents/maslow-books && npm ci`
Expected: install succeeds. `git log -1 --format=%h` shows the merged docs PR.

- [ ] **Step 2: Update `CLAUDE.md`.** Change only these rules; keep every other rule word for word.
  - "There is no git remote" becomes: the place of record is `github.com/letsgomaslow/maslow-books` (private). Work happens on feature branches in worktrees of this clone and merges by pull request into `main`, still only with the owner's OK. The CodeVault copy is frozen and read-only.
  - The main-checkout rule now names this clone. It stays on `main`, because the owner runs `npm start` there once they move their app over (see Step 5).
  - Add: "Vercel deploys `main` (from H3). Never put `.data/`, `.env*` or real exports in a PR."
  - Remove the CodeVault-specific lint note about nested worktrees, unless it still applies in the clone.

- [ ] **Step 3: Write `.github/workflows/ci.yml`.**
  - Trigger: `pull_request` and `push` to `main`.
  - Runner: `ubuntu-latest`, Node 24.
  - Steps: `npm ci`; `npx biome check packages apps scripts biome.json package.json`; `npm run typecheck`; `npm test`.
  - Set `TZ=America/Los_Angeles` for the ui workspace, which the ui `test` script already does.
  - No secrets in this job.

- [ ] **Step 4: Push a branch and open a PR.** Run: `git checkout -b chore/ci-and-record && git add CLAUDE.md .github/workflows/ci.yml && git commit` (message `chore(repo): make GitHub the place of record and add CI`), then `git push -u origin chore/ci-and-record && gh pr create --fill`.
Expected: the `ci / check` job passes on the PR. Typical counts: core 1381 (+1 skipped), ui 1101, local 431. If a timing test fails, re-run it on its own before treating it as real (repo rule R10/R11). The owner merges.

- [ ] **Step 5: Owner step, after the Mercury Books cutover (not before 2026-12-31).** Move the owner's local app to the clone:
  1. Stop the app by its PID.
  2. Copy `.data` into the clone (`cp -R`). Do not move it.
  3. Run `npm start` in the clone and check that the books open and the totals match.
  4. Only then retire the CodeVault copy.

  This step is the owner's to run; agents never copy `.data`.

### Task 2: `BooksDb` becomes driver-generic (no behaviour change)

**Files:**
- Modify: `packages/books-core/src/db/client.ts` (type `BooksDb`, `openDatabase`, `closeDatabase`)
- Create: `packages/books-core/src/db/types.ts`
- Test: `packages/books-core/test/db.test.ts` (add one test)

**Interfaces:**
- Produces:
  - `src/db/types.ts`:
    ```ts
    export interface BooksQueryResultHKT extends PgQueryResultHKT { type: { rows: this["row"][]; rowCount?: number | null } }
    export type BooksDb = PgDatabase<BooksQueryResultHKT, typeof schema>;
    ```
    `PgDatabase` and `PgQueryResultHKT` come from `drizzle-orm/pg-core`. `client.ts` re-exports `BooksDb` so the 100+ importers don't change.
  - `registerCloser(db: BooksDb, close: () => Promise<void>): void` and `closeDatabase(db: BooksDb): Promise<void>`, which calls the registered closer exactly once. Keep the closers in a module-level `WeakMap`.
- Consumes: nothing new.

- [ ] **Step 1: Write the failing test** in `db.test.ts`:
```ts
it("closeDatabase closes through the registered closer, once", async () => {
  const db = await openDatabase();
  await closeDatabase(db);
  await expect(db.execute(sql`select 1`)).rejects.toThrow();
  await expect(closeDatabase(db)).resolves.toBeUndefined(); // second close is a no-op
});
```
- [ ] **Step 2: Run it and check it fails.** Run: `cd packages/books-core && npx vitest run test/db.test.ts -t "registered closer"`. Expected: FAIL. Today the second `closeDatabase` throws, because PGlite is already closed.
- [ ] **Step 3: Implement.**
  - Add `types.ts`.
  - In `openDatabase`, build the drizzle instance as today, then return it as `BooksDb` through one documented cast. The cast is sound because both drivers return `{ rows }`.
  - Register `client.close` with `registerCloser`.
  - Make `closeDatabase` look up the closer, delete it, and await it.
  - Replace every `db.$client` use outside tests with `closeDatabase`.
- [ ] **Step 4: Run the full checks.** Run: `npm run typecheck && npm test -w @maslow/books-core`. Expected: typecheck clean; core 1382 passed (+1 skipped). Any `.rows` typing error means a call site relied on PGlite-only result fields. Fix the call site, never the HKT.
- [ ] **Step 5: Commit.** Run `git add packages/books-core/src/db/types.ts packages/books-core/src/db/client.ts packages/books-core/test/db.test.ts`, then commit with message `refactor(core): type BooksDb over any Postgres driver`.

### Task 3: `openPostgres()` and deploy-time migrations

**Files:**
- Create: `packages/books-core/src/db/postgres.ts`
- Create: `packages/books-core/scripts/migrate.ts` (CLI: `node scripts/migrate.ts`, reads `DATABASE_URL`)
- Modify: `packages/books-core/package.json`. Dependencies gain `pg` and `@types/pg`; devDependencies gain `@electric-sql/pglite-socket`; scripts gain `"db:migrate": "node scripts/migrate.ts"`.
- Modify: `packages/books-core/src/index.ts` (export `openPostgres`, `migratePostgres`)
- Create: `packages/books-core/test/pg-server.ts` (test helper)
- Test: `packages/books-core/test/migrate.test.ts`

**Interfaces:**
- Produces:
  - `openPostgres(opts: { url: string; max?: number }): Promise<BooksDb>`. A node-postgres `Pool` (`max` defaults to 5) wrapped by `drizzle-orm/node-postgres` with `{ schema }`. Registers `pool.end()` as its closer. **Does not migrate.**
  - `migratePostgres(opts: { url: string; migrationsFolder?: string; log?: (line: string) => void }): Promise<{ applied: string[] }>`:
    1. Takes one connection.
    2. `select pg_advisory_lock(727274)`; the constant is named `MIGRATE_LOCK_KEY`.
    3. Computes pending tags with the same rule as `pendingMigrations`.
    4. Runs drizzle's `migrate` from `drizzle-orm/node-postgres/migrator`.
    5. Unlocks in `finally` and returns the tags it applied.

    Make `pendingMigrations` take a minimal `{ query<T>(sql: string): Promise<{ rows: T[] }> }` instead of `PGlite`. Both clients satisfy that.
  - Test helper `startPgServer(): Promise<{ url: string; stop(): Promise<void> }>`. A fresh in-memory PGlite served by `PGLiteSocketServer` on `127.0.0.1` and a free port (port 0, then read it back). Never 5180.

- [ ] **Step 1: Write the failing tests** in `migrate.test.ts`:
```ts
it("applies all 33 migrations to an empty database, then nothing", async () => {
  const { url, stop } = await startPgServer();
  try {
    expect((await migratePostgres({ url, log: () => {} })).applied).toHaveLength(33);
    expect((await migratePostgres({ url, log: () => {} })).applied).toEqual([]);
  } finally { await stop(); }
});
it("two concurrent migrations apply each migration once", async () => {
  const { url, stop } = await startPgServer();
  try {
    const [a, b] = await Promise.all([migratePostgres({ url, log: () => {} }), migratePostgres({ url, log: () => {} })]);
    expect([...a.applied, ...b.applied]).toHaveLength(33);
  } finally { await stop(); }
});
it("openPostgres reads and writes after migration", async () => {
  const { url, stop } = await startPgServer();
  try {
    await migratePostgres({ url, log: () => {} });
    const db = await openPostgres({ url });
    const { companyId } = await seedBasicCompany(db);
    expect(typeof companyId).toBe("string");
    await closeDatabase(db);
  } finally { await stop(); }
});
```
If PGlite's socket server accepts only one connection at a time, the concurrency test still has to prove "each migration once": run it with `max: 1` pools and serialized connections, and say so in a comment.

- [ ] **Step 2: Run them and check they fail.** Run: `npx vitest run test/migrate.test.ts`. Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 3: Implement `postgres.ts`, `scripts/migrate.ts` and `test/pg-server.ts`** per the interfaces above.
  - `scripts/migrate.ts` exits with code 1 and prints a plain message when `DATABASE_URL` is missing.
  - It never prints the URL, because the URL contains a password.
- [ ] **Step 4: Run them and check they pass.** Run: `npx vitest run test/migrate.test.ts test/db-backup.test.ts`. Expected: PASS. `db-backup` still passes, which shows `pendingMigrations` works for PGlite too.
- [ ] **Step 5: Commit.** Run `git add` on the files listed above, then commit with message `feat(core): open and migrate a hosted Postgres database`.

### Task 4: The whole core suite runs on the hosted driver

**Files:**
- Modify: `packages/books-core/test/helpers.ts` (`newTestDb`)
- Modify: `packages/books-core/package.json` (script `"test:pg": "BOOKS_TEST_DRIVER=pg vitest run"`)
- Create: `packages/books-core/test/driver-parity.test.ts`
- Modify: `.github/workflows/ci.yml` (add job `core-pg`: `npm ci && npm run test:pg -w @maslow/books-core`)
- Modify: whichever `src/` files the pg run shows depend on PGlite-specific result types. Each fix is a minimal conversion at the read site, e.g. `BigInt(row.amount_cents)` / `Number(row.n)`, with its failing test named in the commit.

**Interfaces:**
- Consumes: `startPgServer`, `migratePostgres`, `openPostgres` (Task 3); `closeDatabase` (Task 2).
- Produces: `newTestDb(): Promise<BooksDb>` picks its driver from the environment:
  - unset: PGlite in memory, as today;
  - `BOOKS_TEST_DRIVER=pg`: its own `startPgServer()`, then `migratePostgres`, then `openPostgres`. The server stop is chained into the registered closer.
  - `BOOKS_TEST_DATABASE_URL` set (Task 5): a fresh database `books_test_<random>` is created on that server and dropped on close.

- [ ] **Step 1: Write `driver-parity.test.ts`.** It runs on whichever driver `newTestDb` picks, and has these tests:
  - `"int8 sums come back exact"`: post entries for 9_007_199_254_740_993 cents across lines. The trial-balance total equals `9007199254740993n`.
  - `"timestamptz round-trips the same instant; date columns stay YYYY-MM-DD"`: after `set time zone 'Pacific/Kiritimati'` inside the test's transaction, a `bank_transactions.date` of `2026-12-31` still reads `"2026-12-31"`.
  - `"an unbalanced entry is rejected at commit"`: `postEntry` with debit 100 and credit 99 rejects with the balance-trigger error.
  - `"set local bypass does not leak"`: run `demo/reset` (which uses `set local books.bypass_lock`). Then, on the next query, `current_setting('books.bypass_lock', true)` is `''` or null.
- [ ] **Step 2: Run it on both drivers.** Run: `npx vitest run test/driver-parity.test.ts && BOOKS_TEST_DRIVER=pg npx vitest run test/driver-parity.test.ts`. Expected: PGlite passes. Record which pg cases fail.
- [ ] **Step 3: Switch `newTestDb` to the environment-chosen driver**, then run the whole suite through pg: `npm run test:pg -w @maslow/books-core 2>&1 | tail -40`. Write down every failing file and its first error.
- [ ] **Step 4: Fix each pg failure at its read site, one commit per root cause.**
  - Each fix must keep the PGlite run green.
  - Never weaken an assertion.
  - Never add a driver check inside `src/`. Convert types where the rows are read.
  - If one root cause covers more than ~10 sites, stop and report it rather than patching them all. It may belong in the HKT or in a shared row-reading helper.
- [ ] **Step 5: Run both suites.** Run: `npm test -w @maslow/books-core && npm run test:pg -w @maslow/books-core`. Expected: both show the same counts (1381 + new tests, 1 skipped); timing re-runs per R10/R11.
- [ ] **Step 6: Add the `core-pg` CI job, then commit.** Run `git add` on the test, helper, workflow and fixed `src` files, then commit with message `test(core): run the core suite through the hosted Postgres driver`.

### Task 5: Neon spike (owner-gated)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-neon-spike.md` (results only, no secrets)

**Interfaces:**
- Consumes: `BOOKS_TEST_DATABASE_URL` support in `newTestDb` (Task 4).

- [ ] **Step 1: Owner step.**
  1. Create a Neon project in `aws-us-east-1` (Free plan is fine for the spike), with a branch named `spike`.
  2. Put its **pooled** connection string in the agent's shell environment as `BOOKS_TEST_DATABASE_URL`, never in a file in the repo.
  3. Agents never create accounts or handle the password.
- [ ] **Step 2: Run the core suite against Neon.** Run: `BOOKS_TEST_DATABASE_URL=… npm run test:pg -w @maslow/books-core -- --maxWorkers=2`. Expected: same counts as Task 4. If not, write down each new failure in the spike doc; each becomes a Task 4-style fix.
- [ ] **Step 3: Try the pooled vs. direct connection strings and record what you find.**
  - Pooled (PgBouncer in transaction mode) must pass all four `driver-parity` tests.
  - `migratePostgres` uses a session advisory lock, so the doc must state that `db:migrate` runs on the **direct** (unpooled) URL. H3 will wire Vercel's deploy step to that URL.
- [ ] **Step 4: Write the spike doc and commit it.** The doc records:
  - pass/fail counts on pooled and direct;
  - the time the run took;
  - the rule "`db:migrate` uses the direct URL; the app uses the pooled URL";
  - a go/no-go for `node-postgres` vs. the `neon-serverless` Pool (go with `node-postgres` unless it failed somewhere).

  Commit with message `docs(spike): Neon results for the hosted driver`.

### Task 6: Outcome doc

**Files:**
- Create: `docs/superpowers/plans/2026-12-01-hosted-h1-postgres-foundation-outcome.md`

- [ ] **Step 1: Write the outcome doc** in the repo's usual outcome-doc form. Include:
  - what merged;
  - each Task 4 root cause and its fix;
  - the Neon spike verdict;
  - the backlog for H2;
  - how to check this work: `npm test`, `npm run test:pg`, and the opt-in Neon run.
- [ ] **Step 2: Commit and open the PR.** Commit with message `docs(hosted): H1 outcome`, then open the PR for H1. Merging waits for the owner's OK.
