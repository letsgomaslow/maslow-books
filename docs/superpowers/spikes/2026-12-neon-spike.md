# Neon spike: the core suite on a real hosted Postgres

**Run:** 2026-12-02 and 2026-12-03, from a Mac, against a test branch (`spike`) of a Neon project in `aws-us-east-1`.
The project enforces a 1,024 MB size limit.
**Verdict:** the engine works on Neon through `node-postgres`. No engine code changed for it. Three problems came up, all
in the test setup or its time limits.

## Results

The suite ran with `test:pg` and two workers. "Template fix" and "cleanup fix" are described below.

| Run | Code | Passed | Failed | Skipped | Time |
|---|---|---|---|---|---|
| 1, full suite | before any fix | 447 | 615 | 334 | 1,481 s |
| 2, full suite | template fix | not recorded | not recorded | not recorded | not recorded |
| 3 | not a Neon run: the connection strings came back empty and the suite ran locally | – | – | – | – |
| 4, full suite | template fix | 451 | 611 | 334 | 815 s |
| **5, full suite** | **template and cleanup fixes (`cd49807`)** | **1,396** | **1** | **1** | **3,355 s** |
| 6, `demo.test.ts` only | longer demo time limit (`769f456`) | 11 | 0 | 0 | 804 s |

Run 5's failure was a 180-second time limit in `demo.test.ts`; that test passes in run 6 in 308 s. The full suite was not
run again after `769f456`, which changes only that limit and some comments. The one skipped test needs a real Mercury
export.

Run 5 includes the checks that only a real server can give:

- two migrations started at the same time record each migration once (the advisory lock holds);
- int8 totals past 2^53 come back exact, and dates stay `YYYY-MM-DD`;
- an unbalanced entry is refused at commit;
- `set local books.bypass_lock` does not leak into the next transaction on the same pooled connection.

## What went wrong, and the fixes

1. **`55006: source database "books_test_template" is being accessed by other users`.** Each test database is a copy of a
   migrated template, and Postgres won't copy a database that has a connection open. Nothing in our code connects to the
   template after it is migrated, so these are probably Neon's own sessions. That was not confirmed. Fix (`04731a7`): the
   template refuses new connections once it is built.
2. **`53100: project size limit (1024 MB) has been exceeded`.** An empty migrated database is about 9.4 MB, and about 29
   test files never closed theirs, so leftovers filled the project partway through. Fix (`cd49807`): a vitest setup file,
   `test/open-dbs.ts`, closes whatever a test leaves open.
3. **The demo time limit.** One demo build takes about 155 s from a laptop. Fix (`769f456`): 600 s on a real server.

**Correction:** the commit message of `04731a7` blames all 615 failures of run 1 on `55006`. Only one file's error was
looked at. Run 4 failed almost as many tests with that fix in place, so most of run 1 was probably the size limit.

## The pooled connection

- The app's path works over the **pooled** URL: every `newTestDb` database in run 5 was opened through it.
- Using the pooled URL in place of the **direct** one failed: all 4 `driver-parity` tests stopped at `55006` while copying
  the template, before any test body ran. The likely reason is that the pooler keeps its connection to the template open
  after the migration. So this says nothing new about the parity checks themselves, which pass in run 5.
- **The rule stays:** `db:migrate` uses the direct URL; the app uses the pooled URL.

## Driver

`node-postgres` is confirmed. `neon-serverless` was not evaluated. It is only needed if `node-postgres` fails on Vercel;
revisit in H3.

## For H3

The engine sends many small queries, so distance to the database matters. A demo build that takes about 155 s from a
laptop should be much faster from `iad1`, but that is not measured. Measure it before offering demo creation or large
imports as a single request, because Vercel limits how long a function runs.

## Running it again

In your own terminal, from `packages/books-core`, with `BOOKS_TEST_DATABASE_URL` (pooled) and
`BOOKS_TEST_DATABASE_URL_DIRECT` (direct) set for a **test branch**:

```sh
npm run test:pg -- --maxWorkers=2
```

- One run per branch at a time. The sweep deletes every `books_test_…` database on the branch.
- Check that both variables are non-empty first. If they are empty, the suite quietly runs on the local server instead.
- Allow about an hour from a laptop.
- `neonctl branches create` prints the connection string with its password. Run it in a window nobody else reads.
