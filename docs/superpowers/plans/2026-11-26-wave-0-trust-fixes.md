# Wave 0: Trust fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop wrong numbers and false promises:
- a missing starting balance is caught, offered as a one-click fix, blocks the close and marks Year end "not ready";
- the daily Mercury sync really runs;
- "doesn't match your bank" counts only real mismatches;
- one CPA download, with readiness beside it;
- a stuck file can be discarded;
- the 404 page and the mirror in the picker go;
- the books are copied before any migration.

**Architecture:**
- One new engine module decides the starting-balance offer, `books-core/src/accounts/starting-balance.ts`. Every
  surface (import review, Reconciliation, close dialog) shows it, and the click goes through the existing
  `PUT /source-accounts/:id`.
- One new engine function counts bank matches, `bankMatch` in `books-core/src/reconcile/bank-match.ts`. Home,
  Reconciliation, the close checklist and Year end all use it, so their counts can't drift.
- Everything else edits existing files. No migration.

**Tech Stack:** Node ≥ 24.2, TypeScript strict, Drizzle over PGlite 0.5.17, Express, React + React Query, Vitest,
Playwright, Biome. No new dependency.

**Spec:** `docs/superpowers/specs/2026-11-26-wave-0-trust-fixes-design.md` (the "design"). §5 of the design holds every
user-visible string; the tests below quote it. Conventions follow `docs/superpowers/plans/2026-11-24-plan-5-mercury-parity.md`.

## Global Constraints

Hard project rules (verbatim, owner):
- no `any`;
- functions about 50 lines or fewer;
- no `new Date("YYYY-MM-DD")`;
- books-ui never imports books-core at runtime;
- every write audited and the mirror company refused (READ_ONLY_COMPANY);
- tests never touch `.data/` and never call real Mercury, Keychain or AI vendors;
- tokens, keys, TINs and EINs never appear in logs, audit rows, responses, errors or the client unless masked;
- the next migration number follows the latest in `packages/books-core/drizzle`: the latest is `0031`. **No task needs
  one.** If a builder finds one is needed, it is `0032`, it gets an upgrade test in `test/migrations.test.ts`, and the
  controller is told before it lands;
- existing design tokens, no restyle.

Carried from Plan 5:
- **Money:** bigint cents in TypeScript. JSON cents are integer strings in fields ending `Cents`.
- **Dates:** ISO strings with string date math; `localToday` (`packages/books-core/src/dates.ts`) is the one "today".
- **Locking:** `CLOSED_PERIOD` and the `TAXES_FILED` floor are never bypassed.
- **Contract:** every new or changed JSON shape is pinned in `apps/books-local/contract/api-contract.ts`
  (`Expect<Same<Served<typeof fn>, UiType>>`).
- **Errors:** every core error code is mapped in `apps/books-local/server/errors.ts`, by its code and never its
  inputs, and pinned in the contract. This wave adds no error class. A builder who adds one maps it and pins it in the
  same task.
- **Copy:** exactly the design's §5 strings; plain words; status always as text. The design's glossary words:
  "Starting balance", "Matches your statement", "Doesn't match your bank", "Waiting for your OK". "Lock"/"Unlock" appear
  only in the close and locked-offer copy this wave writes.
- **UI:**
  - every control is keyboard-operable and labelled;
  - dialogs trap focus, close on Esc and return focus;
  - one `h1` per screen;
  - a button that can't be pressed yet is `aria-disabled`, not natively disabled (Plan 5's Reconciliation pattern);
  - the mirror shows no write controls.
- **Commits:**
  - Conventional Commits, each ending with the line `Authored-By: Rakesh David <rakesh@maslow.ai>`;
  - stage explicit paths only, never `git add -A`; only `maslow-books/` paths;
  - work only in the Wave 0 worktree; never touch the owner's main checkout or `.data/`.
- **Checks before each commit:** `npm test -w <touched workspace>`, `npm run typecheck`, `npm run lint`. Also
  `npm run e2e -- <spec>` for each e2e spec the task names.
- **Real-data input classes** (the owner's books; each task names the ones it meets):
  - 18 Mercury-native source accounts, with openings from the Mercury export (possibly one shared opening entry);
  - closed through 2025-12-31;
  - Mercury statements, monthly for banks and mid-month cycles for the card; 181 statement months matched to the cent
    on 2026-11-26;
  - a mirror company;
  - the data folder `.data/books.db` beside `.data/files`.

## Review Focus

1. **A month off by a missing transaction must never offer the starting-balance fix.** Shifting the starting balance
   would break every month that matches today. The offer needs every statement period from its date on to share the
   same gap: two or more periods, or one statement file whose beginning balance already shows it.
   *Pinned in:* Task 4 `a single month off by a missing transaction offers no fix`.
2. **Cards are amounts owed.** The fix's amount is the current starting balance minus (books − statement) in statement
   terms. A card 250.00 short must read "Start Card at 250.00 owed", never a bank-signed −250.00.
   *Pinned in:* Task 4 `card: 250.00 more owed than the books offers 250.00 owed`.
3. **Shared opening entries from the Mercury export.**
   - An account whose starting balance is part of a multi-account opening entry must never be offered the fix or an
     editable starting balance. Replacing "its own" entry would double-count.
   - *Pinned in:* Task 4 `a shared opening entry offers no fix and shows shared`, and Task 5
     `a shared starting balance shows read-only`.
4. **A month with no statement never blocks the close or counts as a problem.** Most months have no statement until
   statements load.
   *Pinned in:* Task 8 `a month with no statement doesn't block closing`.
5. **Opening an up-to-date data folder must make no copy.** Otherwise every `npm start` fills the disk. A copy must
   never overwrite an earlier one.
   *Pinned in:* Task 1 `opening an up-to-date data dir makes no copy` and `a second copy in the same second gets -2`.

---

## Task order and independence

| Task | What | Depends on | Can run in parallel with |
|---|---|---|---|
| 1 | Copy the books before pending migrations (H4) | — | everything |
| 2 | 404 page; the mirror out of the picker (B1, B4) | — | everything |
| 3 | Mercury sync on by default; copy that's true (D2, A2) | — | everything |
| 4 | Starting balance: the offer, the view, the route, the button (A1 core) | — | 1–3, 10 |
| 5 | Edit account (D5) | 4 | 6, 7, 10 |
| 6 | Import review: continuity on every import, the fix offered (A1) | 4 | 5, 7, 10 |
| 7 | Bank match counts: engine, Home, Reconciliation (A3) | 4 | 5, 6, 10 |
| 8 | Close checklist: "Bank statements match" blocks; fixes in the dialog (D1) | 4, 7 | 9, 10 |
| 9 | Year end bank item, README, one CPA download (A1, A6) | 7 | 8, 10 |
| 10 | Discard a stuck file (D1, stuck file) | — | everything |

Parallel tasks still append to the same shared files, so expect additive merge conflicts in:
- `api-contract.ts`;
- books-ui `api/types.ts`, `api/importTypes.ts`, `client.ts`, `hooks.ts` and `keys.ts`;
- `books-core/src/index.ts`.

---

### Task 1: Copy the books before pending migrations (H4)

**Real data:** `.data/books.db` holds 4 years of books. An update that adds a migration must leave a copy that opens at
the old schema. No migration lands in this wave, so the owner's next start makes no copy.

**Files:**
- Create `packages/books-core/src/db/backup.ts`, `packages/books-core/test/db-backup.test.ts`.
- Modify `packages/books-core/src/db/client.ts` (`openDatabase`), `README.md` (a short "Copies before updates" note:
  where copies go, and how to restore one by stopping the app and putting the copy in the folder's place).

**Interfaces:**
- `pendingMigrations(client: PGlite, migrationsFolder: string): Promise<{ applied: number; pending: string[] }>`:
  - `pending` lists the tags of the journal entries (`meta/_journal.json`) whose `when` is later than
    `max(created_at)` in `drizzle.__drizzle_migrations`. That is the drizzle migrator's own rule;
  - `applied` is that table's row count, 0 when the table doesn't exist (`to_regclass`).
- `backupPath(dataDir: string, firstPendingTag: string, now: Date): string`:
  - returns `<dirname(dataDir)>/backups/<basename(dataDir)>-before-<tag>-<YYYY-MM-DD-HHMMSS>`, in local time from
    `now`;
  - when that path exists, it adds `-2`, `-3`… (the first free one).
- `copyDataDir(dataDir: string, to: string): void`: a recursive copy that skips `LOCK_FILE` and any `*.takeover` entry.
  It creates `backups/`.
- `openDatabase(opts: { dataDir?: string; migrationsFolder?: string; now?: () => Date; log?: (line: string) => void })`:
  - the defaults are the real folder, `() => new Date()` and `console.log`;
  - **with a `dataDir`:** open the raw client, then `pendingMigrations`. When `applied > 0` and `pending.length > 0`:
    close the raw client (the lock stays held: the release wrapper is installed only after this), copy, log
    `books: saved a copy of your books at <path> before updating them`, then reopen;
  - **if the copy throws:** close, release the lock, rethrow; nothing is migrated.

- [ ] **Step 1: Write the failing tests** in `db-backup.test.ts`. Each test uses a fresh `mkdtemp` folder, with the data
  dir `<tmp>/books.db`. An old-level folder is built the `migrationsUpTo(n)` way (`test/migrations.test.ts:20-31`):
  raw PGlite on the folder, migrated with a journal cut to the first `n` entries, one `companies` row inserted, closed.
  - `an existing data dir with a pending migration is copied before migrating`:
    - `log` is called once with `books: saved a copy of your books at ${tmp}/backups/books.db-before-<tag n+1>-2026-11-26-143000 before updating them`
      (`now` is local 2026-11-26 14:30:00);
    - the copy has no `.books.lock`;
    - raw PGlite on the copy has `n` rows in `drizzle.__drizzle_migrations` and the company row;
    - the opened database is fully migrated.
  - `opening an up-to-date data dir makes no copy`: open, close, open again → `log` never called, and no `backups/`.
  - `a new data dir makes no copy`.
  - `a second copy in the same second gets -2`: before opening an old-level folder, create the directory
    `<tmp>/backups/books.db-before-<tag n+1>-2026-11-26-143000` with a `marker.txt` in it. Open with the same `now` →
    the logged path ends `-143000-2`, and `marker.txt` is still the only file in the first directory.
  - `when the copy fails, nothing is migrated and the lock is released`:
    - a regular file sits at `<tmp>/backups`, so the copy fails;
    - `openDatabase` rejects;
    - raw PGlite still shows `n` applied;
    - `<dataDir>/.books.lock` is gone.
  - `the in-memory database makes no copy`.
- [ ] **Step 2:** `npm test -w packages/books-core -- db-backup` → FAIL (`backup.ts` missing).
- [ ] **Step 3:** Implement `backup.ts` and wire it into `openDatabase`. The date part comes from `localToday(now)`; the
  time from `now.getHours()` etc., zero-padded.
- [ ] **Step 4:** `npm test -w packages/books-core` (including `db.test.ts`: the lock tests are unchanged), typecheck,
  lint pass.
- [ ] **Step 5:** Commit `feat(core): copy the books before applying a pending migration` (stage the four files by path).

### Task 2: The 404 page and the mirror out of the business picker (B1, B4)

**Real data:** the owner's data has the mirror company. A browser that last chose the mirror has its id in
localStorage.

**Files:**
- Create `packages/books-ui/src/screens/NotFoundScreen.tsx`.
- Delete `packages/books-ui/src/screens/PlaceholderScreen.tsx`. Update its export in `packages/books-ui/src/index.ts` and
  the `*` route in `apps/books-local/src/routes.tsx`.
- Modify `packages/books-ui/src/components/shell/CompanySwitcher.tsx` (`listed`), `packages/books-ui/src/api/provider.tsx`
  (`pickCompany`).
- Tests: `packages/books-ui/test/shell.test.tsx` (line 128 expects a stored mirror to be picked; it changes),
  `test/company-switcher.test.tsx` ("mirror pair still works" changes), `apps/books-local/e2e/workflows.spec.ts`
  (test 7), `apps/books-local/e2e/demo.spec.ts` (test 6b expects 2 options).

**Interfaces:**
- `NotFoundScreen(): JSX.Element`: `PageHeader` with the title `We can't find that page`, the line
  `The link may be old, or the page may have moved.`, and a `Link` to `/` reading `Back to Home`.
- `listed(companies, demoMode, currentId: string)`: real working businesses by name, then demos. The mirror only when
  `currentId` is the mirror, so a select never shows a value it lacks.
- `pickCompany(companies, storedId, demoMode)`: a stored mirror is ignored when any non-demo working business exists.
  The mirror is picked only when it is the only non-demo business.

- [ ] **Step 1: Write the failing tests:**
  - shell: `an unknown path shows "We can't find that page" and Back to Home` (heading level 1; the link `href` is `/`;
    no text "not built yet");
  - shell `pickCompany`: `a stored mirror falls back to the working business`, and `the mirror alone is still picked`;
  - switcher: `the mirror is not offered` (options are the working businesses only; with one business the name shows as
    text and there's no combobox).
- [ ] **Step 2:** `npm test -w packages/books-ui -- shell company-switcher` → FAIL.
- [ ] **Step 3:** Implement. Then the e2e:
  - test 7 becomes `7. the Mercury mirror isn't offered in the business picker, and its writes are refused`:
    - Home shows `Working books` as text, with no Company combobox;
    - `page.request` finds the mirror in `GET /api/companies`, takes the first id from its `GET …/source-accounts`, and
      sends `PUT /api/companies/<mirror>/source-accounts/<that id>` with `{ name: "x" }` → 409, code
      `READ_ONLY_COMPANY`. The account must exist: an unknown id answers 404 before the read-only check;
  - demo 6b: before the demo opens there is no Company combobox (one real business). After "Exit demo mode", the
    header shows `Working books`.
- [ ] **Step 4:** books-ui tests, typecheck, lint; `npm run e2e -- workflows demo` pass.
- [ ] **Step 5:** Commit `fix(ui): a real 404 page; the Mercury mirror leaves the business picker`.

### Task 3: Mercury sync on by default, and copy that's true (D2, A2)

**Real data:** the owner's first restart after the merge syncs the real books on its own (D2 authorizes it). The mirror
and the demo are never synced (`syncCandidates` already excludes them).

**Files:**
- Modify `apps/books-local/server/mercury-scheduler.ts`, `apps/books-local/server/main.ts`, `README.md:143-144`.
- Modify books-ui `screens/settings/mercury/SyncStatus.tsx`, `screens/settings/mercury/TokenSteps.tsx:20`,
  `screens/onboarding/StepBringData.tsx:81`.
- Tests: `apps/books-local/server/test/mercury-scheduler.test.ts`; `server/test/main.test.ts` (add
  `BOOKS_MERCURY_SCHEDULER: "off"` to the spawned env); `apps/books-local/e2e/fixtures.ts` (comment only: "on by
  default; off here"); `packages/books-ui/test/mercury-settings.test.tsx`, `test/onboarding.test.tsx`.

**Interfaces:**
- `schedulerEnabled(env: NodeJS.ProcessEnv): boolean` is `env.BOOKS_MERCURY_SCHEDULER !== "off" && !env.VITEST`.
- The due rule, `DUE_MS = 20 * HOUR_MS`. A business is due when it has never synced OK or its `lastOkAt` is
  `DUE_MS` old or more. The start-up run uses the due rule (it replaces `runDue(true)`); the hourly check uses the same
  rule.
- `main.ts` logs `Mercury daily sync: on`, or `Mercury daily sync: off (BOOKS_MERCURY_SCHEDULER=off)`. The "Off unless…"
  comment goes.
- The copy is the design's §5 "A2/D2: sync copy", verbatim.

- [ ] **Step 1: Write the failing tests:**
  - `is on by default, off with BOOKS_MERCURY_SCHEDULER=off, never under Vitest`: `{}` → true; `off` → false;
    `{ VITEST: "true" }` → false.
  - `at start it runs only the businesses that are due: never synced yes, 19 h no, 21 h yes`.
  - `the hourly check runs a business 20 h after its last good sync: 19 h no, 21 h yes` (replaces the 23/25 h test).
  - The existing `runs each connected working business once at start (never the mirror)` keeps its businesses
    never-synced, so it still holds.
  - UI:
    - `Daily sync says "Syncs every day while Maslow Books is open."`;
    - the token steps text equals the design's string;
    - setup's Connect Mercury line equals the design's string.
- [ ] **Step 2:** `npm test -w apps/books-local -- mercury-scheduler` and `npm test -w packages/books-ui -- mercury-settings onboarding` → FAIL.
- [ ] **Step 3:** Implement. README: replace the "off by default" paragraph with the design's README sentence.
- [ ] **Step 4:** All books-local and books-ui tests, typecheck, lint pass. Run `npm run e2e -- mercury`: the fixture keeps
  it off.
- [ ] **Step 5:** Commit `feat(mercury): sync runs by default while the app is open; every "daily" promise says so`.

### Task 4: Starting balance: the offer, the view, the route, the button (A1 core)

**Real data:**
- The owner's 18 accounts carry openings from the Mercury export. Some may be one shared entry across accounts
  (`isOpeningBalance` entries loaded by `import/mercury-export/load.ts:493`).
- Openings dated before 2025-12-31 are locked.
- Card statements are amounts owed.

**Files:**
- Create `packages/books-core/src/accounts/starting-balance.ts`, `packages/books-core/test/starting-balance.test.ts`,
  `packages/books-ui/src/screens/accounts/StartingBalanceFixOffer.tsx`, `packages/books-ui/test/starting-balance-fix.test.tsx`.
- Modify:
  - `packages/books-core/src/accounts/source-accounts.ts` (`SourceAccountView.startingBalance`, in `selectViews` with one
    grouped query), `src/index.ts`;
  - `apps/books-local/server/routes/source-accounts.ts` (+ `server/test/source-accounts.test.ts`),
    `contract/api-contract.ts`;
  - books-ui `api/{types,client,hooks,keys}.ts`.

**Interfaces:**
- `SourceAccountView.startingBalance: { date: string; amountCents: Cents; shared: boolean } | null`:
  - built from the `isOpeningBalance` entries with a line on the account's ledger, in statement terms (bank: the debit;
    card or loan: minus it);
  - the earliest date, and the sum of those lines;
  - `shared` is true when any of those entries isn't the account's own two-line entry (`openingEntryIds`' rule).
- `interface StartingBalanceFix { sourceAccountId: string; accountName: string; accountClass: AccountClass; date: string; amountCents: Cents; currentCents: Cents | null; differenceCents: Cents; lockedThrough: string | null }`:
  - `differenceCents` is books minus statement, in statement terms;
  - `lockedThrough` is the close date when `date <= closeDate`, else null.
- `startingBalanceFix(db: DbOrTx, companyId: string, sourceAccountId: string, gap: { on: string; booksMinusStatementCents: Cents }, today?: string): Promise<StartingBalanceFix | null>`.
  This is the design §4 A1 rule.
  - **Null when:**
    - the gap is 0;
    - the account isn't a `reconcileAccounts` account;
    - `startingBalance.shared`;
    - any statement period of the account (`periodsBetween`, books start through `today`'s month) ending on or after
      `date` has a statement whose `differenceCents !== gap.booksMinusStatementCents`.
  - **`date`:** `startingBalance.date`, else `min(gap.on, dayBefore(first ledger line date))`.
  - **`amountCents`:** `(startingBalance?.amountCents ?? 0n) - gap.booksMinusStatementCents`.
- `constantGapFix(db: DbOrTx, companyId: string, sourceAccountId: string, today?: string): Promise<StartingBalanceFix | null>`:
  - it takes the account's statement periods. With **two or more**, all with the same non-zero difference `d`, it
    returns `startingBalanceFix(…, { on: dayBefore(first period's startDate), booksMinusStatementCents: d })`;
  - with **exactly one**, it does the same only when that period's statement is a posted file batch whose own
    `continuity` gap (books before its `periodStart` minus its `beginningCents`) equals `d`;
  - otherwise null.
- Route `GET /api/companies/:id/source-accounts/:accountId/starting-balance-fix` → `constantGapFix(...)`, JSON cents as
  strings, or `null`. An unknown account gives the existing 404.
- **books-ui:**
  - `SourceAccount.startingBalance: { date: IsoDate; amountCents: CentsString; shared: boolean } | null`;
  - `StartingBalanceFix` (strings) in `api/types.ts`;
  - `api.startingBalanceFix(c, accountId)`;
  - `useStartingBalanceFix(sourceAccountId: string | null)`, keyed under the `reconciliation` scope
    (`queryKeys.startingBalanceFix`), so `LEDGER_WRITE` and `RECONCILE_WRITE` refresh it;
  - `useUpdateSourceAccount` invalidates `[...ACCOUNT_WRITE, "imports"]`, so an open import review refreshes;
  - `StartingBalanceFixOffer({ fix, explain }: { fix: StartingBalanceFix; explain: boolean })`:
    - **the button:** `Start {account} at {amount}[ owed] on {date}`, or `Change {account}'s starting balance to {amount}[ owed]`;
    - **on press:** `PUT` `{ openingBalance: { date, amountCents } }`; then the toast `{account} now starts at {amount} on {date}.`;
    - **errors:** shown in an `ErrorAlert`;
    - **locked:** the design's locked text and no button;
    - **`explain`:** adds the "Every statement for {account} is off by the same {amount}…" line above.
  - Helpers `fixButtonText(fix): string` and `fixLockedText(fix): string`, exported for the screens' tests.
- **Contract:**
  - `Expect<Same<Served<typeof constantGapFix>, StartingBalanceFix | null>>`;
  - the existing `Same<Served<typeof listSourceAccounts>[number], SourceAccount>` now covers `startingBalance`.

- [ ] **Step 1: Write the failing tests** in `starting-balance.test.ts`. Use `starterBooks`, and `createSourceAccount`
  with or without `openingBalance`. Post statement files through the existing import helpers (`test/import-helpers.ts`).
  - `an account opened with a starting balance shows it`: `startingBalance` is
    `{ date: "2025-12-31", amountCents: 100000n, shared: false }`; with none, it is `null`.
  - `a first-import gap with no starting balance offers Start at the statement's beginning the day before`:
    `startingBalanceFix(…, { on: "2026-02-28", booksMinusStatementCents: -100000n })` →
    `{ date: "2026-02-28", amountCents: 100000n, currentCents: null, differenceCents: -100000n, lockedThrough: null }`.
  - `card: 250.00 more owed than the books offers 250.00 owed`: a creditCard account, gap `-25000n` → `amountCents: 25000n`.
  - `an existing starting balance is changed on its own date`: opened 900.00 on 2025-12-31, gap `-10000n` →
    `{ date: "2025-12-31", amountCents: 100000n, currentCents: 90000n }`.
  - `a single month off by a missing transaction offers no fix`:
    - Jan and Feb statement files are posted; Jan matches and Feb is short 7.50;
    - `constantGapFix` → `null`;
    - `startingBalanceFix` for the Feb gap → `null`.
  - `two statements off by the same amount offer the fix`: both off −1,000.00 → `amountCents` is the current plus 1,000.00.
  - `one posted statement file whose beginning shows the same gap offers the fix`.
  - `a shared opening entry offers no fix and shows shared`:
    - one `isOpeningBalance` entry, posted with `postEntry`, has lines on two accounts and 80100;
    - both views show `shared: true`;
    - `constantGapFix` → `null`.
  - `a fix dated inside locked months says lockedThrough`: closed through 2026-01-31, the opening 2025-12-31 →
    `lockedThrough: "2026-01-31"`.
  - `no gap, no fix`.
  - Server: `GET …/starting-balance-fix answers the fix with string cents, or null`; `an unknown account is 404`.
  - UI (`starting-balance-fix.test.tsx`):
    - `the offer reads "Start Checking at 1,000.00 on Feb 28, 2026" and one press sends the PUT`: the body equals
      `{ openingBalance: { date: "2026-02-28", amountCents: "100000" } }`, and the toast reads
      `Checking now starts at 1,000.00 on Feb 28, 2026.`;
    - `a card offer says owed`;
    - `an existing starting balance reads "Change Checking's starting balance to 1,000.00"`;
    - `a locked offer shows the unlock text and no button`;
    - `explain adds "Every statement for Checking is off by the same 1,000.00."`.
- [ ] **Step 2:** `npm test -w packages/books-core -- starting-balance` → FAIL (module missing).
- [ ] **Step 3:** Implement the core, then the route, the contract, the UI types, client, hook and component.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat: the starting-balance offer, computed in the engine, with its button`.

### Task 5: Edit account (D5)

**Real data:**
- Mercury-native accounts have no `kind`, so the type shows as the class.
- Openings are locked or shared.
- 18 rows, archived last.
- The mirror has no Edit.

**Files:**
- Create `packages/books-ui/src/screens/accounts/EditAccountForm.tsx`.
- Modify `packages/books-ui/src/screens/accounts/AccountsScreen.tsx` (an `Edit` button per row; a side panel),
  `packages/books-ui/test/accounts.test.tsx`.

**Interfaces:**
- Consumes `useUpdateSourceAccount()` (`{ id, input: SourceAccountUpdateInput }`) and `SourceAccount.startingBalance`
  (Task 4). The company's `closeDate` comes from `useCompany()`.
- `EditAccountForm({ account, onDone }: { account: SourceAccount; onDone: () => void })`:
  - sends only changed fields. Clearing both starting-balance fields sends `openingBalance: null`;
  - `Archive account` / `Unarchive account` sends `{ archived: true | false }` on its own and closes the panel;
  - validation reuses `AccountForm`'s rules: the name is 1–120 characters, last 4 is exactly 4 digits, and the amount
    and date come together. Factor `problemsOf` so both forms share it.
- The row's button is `Edit`, with `aria-label` `Edit {name}`. The panel title is `Edit account` and its subtitle the
  name.

- [ ] **Step 1: Write the failing tests** in `accounts.test.tsx`:
  - `Edit renames an account and sends only the name`: the PUT body equals `{ name: "Ops Checking" }`, and the toast is
    `Saved Ops Checking.`;
  - `editing last 4 to "12a4" shows "Enter exactly 4 digits" and sends nothing`;
  - `setting a starting balance sends it`: `{ openingBalance: { date: "2025-12-31", amountCents: "250000" } }`;
  - `clearing the starting balance sends openingBalance null`;
  - `a starting balance in locked months shows read-only` (the design's closed text, no amount field);
  - `a shared starting balance shows read-only` (the design's shared text);
  - `Archive account sends archived true`; for an archived account, `Unarchive account` sends `false`;
  - `the mirror shows no Edit`.
- [ ] **Step 2:** `npm test -w packages/books-ui -- accounts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** books-ui tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(ui): edit an account: name, institution, last 4, starting balance, archive`.

### Task 6: Import review: continuity on every import, the fix offered (A1)

**Real data:**
- a first statement into a new account with no starting balance;
- a card PDF (amounts owed);
- a statement starting before the books start;
- a later statement after a missed month (a real gap that isn't a starting balance).

**Files:**
- Modify:
  - `packages/books-core/src/import/gate.ts` (`continuity`), `src/import/review.ts` (`BatchReview.startingBalanceFix`);
  - `contract/api-contract.ts`;
  - books-ui `api/importTypes.ts`, `screens/imports/TieOutPanel.tsx`.
- Tests: `packages/books-core/test/import-gate.test.ts`; the review tests (grep `getBatchReview` in
  `packages/books-core/test`, and add these there); `packages/books-ui/test/imports.test.tsx` (its fixtures at lines
  103 and 293 use `continuity`).
- e2e: `apps/books-local/e2e/setup.ts` (`createBooks` takes `opening: {…} | null`; null creates both accounts with no
  `openingBalance`), `onboarding.spec.ts` (a new test 4; "✓ Ties out" at lines 49, 63, 116 →
  "✓ Matches your statement"), `ai-providers.spec.ts:25` (the same).

**Interfaces:**
- `Continuity { status: "connected" | "gap" | "unknown"; ledgerBalanceCents: Cents }`:
  - `"firstImport"` goes;
  - `unknown` when `periodStart` or `beginningCents` is null, or when the account has no ledger (today's path at
    `gate.ts:79` returns `firstImport` there; it must not become a 0.00 gap). Mercury sync batches carry no
    `beginningCents` (`mercury/sync-store.ts:140-155`), so they are `unknown`;
  - otherwise the ledger's balance before `periodStart` (0 with no lines) is compared with `beginningCents`.
  - The books-ui `Continuity` type matches it.
- `BatchReview.startingBalanceFix: StartingBalanceFix | null`. It is set only for a staged statement-file batch
  (`format !== "mercuryApi"`) whose continuity is `gap`. Seeding Mercury accounts is a non-goal. It comes from `startingBalanceFix(db, companyId, batch.sourceAccountId, { on: dayBefore(periodStart), booksMinusStatementCents: ledgerBalanceCents - beginningCents })`.
- The TieOutPanel copy is the design's §5 "A1: the import review":
  - `✓ Matches your statement`;
  - `Starts where your books leave off`;
  - the gap line with the `mb-report__warning` class;
  - `StartingBalanceFixOffer` (Task 4) with `explain={false}` when `editable && review.startingBalanceFix`, followed by
    `You can change it later under Accounts → Edit.`
- Contract: `Same<Served<typeof getBatchReview>, BatchReview>` (existing) covers both changes.

- [ ] **Step 1: Write the failing tests:**
  - Core:
    - `a first import into an account with no starting balance is a gap against 0.00`:
      `{ status: "gap", ledgerBalanceCents: 0n }` for a beginning of 1,000.00;
    - `a first import that starts at 0.00 connects`;
    - `no period start is unknown`;
    - `an account with no ledger is unknown`;
    - review: `a staged first import with no starting balance carries the fix` (`date` is the day before
      `periodStart`, `amountCents` the beginning); `a posted batch carries none`; `a connected import carries none`.
  - UI:
    - `a first-import gap shows "Your books show 0.00 on Feb 28; this statement starts at 1,000.00" and "Start Checking at 1,000.00 on Feb 28, 2026"`;
    - `pressing it PUTs the starting balance and refetches the review` (the second review answer is connected →
      `Starts where your books leave off`);
    - `a tied-out file reads "✓ Matches your statement"`;
    - `no offer on a posted batch or the mirror`.
  - e2e onboarding: `4. a first statement into an account with no starting balance: one press on "Start … at …" connects it`:
    - `createBooks(request, null)`;
    - upload the checking CSV;
    - the Tie-out region shows the gap line and the button; press it;
    - the region then reads `Starts where your books leave off`;
    - post, and the balance sheet shows the statement's ending balance for the account.
- [ ] **Step 2:** `npm test -w packages/books-core -- import-gate import` → FAIL.
- [ ] **Step 3:** Implement. Update the existing continuity test (`import-gate.test.ts:59-78`) to the new statuses.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint; `npm run e2e -- onboarding ai-providers` pass.
- [ ] **Step 5:** Commit `fix(import): check books against the statement on the first import too, and offer the starting balance`.

### Task 7: Bank match counts: engine, Home, Reconciliation (A3)

**Real data:**
- 18 accounts, archived last;
- card periods ending mid-month;
- most months with no statement until they load;
- the owner's 181 statement months all match, so Home reads `Doesn't match your bank 0`.

**Files:**
- Create `packages/books-core/src/reconcile/bank-match.ts`, `packages/books-core/test/bank-match.test.ts`.
- Modify:
  - `src/reconcile/reconcile.ts` (`ReconciliationAccount`, `listReconciliationAccounts`), `src/dashboard/metrics.ts`
    (attention), `src/index.ts`;
  - `apps/books-local/server/test/reconciliation.test.ts` (lines 47-50, 176-183), `contract/api-contract.ts`;
  - books-ui `api/types.ts`, `screens/home/HomeScreen.tsx`, `screens/reconciliation/{ReconciliationScreen.tsx,reconcileText.ts}`;
  - tests `home.test.tsx`, `reconciliation.test.tsx`;
  - `apps/books-local/e2e/workflows.spec.ts` (test 11 and its helpers at 340-353).
- `countUnreconciled` stays, used only by `close/checklist.ts`, until Task 8 deletes it.

**Interfaces:**
- `interface AccountBankMatch { sourceAccountId: string; name: string; mismatchedEnds: string[]; noStatementEnds: string[] }`.
- `interface BankMatch { mismatched: number; noStatement: number; accounts: AccountBankMatch[] }`. `accounts` lists only
  accounts with at least one end date, in `reconcileAccounts` order.
- `bankMatch(db: DbOrTx, companyId: string, window: { after: string | null; through: string }): Promise<BankMatch>`:
  - non-archived accounts; the periods ending after `after` and on or before `through` (`periodsBetween`);
  - **mismatched:** `statement !== null && differenceCents !== 0n`;
  - **no statement:** `status === "noStatement"`;
  - `ready`, `reconciled`, `nothingToReconcile`, and `stale` at zero count as neither.
- `Dashboard.attention`: `{ unreviewed; openTasks; uncategorizedCents; bankMismatch: number; noStatement: number }`
  (`unreconciled` goes), over the same window as today.
- `ReconciliationAccount`: `mismatchedOpen: number; noStatementOpen: number` replace `unreconciledOpen`.
- **UI:**
  - **Home:** the row `Doesn't match your bank` → `/reconciliation`, with the count. When `noStatement > 0`, below the
    list: `<p className="mb-muted">No statement yet for {n} month(s) · <Link to="/reconciliation">Add statements</Link></p>`.
    `unreconciledText` stays exported until Task 8 removes it;
  - **`STATUS_TEXT`:** `ready: "Matches your statement"`, `different: "Doesn't match your bank"`;
  - **`NoStatementsNote`:** first paragraph is the design's sentence;
  - **Reconciliation:** above the period view, for the selected account,
    `StartingBalanceFixOffer fix={…} explain` from `useStartingBalanceFix(account.sourceAccountId)`, on working books
    only.
- **Contract:** `Same<Served<typeof dashboardMetrics>["attention"], Dashboard["attention"]>` and
  `Same<Served<typeof listReconciliationAccounts>[number], ReconciliationAccount>` (existing pins, new shapes).

- [ ] **Step 1: Write the failing tests:**
  - Core (`bank-match.test.ts`; typed balances via `setTypedStatementBalance`, file statements via the import helpers):
    - `a period with a statement and a non-zero difference counts as doesn't match`;
    - `a month with no statement counts only as no statement`;
    - `a ready period counts as neither`;
    - `a stale period at zero counts as neither; with a difference it counts as doesn't match`;
    - `an idle $0 month counts as neither`;
    - `archived accounts are left out`;
    - `a card statement ending on the 14th is its own period`: a typed balance on 2026-03-14 that differs counts once,
      with `mismatchedEnds` `["2026-03-14"]`;
    - dashboard: `attention splits doesn't match from no statement`.
  - Server: `lists accounts with mismatchedOpen and noStatementOpen`; `the dashboard's attention carries bankMismatch and noStatement`.
  - UI:
    - home: `Home shows "Doesn't match your bank 1" linking to /reconciliation`;
      `the no-statement line shows "No statement yet for 3 months" only when there are some`;
      `the mirror shows neither`;
    - reconciliation: `ready reads "Matches your statement" and different "Doesn't match your bank"`;
      `an account off by the same amount every statement shows the explanation and the fix`.
  - e2e test 11 becomes
    `11. reconcile a month: a wrong statement balance shows on Home as doesn't match, the diff finder finds it, and the right one clears it`:
    - the helper reads Home's `Doesn't match your bank` count;
    - after typing 950.00 it is `before + 1`;
    - after typing 942.50 and marking it is `before`;
    - the rest of the test is unchanged.
- [ ] **Step 2:** `npm test -w packages/books-core -- bank-match dashboard` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint; `npm run e2e -- workflows` pass.
- [ ] **Step 5:** Commit `feat: count only real bank mismatches; months with no statement are a quiet line`.

### Task 8: Close checklist: "Bank statements match" blocks; fixes in the dialog (D1)

**Real data:**
- the owner closes November 2026 with every statement matching, so the close isn't blocked;
- months with no statement never block;
- a mismatch whose starting balance is locked: the dialog says how to unlock.

**Files:**
- Modify:
  - `packages/books-core/src/close/checklist.ts`, `src/reconcile/reconcile.ts` (delete `countUnreconciled` and its
    export);
  - `contract/api-contract.ts`;
  - books-ui `api/types.ts`, `screens/settings/CloseDialog.tsx`, `screens/home/HomeScreen.tsx` (delete
    `unreconciledText`).
- Tests: `packages/books-core/test/` (the close-checklist tests: grep `Accounts reconciled` and `unreconciled`),
  `packages/books-ui/test/settings.test.tsx`, `apps/books-local/e2e/workflows.spec.ts` (line 159-160: 5 items → 6,
  and its comment).

**Interfaces:**
- `ChecklistItem.key`: `"unreviewed" | "openTasks" | "uncategorized" | "clearing" | "bankMatch" | "noStatement"`.
  - `bankMatch` is labelled `Bank statements match`, blocks, and its count is `bankMatch(...).mismatched` over
    `{ after: current, through: date }`;
  - `noStatement` is labelled `Months with no statement`, never blocks, and its count is `.noStatement`.
  - Order: the four existing ones, then `bankMatch`, then `noStatement`.
- `CloseChecklist.startingBalanceFixes: StartingBalanceFix[]`. `closeChecklist` only (not `closeBooks`) computes
  `constantGapFix` for each account in `bankMatch(...).accounts` with `mismatchedEnds.length > 0`, keeping the
  non-null ones.
- **CloseDialog:**
  - **counts:** `bankMatch` reads `{n} month(s) don't match your bank` (0 → `0`); `noStatement` reads `{n} month(s)`;
  - **links:** `bankMatch` → `/reconciliation`, `Check against the bank`; `noStatement` → `/reconciliation`,
    `Add statements`;
  - **under `bankMatch`:** one `StartingBalanceFixOffer explain` per entry in `startingBalanceFixes`;
  - the dialog's doc comment drops "Accounts reconciled… never blocks".
- **Contract:** `Same<Served<typeof closeChecklist>["items"][number], ChecklistItem>` (existing) and
  `Same<Served<typeof closeChecklist>["startingBalanceFixes"][number], StartingBalanceFix>`.

- [ ] **Step 1: Write the failing tests:**
  - Core:
    - `a month with a statement that doesn't match blocks the close`: `closeBooks` throws `CLOSE_BLOCKED`, and the
      message names `Bank statements match`;
    - `a month with no statement doesn't block closing`: `canClose` is true, and `noStatement` has `count` 1,
      `ok: false`, `blocks: false`;
    - `a mismatch on or before the current close date doesn't block`;
    - `the checklist offers the starting-balance fix for an account off by the same amount every month`
      (`startingBalanceFixes` has one with the account's id);
    - `a one-month mismatch offers no fix`.
  - UI:
    - `"Bank statements match" fails with "2 months don't match your bank" and a "Check against the bank" link; Close books can't be pressed`;
    - `the fix inside the dialog PUTs the starting balance`;
    - `"Months with no statement 3 months · Doesn't block closing"`.
- [ ] **Step 2:** `npm test -w packages/books-core -- close` → FAIL.
- [ ] **Step 3:** Implement. Delete `countUnreconciled` and `unreconciledText`, and grep for both: no hits remain.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint; `npm run e2e -- workflows` pass. Workflow 5 closes 2026-01-31
  on the mini fixture, which has no statements, so it isn't blocked. Check this; don't assume it.
- [ ] **Step 5:** Commit `feat(close): a month whose statement doesn't match the bank blocks the close, with the starting-balance fix beside it`.

### Task 9: Year end bank item, README, one CPA download (A1, A6)

**Real data:**
- tax year 2025 (closed, all matching), so the item reads `✓`;
- 2026 in progress, with months with no statement through last month;
- receipts that may show full card numbers.

**Files:**
- Modify:
  - `packages/books-core/src/tax/year-end.ts`;
  - books-ui `api/types.ts`, `screens/taxes/{PackageDialog.tsx,YearEndScreen.tsx,TaxSummaryScreen.tsx}`;
  - `test/year-end-fixtures.ts`.
- Tests: `packages/books-core/test/year-end.test.ts`, `test/cpa-package.test.ts`, `packages/books-ui/test/{package-dialog,taxes,year-end}.test.tsx`,
  `apps/books-local/e2e/taxes.spec.ts:267` (the receipts checkbox becomes a radio choice).

**Interfaces:**
- `YearEndKey` gains `"bankMatch"`. The item comes after `clearing`:
  - **label:** `Bank accounts match statements through Dec 31`;
  - **ok:** no mismatch in `bankMatch(db, companyId, { after: "<y-1>-12-31", through: "<y>-12-31" })`;
  - **no-statement count:** the `noStatementEnds` that are on or before `min("<y>-12-31", last day of the month before today)`;
  - the detail and link are the design's §5 strings. Months are `Mon YYYY` via `formatLongDate`'s month and the year.
- The README needs no code change: `checklistLines` prints the item, and `ready` turns false.
- `PackageButton({ taxYear, ready, toDo }: { taxYear: number; ready: boolean; toDo: number })`. `ready: null` goes, and
  `toDo` is the count of failing items.
- `PackageDialog` gains the `ready` and `toDo` props:
  - the readiness line; the receipts radios `Leave receipts out` / `Include receipts`, with no default;
  - `Download` is `aria-disabled` until one is chosen;
  - the note is the design's string (`MASKED_TAX_IDS_NOTE` changes to it).
- TaxSummaryScreen: `<Link to={`/taxes/year-end?year=${data.taxYear}`}>Get the CPA package</Link>` in place of the
  button.

- [ ] **Step 1: Write the failing tests:**
  - Core:
    - `the bank item fails naming the account and months`: detail
      `Doesn't match your bank: Checking (Mar 2026)`; link `/reconciliation?account=<id>&year=2026`;
    - `the bank item passes with a no-statement note`: `Every 2026 statement matches your bank · No statement yet for 2 months`;
    - `the item sits after "Transfers clear to zero"`;
    - cpa-package: `the README prints the failing bank item and "not ready"`. It contains
      `✗ To do  Bank accounts match statements through Dec 31: Doesn't match your bank: Checking (Mar 2026)` and
      `Year-end checklist: not ready`.
  - UI:
    - `Download can't be pressed until a receipts choice is made`;
    - `"Leave receipts out" asks for includeReceipts=false`;
    - `the dialog says "Not ready: 2 checks still to do. The README inside says so too."`;
    - `Tax summary links "Get the CPA package" to Year end for its year and has no download button`;
    - `Year end lists "Bank accounts match statements through Dec 31"`.
- [ ] **Step 2:** `npm test -w packages/books-core -- year-end cpa-package` → FAIL.
- [ ] **Step 3:** Implement. Update the e2e taxes spec to pick `Include receipts` before Download.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint; `npm run e2e -- taxes` pass.
- [ ] **Step 5:** Commit `feat(tax): Year end checks the bank; the CPA package downloads from Year end only and asks about receipts`.

### Task 10: Discard a stuck file (D1, stuck file)

**Real data:**
- a CSV that isn't a statement (two columns, no dates) waits at column mapping;
- waiting PDF imports;
- Mercury sync batches waiting for the owner's OK keep their own review page and get no Discard here.

**Files:**
- Create `packages/books-ui/src/screens/imports/DiscardFileDialog.tsx`.
- Modify `screens/imports/{MappingStep.tsx,ReviewScreen.tsx,ImportHistory.tsx}`.
- Tests: `packages/books-ui/test/imports.test.tsx`, `test/accounts.test.tsx` (Import history lives in the Accounts
  panel).

**Interfaces:**
- Consumes `useDiscardImport()` (`POST /imports/:batchId/discard`, the existing `discardBatch`).
- `DiscardFileDialog({ batchId, fileName, onClose, onDiscarded }: { batchId: string; fileName: string; onClose: () => void; onDiscarded: () => void })`:
  - the title is `Discard {file}?`; the description, the design's sentence; the buttons, `Cancel` and `Discard`;
  - on success, the toast `Discarded {file}.`, then `onDiscarded()`.
- `MappingStep` gains `discard?: { fileName: string }`. When set, it shows the design's help line and a
  `Discard this file` button that opens the dialog; `onDiscarded` navigates to `/import`. ReviewScreen passes it only on
  the first reading (`needsMapping`), never in "Change columns".
- **ImportHistory:**
  - `staged` reads `Waiting for your OK` for every format;
  - a staged non-`mercuryApi` row shows the `Continue` link and a `Discard` button (`aria-label` `Discard {file}`);
  - a staged `mercuryApi` row keeps `Review and post`.
- ReviewScreen `STATUS_TEXT.staged` → `Waiting for your OK`.

- [ ] **Step 1: Write the failing tests:**
  - `the first column-mapping step offers "Discard this file" with the help line; confirming discards and returns to Import`:
    one POST to `…/discard`, the toast `Discarded bad.csv.`, and the route is `/import`;
  - `Change columns shows no Discard`;
  - `a waiting file import reads "Waiting for your OK" with Continue and Discard`;
  - `Discard asks first; Cancel discards nothing` (no POST);
  - `a waiting Mercury batch has no Discard`.
- [ ] **Step 2:** `npm test -w packages/books-ui -- imports accounts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** books-ui tests, typecheck, lint pass. Run `npm run e2e`; grep e2e for `In review` first: none today.
- [ ] **Step 5:** Commit `feat(import): discard a file stuck at column mapping or waiting in Import history`.

### Task 11: Payee groups and saved rules skip bank prefixes (A4, controller-added)

**Real data:**
- Mercury and bank descriptions that start with a bank prefix: `WIRE IN ACME CORP`, `WIRE OUT …`, `ACH DEBIT GUSTO`, `POS PURCHASE BLUE BOTTLE`, `DEPOSIT …`, `ONLINE TRANSFER …`, `CHECKCARD 1104 …`, `RECURRING PAYMENT …`, `CLIENT PAYMENT …`, `REFUND …`.
- Accented names: `Café Rouge`.
- Rules the owner already saved, whose `descriptionContains` keys were built the old way.

**Why:** today `payeeKey` (`packages/books-core/src/rules/suggest.ts`) takes the first two normalized words. So every incoming wire groups as `WIRE IN`, and "Save as a rule" stores `descriptionContains ["WIRE IN"]` (`import/edits.ts:297-299`). One tick then sends every future wire (revenue, a loan, an owner contribution) to one category. `normalizeDescription` also drops accented letters (`Caf Rouge`).

**Files:**
- Modify `packages/books-core/src/rules/suggest.ts`, `src/import/edits.ts`, and the rule matcher if it normalizes descriptions (find it: grep `descriptionContains`).
- Tests: `packages/books-core/test/` (the existing rules-suggest and import-edits tests).
- books-ui only if it shows the group key or a rule-saved message.

**Interfaces:**
- `BANK_PREFIX_WORDS` (exported set) holds at least: WIRE, IN, OUT, ACH, DEBIT, CREDIT, POS, PURCHASE, DEPOSIT, ONLINE, TRANSFER, CHECKCARD, CARD, RECURRING, PAYMENT, CLIENT, REFUND, MOBILE, EXTERNAL, INCOMING, OUTGOING, FROM, TO.
- `payeeKey(description)`:
  - fold diacritics first (`normalize("NFD")`, drop combining marks), so `Café` → `CAFE`;
  - skip **leading** words that are in `BANK_PREFIX_WORDS` or all digits;
  - then take the first two remaining words;
  - if nothing remains, fall back to today's key.
- **Do not change `normalizeDescription`.** It drives duplicate detection (`import/dedupe.ts`). Fold diacritics only in `payeeKey` and in the rule matcher's comparison, so an existing saved key like `CAF ROUGE` still matches.
- **Saving a rule** from a group whose key is made only of `BANK_PREFIX_WORDS` is skipped:
  - the group's rows are still categorized;
  - the result carries `ruleSkipped: "tooGeneral"`;
  - the UI says "Not saved as a rule: "{key}" would match too many different payments."
- Wire the new field through the contract if it is served.

- [ ] **Step 1: Write the failing tests:**
  - `payeeKey skips bank prefixes`: `WIRE IN ACME CORP 0412` → `ACME CORP`; `ACH DEBIT GUSTO PAYROLL` → `GUSTO PAYROLL`; `POS PURCHASE BLUE BOTTLE` → `BLUE BOTTLE`;
  - `payeeKey keeps accented letters`: `Café Rouge` → `CAFE ROUGE`;
  - `a description made only of prefixes falls back to the old key`;
  - `two different wires land in different groups`;
  - `saving a rule from a prefix-only key is skipped and says why, and the rows are still categorized`;
  - `an existing rule saved as CAF ROUGE still matches "Café Rouge"`;
  - `duplicate detection is unchanged` (an existing dedupe test still passes untouched).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All workspaces' tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `fix(rules): group payees and save rules past bank prefixes like WIRE IN`.

## Done when

- `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e` pass, with 25 e2e workflows (24 plus onboarding
  test 4).
- No `firstImport`, `countUnreconciled`, `unreconciledText`, `PlaceholderScreen` or `"✓ Ties out"` remains (grep).
- **Copy of the real data dir** (the controller; never `.data/` itself; read-only to Mercury, owner consent of
  2026-11-24 for GETs):
  - opening the copy makes no backup (no pending migration);
  - Home reads `Doesn't match your bank 0`;
  - the close checklist through 2026-11-30 has `✓ Bank statements match`;
  - Year end 2025 has `✓ Bank accounts match statements through Dec 31`;
  - Accounts → Edit shows each account's starting balance. Report how many are `shared` (figure-free);
  - started from the Wave 0 worktree's build with `BOOKS_DATA_DIR=<copy>/books.db`, `BOOKS_FILES_DIR=<copy>/files` and
    `BOOKS_PORT=5181` (the owner's live app holds 5180, and the default files folder is the real `.data/files`), the app
    logs `Mercury daily sync: on` and runs one sync, for the working business only.
- After merge, the owner's first `npm start` syncs on its own (D2). The controller tells the owner before the merge.
