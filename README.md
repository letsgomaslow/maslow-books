# Maslow Books (local)

A local double-entry bookkeeping engine that replaces Mercury Books. `packages/books-core` holds the ledger
(Postgres via PGlite + Drizzle, money as `bigint` cents), the Mercury Books export importer, the reports
(P&L, balance sheet, cash-flow analysis, trial balance), cleanup-task detectors and a `books` CLI.

Two companies live in one database: the **Mercury mirror** (read-only, replaced on each export refresh, used
for to-the-cent parity with Mercury's reports) and the **working books** (imported once, closed through
2025-12-31, then edited here).

Design: `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md`.

## Setup

Requires Node 24.2 or newer.

```sh
npm install
npm test             # vitest (books-core)
npm run typecheck    # tsc
npm run lint         # biome check (lint + format check); `npm run format` rewrites formatting
npm run e2e          # Playwright browser tests (headless Chromium) over the built app
```

## Run the app

```sh
npm run dev          # development: API on 127.0.0.1:5180, Vite client with hot reload on localhost:5173
npm start            # production build: builds the client, then serves app and API at http://127.0.0.1:5180
```

- The app listens on 127.0.0.1 only, at `http://127.0.0.1:5180` (`BOOKS_PORT` changes the port, `BOOKS_DATA_DIR`
  the data folder).
- First time: import your export with `books import --mode mirror|working` (see [CLI](#cli)), once per mode.
- Stop the app before running CLI imports (one process per data folder): the running app holds the data folder's
  lock, so an import started alongside it fails with "database in use".
- `npm run e2e` runs the browser tests. Each test imports the synthetic mini fixture into its own temp data
  folder and starts the production server on its own port (5199 and up); your `.data/` is never touched. The first
  run on a machine may need `npx playwright install chromium` (in `apps/books-local`).

## CLI

```sh
npm run books -w packages/books-core -- parity --export <export-dir>
npm run books -w packages/books-core -- import --mode mirror|working --export <export-dir> [--data-dir <dir>]
npm run books -w packages/books-core -- tasks [--as-of YYYY-MM-DD] [--data-dir <dir>]
npm run books -w packages/books-core -- changes --export <export-dir> [--data-dir <dir>]
```

- `parity` imports the export into a throwaway in-memory mirror and compares every report cell with
  Mercury's; it exits 1 on any mismatch.
- `import --mode mirror` replaces the stored mirror with the export. `import --mode working` loads the
  working books once; a later run must change nothing, or it fails and writes nothing.
- `tasks` lists the working books' cleanup tasks.
- `changes` compares the working books' imported 2026 entries with the export and lists, one line each, the
  entries Mercury recategorized, the ones you edited here that Mercury also changed, and the ones missing from
  the export; then the counts (`<n> changes`) and how many export entries the working books don't hold. It only
  reads. A working import that Mercury's changes would refuse prints the same report after its error line.

Real-data parity test (skipped unless the variable is set):

```sh
BOOKS_EXPORT_DIR=<export-dir> npm test -w packages/books-core -- parity.real
```

## Dec 28 refresh

The final Mercury Books refresh. Later exports load only into the mirror; the working books are never
overwritten. Run from `maslow-books/`, in this order:

1. Stop the app (one process per data folder).
2. Back up `.data/books.db`: copy the whole folder, e.g. `cp -R .data/books.db .data/books.db.backup-2026-12-28`.
3. Run the export into a new folder: `node --env-file=.env.local scripts/mercury-books-export/export.ts` (it writes
   `.data/mercury-books-export/<today>/`), then read that folder's `verify-report.md`.
4. `npm run books -w packages/books-core -- changes --export <new>` and keep the output for the owner: what
   Mercury recategorized in 2026 that the working books don't follow.
5. `npm run books -w packages/books-core -- import --mode mirror --export <new>`.
6. `npm run books -w packages/books-core -- parity --export <new>`: 0 mismatches expected.
7. Keep the Mercury API token: do **not** delete or revoke it in Mercury. Plan 3's daily banking sync reuses this
   Read Only token from the app's Keychain storage. Delete `maslow-books/.env.local` only once the token has been
   moved into the app; until Plan 3 ships that storage, keep `.env.local` until the token is moved into the app.

`<new>` is the folder step 3 wrote. Running step 5 before step 4 loses nothing: the report compares against the
working books, not the mirror.

## Data

The database defaults to `.data/books.db` and exports live under `.data/mercury-books-export/`. `.data/` holds
real financial data and is git-ignored; never commit anything from it, and keep test fixtures synthetic.

One process at a time per data directory: opening a database takes a lock file (`.books.lock`) in it, and a
second process gets a "database in use" error (naming the holder's pid) until the first one closes. A lock
left by a process that has exited is taken over; a lock file with no readable pid is treated as held. If no
books process is running and the error persists, delete `<data dir>/.books.lock` by hand.
