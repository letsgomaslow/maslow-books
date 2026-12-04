# Maslow Books: guide for coding agents

Maslow Books is the owner's local, double-entry bookkeeping app. It replaces Mercury Books, which is free until
**2026-12-31** and then costs $35/month. It runs on the owner's Mac against their real books, so **safety rules come
first**. For the full history (every plan, wave and phase, with dates, merge commits and decisions), read
[`docs/project-history.md`](docs/project-history.md). For what the app does, read [`README.md`](README.md).

## Hard rules (never break these)

- **Never touch `.data/` or `.env`.** `.data/` holds the owner's real books (`.data/books.db`) and backups. Verify
  anything that needs real data **on a copy** (`cp -R .data $HOME/<task>-copy-data`, then `BOOKS_DATA_DIR=…`).
- **Never use port 5180.** It is the owner's running app. Use 5191 and up for walkthrough copies; e2e uses 5199 and up.
- **No real Mercury API and no real AI providers** in tests or checks. Tests use the mock Mercury and the fake
  provider. A live call needs the owner's explicit consent.
- **The main checkout (the clone at `~/Documents/maslow-books`) stays on `main`.** Work in a git worktree on a feature
  branch, at `../maslow-books-wt/<task>` next to the clone. Never leave the main checkout on a feature branch.
- **The place of record is `github.com/letsgomaslow/maslow-books` (private).** Work happens on feature branches in
  worktrees of the clone, and merges into `main` by pull request, still only with the owner's OK. The CodeVault copy
  (`/Users/kesh/Documents/CodeVault`) is frozen and read-only. Leave unrelated changes alone: the mode bit on
  `packages/books-core/src/cli.ts` (a side effect of `npm ci`) is not ours, so never `git add` it.
- **Vercel deploys `main` (from H3).** Never put `.data/`, `.env*` or real exports in a PR. Database URLs are read from
  environment variables only, never printed or committed.
- **Until the owner moves the app to the clone, the owner's running app is still the CodeVault copy.** The owner's
  cutover steps (not before 2026-12-31, after the Mercury Books cutover): stop the app by its PID, `cp -R` (not move)
  `.data` into the clone, run `npm start` there and check that the books open and the totals match, and only then
  retire the CodeVault copy. Agents never copy `.data`.
- **Stop processes by their PID only.** Never `pkill -f server/main.ts`; that can kill the owner's app.
- **Never point rsync at a worktree as its destination.** A reversed `--delete` emptied a worktree once.
- **Don't edit `packages/books-ui/src/theme/maslow/`** (the vendored Maslow brand tokens).
- **Never delete `.data/books.db/.books.lock` while a books process is alive.** If the app says the database is in
  use, the old process is often paused (Ctrl+Z, state `T` in `ps`); stop it gracefully instead.

## Commits

- Conventional Commits with explicit paths (`git add <paths>`, never `git add -A`), for example
  `fix(ui): say a paid next payment is paid`.
- Every commit message ends with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- Branch prefixes: `feature/`, `fix/`, `docs/`, `refactor/`.

## Layout

```
maslow-books/
  packages/books-core/   ledger engine: PGlite (Postgres) + Drizzle, money as bigint cents
    src/                 import, mercury, reports, tax, needs-you, reconcile, close, receipts, ai, demo, cli.ts …
    drizzle/             SQL migrations 0000–0032 (additive; the app backs up before applying)
  apps/books-local/      Express 5 API (server/) + Vite client (src/), Playwright e2e (e2e/)
  packages/books-ui/     React 19 + React Router 7 + TanStack Query screens, used by books-local
    src/components/shell/  Coach shell: CoachHeader, AreaNav pills, BottomTabs (<800px), nav.ts (BOOKS_NAV)
    src/components/coach/  Coach parts: Checklist, FigureTile, Fold, Panel, CtaCard, Term
    src/theme/             app.css (base), coach.css (Coach tokens + motion), per-area CSS, maslow/ (brand, don't edit)
    src/screens/           one folder per area: home, money, questions, taxes, settings, accountant, journal …
  design-lab/            design explorations: Aurora Glass, Coach, other directions, the clickable Coach preview
  docs/                  specs, plans, outcome docs, research, UX reviews, Mercury reverse-engineering
```

Two companies can share one database: the **Mercury mirror** (read-only, for to-the-cent parity with Mercury's
reports) and the **working books**. The demo business ("Riverbend Studio (Demo)") is built offline from synthetic
statements.

## Commands (run from the repo root)

```sh
npm install
npm test             # vitest in every workspace (core, ui with TZ=America/Los_Angeles, local)
npm run typecheck
npm run e2e          # Playwright; see the e2e note below
npm run test:pg -w @maslow/books-core     # the core suite again, through the hosted Postgres driver (CI runs it too)
npm run test:races -w @maslow/books-core  # two writers at once; needs a real Postgres, see below (CI runs it too)
npm run db:migrate -w @maslow/books-core  # deploy time only: migrates the database in DATABASE_URL_DIRECT
npm start            # owner only: builds, then serves http://127.0.0.1:5180 on real .data
```

- **CI:** `.circleci/config.yml` and `.github/workflows/ci.yml` run the same three jobs, `check`, `core-pg` and
  `core-races`; change both together. GitHub Actions can't start while the account has a billing lock, so go by the
  CircleCI results until then.
- **Race tests** (`packages/books-core/test/races.test.ts`) need `BOOKS_TEST_DATABASE_URL` and
  `BOOKS_TEST_DATABASE_URL_DIRECT` set to a throwaway Postgres 17. `npm test` skips them without one; `test:races` fails.
  One run per server at a time: each run drops every `books_test_` database it finds.
- **Writing a business's rows:** the transaction's first statement takes its lock (`lockCompany` or a loader built on it,
  `packages/books-core/src/ledger/company-state.ts`), before any read it depends on. `test/write-lock.test.ts` fails for
  one that doesn't; its `EXEMPT` list holds the exceptions and why.
- **A new API route** needs a rule, with a foreign case for every id it takes, in `ROUTE_RULES` or `HOSTED_ROUTE_RULES`,
  and a valid request in `apps/books-cloud/server/test/gate/cases.ts`. The gate there calls it as every role, as people
  from outside and with another business's ids, and fails without them. It can't see a new optional id field on a route
  that is there already: add the field to that route's request and its foreign case yourself.
- **Lint (CI runs the same command):**
  `npx biome check packages apps scripts biome.json package.json`. Plain `npm run lint` can also trip on other
  `biome.json` files nested under the repo, such as worktrees inside it; keep worktrees outside the clone.
- **One test file:** `cd packages/books-ui && npx vitest run test/taxes.test.tsx`.
- **e2e from a worktree fails** (`res.sendFile` refuses paths with a dot-folder like `.claude/`). Copy first, with the
  Bash sandbox off:

  ```sh
  rsync -a --delete --exclude .data --exclude .env --exclude '.env.*' $HOME/Documents/maslow-books-wt/<task>/ $HOME/<task>-e2e/
  ```

  Then `npm run e2e -- taxes.spec.ts` there. Delete the copy afterwards.
- **Machine load is high.** Timing tests can fail under load (see rulings R10/R11 in the Phase 2 outcome doc). A
  timeout failure counts only if it also fails when re-run alone.
- **Typical green counts (2026-12-03):** core 1419 (+22 skipped), ui 1101, local 435; e2e 127 (2026-11-30). The skipped
  tests are `packages/books-core/test/parity.real.test.ts`, which runs only when a real Mercury export directory is
  given, and the 20 race tests and the two-migrations-at-once test in `migrate.test.ts`, which need a real Postgres
  server.

## How work is done here

- **Process:** brainstorm, then a written spec (`docs/superpowers/specs/`), then a plan
  (`docs/superpowers/plans/`), then subagent-driven build (one implementer and one reviewer per task, a final
  whole-branch review), then an **outcome doc** (`…-outcome.md`) that records every ruling, the backlog and how to
  walk through it on a copy. The outcome docs are the record; read the latest ones before changing an area.
- **The owner walks through every change on a copy** (a copied `.data` on port 5191+) before saying "merge".
- **SDD ledgers** live outside the repo, in the session notes folder, and are deleted or kept per run.

## The UI today, and the older UI

- **Coach** (since 2026-11-30) is the only interface in the app. It has five areas: Home, Questions, Money, Taxes and
  Settings. Its audience is owners who don't want to do bookkeeping. Plain words come first, with the accounting
  name underneath.
- **Every screen from before Coach still exists.** Coach restyled and regrouped the same screens and web addresses. It
  did not delete features or change the engine. The dense accountant views (journal entries, general ledger, trial
  balance, fixes in a later month) live under **Money › For your accountant**.
- **The pre-Coach look** (sidebar navigation with groups, the Wave 2 words) is preserved in git at tag
  **`classic-ui-2026-11-28`** (commit dd4d809 in this repo). To see it: `git fetch --tags`,
  then `git worktree add $HOME/classic-ui classic-ui-2026-11-28`, install, and run it on a copy of the data on another port. A future "Classic / accountant view" would be a second
  shell over the same screens. It is parked; its record is
  `docs/superpowers/specs/2026-11-30-classic-view-parked.md`.

## Words and design rules

- Plain words for owners; the accounting term goes underneath or in a `?` glossary popover (`src/help/glossary.ts`).
  A retired-word guard test fails if old jargon comes back.
- Coach colours: navy and teal; amber for "Needs you"; pink only inside the Maslow logo. State is never shown by
  colour alone (mark + word).
- Motion uses the `--coach-*` tokens in `theme/coach.css` and respects reduced motion (one block covers all).
- The accountant's name (Settings › Your accountant) is used where the owner acts on it; reference and legal text
  stays generic (owner call, 2026-11-30).

## Open items (2026-11-30)

- **Before 2026-12-31:** run the real Mercury parity test with a fresh export (needs the owner's consent and export).
- **Owner decisions:** check in Safari; the Home cash chart's vertical scale; "Cash is growing" shown at zero net on
  Money but not on Home; whether to add `@axe-core/playwright`.
- **Wave 3, run without a terminal:** not started. Its session and worktree `infallible-raman-204f39` are idle.
- **Later:** a paper test with 5–8 owners before the letter and check-in engines; forecasts ("Ahead", "Check a
  purchase"); 2026 IRS catalogs once the forms publish; the outcome docs' backlogs.
