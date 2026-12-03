# Hosted H2a: Server Identity and Tenancy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted API where a person only ever reaches the businesses they belong to, and only does what their role allows. Two people can work at the same time without damaging the books.

**Architecture:**
- Every write transaction first takes a lock on its business's row, so each business has one writer at a time on real Postgres, as it has today on PGlite.
- The route modules stay where they are and are shared. `createApp` gets options for the guard, the scope and which route groups to mount. Its defaults are today's local app.
- A new `apps/books-cloud` builds the hosted app from the same modules. It takes identity through a small interface, so every test runs with a fake identity and no Clerk account.
- Clerk comes last, as one implementation of that interface, after a spike on Vercel proves it.

**Tech Stack:** TypeScript (Node ≥ 24.2, type stripping), Express 5.3.0, Drizzle ORM 0.45.4, Postgres 17 (CI container), `@clerk/express` 2.1.102 (exact), Vitest 5, Biome, CircleCI and GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md`, sections 7 to 10. **Section 14 corrects parts of them and wins.**

**Appendices (part of this plan):**
- `2026-12-03-hosted-h2a-write-lock-audit.md` ("the lock audit"): all 138 write paths, each with its verdict and fix.
- `2026-12-03-hosted-h2a-route-rules.md` ("the route rules"): the role, group and expected answers for all 156 routes.

## H2 is three plans (decided 2026-12-03)

One plan would put a security boundary, a client rebuild and a ledger change into one review.

| Plan | Scope | Done when |
|---|---|---|
| **H2a (this plan)** | Write lock; actor and role on every request; membership; People API; hosted entry; tenancy gate; Clerk and Vercel spike; Clerk adapter and webhook | The gate and the race tests pass, and the local suites pass unchanged |
| H2b Hosted client and people | `apps/books-cloud` client with Clerk; sign-in, accept-invite and no-access screens; People and Invite screens; plain `/api` links fetched with the token; buttons hidden by role and by missing route group; names in History; time zone at onboarding (route and field); no AI settings requests | A two-user browser test with a fake identity, and the owner's walkthrough with Clerk development keys |
| H2c Accountant powers | Editing inside a closed month for owner and accountant; a record of it shown to the owner on Home, and of every time an accountant locks or unlocks a month (otherwise unlock, edit, lock again goes unseen); "return filed" proposed by the accountant and confirmed by the owner | The role × open / closed / filed matrix passes |

H3 needs H2a and can start beside H2b. H2c can wait until after H3 if no accountant is among the first testers. Until it ships, accountants have "Fix in a later month", lock and unlock.

## Decisions taken as defaults (the owner can change any of them)

| # | Question | Default in this plan |
|---|---|---|
| 1 | Invite-only, now that Clerk's allowlist costs money | Clerk's Invite-only mode, plus our own list of emails that may create a business. The owner adds to it with a command, then invites that address from the Invitations page in Clerk's dashboard, because Invite-only mode has no open sign-up |
| 2 | Which roles may do what the spec's table leaves out | Owner: business name, details, start date, Mercury connection. Accountant and up: tax mapping, tax settings, tax classification, "Fix in a later month", lock and unlock. Bookkeeper and up: categories, accounts, tags, rules, payees, invoices, receipts, reconciling |
| 3 | Who sees full tax IDs | Owner and accountant. The business's EIN is masked for others. Revealing a contractor's number stays audited |
| 4 | More than one owner per business | Allowed. Only an owner can add one. The last one can't be removed or demoted |
| 5 | Demo business in the hosted app | Not in H2a |
| 6 | Clerk Organizations | Keep them, as the spec says, if a new person can join through an organization invitation in Invite-only mode. Task 7 tests that. If it fails, use Clerk application invitations instead and leave `clerk_org_id` empty. Nobody is an admin inside Clerk, which replaces "owner = org:admin" in spec section 8: an admin could remove people through Clerk's own API |
| 7 | MFA. The owner chose optional MFA on Clerk's free plan, but in production that plan has none, even optional | H2a buys nothing. Suggested: Clerk Pro ($25/month, or $20 billed yearly) before the first friend's real books. The free alternative is Clerk's extra check when someone signs in with a password on a new device |

**Needed from the owner, but not before Task 7:** a Clerk account and a Vercel team (Task 7 lists the steps). **Needed before any friend's real data, not for this plan:** your decision on MFA (row 7), a domain, encrypted tax IDs, backups and the privacy policy.

## Global Constraints

- The local app's behaviour does not change: PGlite, no login, `loopbackOnly`, all 156 routes. Existing local tests pass with no assertion loosened.
- Never touch `.data/` or `.env*`. Never use port 5180. No real Mercury, AI or Clerk calls in tests.
- Agents never handle secrets: no Clerk, Vercel or Neon keys, tokens or connection strings are read, printed or written. The CI Postgres container uses `trust` authentication, so it has no password at all.
- No network, AI or secret-store call runs inside a transaction that holds the business lock. The two existing Keychain calls (`storeToken`, `removeMercuryToken`) are the only exception, until H3.
- Access comes only from an active `company_members` row. Clerk's organization and role grant nothing. Nobody is ever given `org:admin` in Clerk.
- Anything missing refuses: no role, no identity, no route marker, no allowed origins.
- Migrations are additive and generated with `npm run db:generate`. This plan adds exactly one, `0033`. It will run on the owner's real local books at their next start after updating.
- Money is `bigint` cents. No `any`. Functions under 50 lines when practical.
- `.circleci/config.yml` and `.github/workflows/ci.yml` change together.
- Commits: Conventional Commits, explicit `git add <paths>`, ending with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- Lint: `npx biome check packages apps scripts biome.json package.json`.

## Review Focus

1. **The same statement added twice** by a double click, a retry or two people. It must land once. The second person gets "This import isn't waiting for your OK". Pinned by `races.test.ts` "post twice" (Task 1).
2. **Someone removed while they have the app open.** Their next request must get the same 404 as a business that never existed, and so must a person who is in the Clerk organization but has no row. Pinned by the gate (Task 6).
3. **A viewer opening Home.** `GET /needs-you` and `GET /close/checklist` write rows, and must still work for a viewer. Pinned by the gate's viewer pass (Task 6).
4. **An invitation to `Pat@Example.com` accepted by `pat@example.com`, or accepted twice, or after it was withdrawn.** The first must bind, the second must change nothing, the third must not give access. Pinned by `members.test.ts` (Task 4) and the webhook tests (Task 8).
5. **A route added next month without a role.** The build must fail, and at run time the route must refuse. Pinned by `route-rules.test.ts` (Task 3).

**Not in this plan, so not a review finding:** the client (H2b); closed-month editing and proposals (H2c); file storage, secrets, cron, `localToday`'s time zone, the Vercel production setup and database lock timeouts (H3); Mercury and AI per business (H4); rate limiting (H3).

---

### Task 1: Business write lock, proven on a real Postgres

**Files:**
- Modify: `packages/books-core/src/ledger/company-state.ts`, `packages/books-core/src/mercury/errors.ts`, every call site in the lock audit's section 4, and the four deadlock sites in its section 5 (`categorize/categorize.ts` `writeEntry`, `mercury/sync.ts` `finish`, `mercury/sync-store.ts` `applyTransitions`, `demo/reset.ts` `resetDemo` with `openDemo` in `apps/books-local/server/routes/companies.ts`), and `import/mercury-export/load.ts` `companyCloseDate`
- Modify: `packages/books-core/package.json` (script `test:races`), `packages/books-core/vitest.config.ts`, `packages/books-core/test/helpers.ts`, `.circleci/config.yml`, `.github/workflows/ci.yml`, `CLAUDE.md` (commands)
- Create: `packages/books-core/test/races.test.ts`, `packages/books-core/test/races.ts`

**Interfaces:**
- Produces, in `company-state.ts`, as the lock audit's section 2 defines them:
  - `loadCompany(db: DbOrTx, companyId: string): Promise<CompanyState>`: no lock; an unknown id is now `NotFoundError`
  - `lockCompany(tx: Tx, companyId: string): Promise<CompanyState>`: `SELECT … FOR NO KEY UPDATE`
  - `assertWorking(state: CompanyState, companyId: string): void`
  - `loadWritableCompany(tx: Tx, companyId: string): Promise<CompanyState>`: locks
  - `assertWritableCompany(db: DbOrTx, companyId: string): Promise<CompanyState>`: no lock
- Produces, in `mercury/errors.ts`: `loadMercuryCompany(tx: Tx, …)` (locks) and `assertMercuryCompany(db: DbOrTx, …)` (no lock; exported from the package)
- Produces, in `test/races.ts`: `race<A, B>(db: BooksDb, first: (tx: Tx, startSecond: () => Promise<void>) => Promise<A>, second: () => Promise<B>): Promise<{ first: PromiseSettledResult<A>; second: PromiseSettledResult<B>; waited: boolean }>`.
  - It runs `first` in an open transaction. `startSecond()` starts `second` and returns once `second` is waiting on a lock or has settled. If `first` never calls it, `race` calls it after `first` returns and before the commit. `waited` says whether `second` was seen waiting.
  - Poll on `db`, never on `first`'s `tx`, which keeps one snapshot of the view: `select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`. After 10 s with neither, throw, so `first` rolls back.
  - Always await both, also when one fails: Postgres may pick either one as the deadlock victim.

**Read first:** the lock audit, sections 1, 2, 4, 5, 6 and 9, and these rows of section 3: `writeCloseDate`, `upsertLedgers`, `resetDemo`, `importMercuryExport`, `writeEntry`, `finish`, `applyTransitions`. For `finish` and `applyTransitions`, do only the lock-first part (in `finish` on failed runs too). Their extra re-checks wait for H4.

- [ ] **Step 1: Add the CI job and the script.**
  - `test:races` is `vitest run test/races.test.ts test/migrate.test.ts test/invariants.test.ts`, with `BOOKS_REQUIRE_REAL_PG=1` set in front.
  - The job is `core-races`: the same steps as `core-pg`, plus a `cimg/postgres:17.6` container with `POSTGRES_HOST_AUTH_METHOD: trust` (GitHub: `postgres:17` as a service). Both `BOOKS_TEST_DATABASE_URL` and `BOOKS_TEST_DATABASE_URL_DIRECT` are `postgres://postgres@localhost:5432/postgres`. Wait for the port before the tests. Check the exact image tag exists.
  - It runs only these files, not the whole suite, to save CircleCI credits.
- [ ] **Step 2: Make a silent skip impossible.** `races.test.ts` skips when the two URLs are unset. When `BOOKS_REQUIRE_REAL_PG=1` and either is unset, it fails with `races.test.ts needs a real Postgres: BOOKS_TEST_DATABASE_URL and BOOKS_TEST_DATABASE_URL_DIRECT`. In `test/helpers.ts`, `newTestDb(opts?: { max?: number })` passes `max` to the real-Postgres driver only (default 1; the other two drivers ignore it). The race tests call `newTestDb({ max: 4 })`.
- [ ] **Step 3: Write the failing race tests.** Each asserts the end state of the books, not only the error:
  - "post twice": the second `postBatch` rejects with `BATCH_NOT_STAGED`; bank transactions equal the batch's posted row count
  - "edit one manual entry twice": the entry has exactly the second edit's lines
  - "post against close": the posted entry is refused with `CLOSED_PERIOD`, and nothing is dated on or before the close date
  - "two deposits to one invoice": `remainingCents` equals the total less both payments
  - "the list's category against the sync's": `first` is `await loadWritableCompany(tx, id); await startSecond(); await recategorizeEntry(tx, …)`. `second` is `categorizeWaiting(db, null, id, { today }, "sync")` on an uncategorized entry whose payee has an earlier approved entry, so it reaches the private `writeEntry` through "Same as last time". Neither fails with `40P01`, and the owner's category is the one stored
- [ ] **Step 4: Push the branch and see the job fail** on these tests, for the reasons in the audit. This Mac has no Postgres, so CI is the only place they run. Record the failing output in the task report. The fifth test passes at this point, because the deadlock exists only once the lock does.
- [ ] **Step 5: Implement the helpers.** Type the locking ones `Tx`, so a call on `db` is a compile error. Let the compiler list the audit's section 4, and fix each row as it says. `upsertLedgers` is the one that becomes a transaction.
- [ ] **Step 6: Fix the four deadlocks in the same commit as the lock.** The lock makes them possible. Prove the fifth test bites: push a throwaway branch with the lock but without the `writeEntry` fix, record its `40P01` in the report, then delete that branch.
- [ ] **Step 7: Run everything.** `npm run typecheck`, the lint command, `npm test`, `npm run test:pg -w @maslow/books-core`: all pass. The only core assertion that may change is one that expected the plain `Error` for an unknown company; list any in the report. Push: `core-races` passes.
- [ ] **Step 8: Commit** as `fix(core): one writer per business at a time`.

### Task 2: Lock before reading, everywhere

**Files:**
- Modify: every function marked LATE or NO LOCK with a fix in the lock audit's section 3, **except** the six Mercury re-checks in the next paragraph; `packages/books-core/src/close/checklist.ts`, `needs-you/needs-you.ts`, `invoices/match.ts`, `cleanup/card-payments.ts` (section 7); `apps/books-local/server/errors.ts`, `routes/mercury.ts` (`guardTokenWrite`), `routes/ai.ts` (`guardKeyWrite`)
- Test: `packages/books-core/test/races.test.ts`, `packages/books-core/test/write-lock.test.ts` (create), `apps/books-local/server/test/errors.test.ts` (create if absent)

**Deferred to H4, before hosted Mercury sync opens:** the extra re-checks under the lock for `applyTransitions` after a remap, `finish`'s token check, `signGate`, `storeReads`, `proposeMapping` and `detectCardSign`. Their lock order is fixed in Task 1. List them in the outcome doc's backlog.

**Interfaces:**
- Consumes: Task 1's loaders and `race`.
- Produces: `dbConflict(e: unknown): boolean` in `packages/books-core/src/db/errors.ts`, exported. True when the error or anything along `cause` (at most 5 deep) has code `40P01`, `40001` or `55P03`. The API answers 409 `BUSY` with "Someone else is changing these books. Try again."

- [ ] **Step 1: Write failing race tests:** undo twice (the second is refused, the books equal the state after one undo); delete then edit one entry (404, not a 500); the start date against a first post; a rule applied against a category chosen without approving it (`first` is `recategorizeEntry(tx, …)` without `reviewed`; `second` is `applyRuleToExisting`, which returns `updated: 0`, and the chosen category stays); a task status change against `recordCardPaid`; and "Home answers while a post is running". For that one, use a business with an entry in a month that has ended and isn't locked, or Home never reaches the lock. `first` is `postBatch(tx, …)` and `second` is `needsYou(db, …)`. Assert that `second` is fulfilled **and `waited` is false**. Do the same for `closeChecklist`.
- [ ] **Step 2: Write the guard test** `write-lock.test.ts`. It reads the source as text. For every `.transaction(` callback in `packages/books-core/src`, the **first use of `tx`** must be `lockCompany`, `loadWritableCompany`, `loadMercuryCompany`, or a helper on a `LOCKING_HELPERS` list of `file#function` (for example `import/post.ts#assertCanPost`, `ledger/edit.ts#loadManualEntry`, `reconcile/reconcile.ts#begin`, `import/stage.ts#createBatch`, `import/held.ts#loadHeldRow`, `import/ai/statement.ts#stagedPdf`, `cleanup/detectors.ts#detectInTransaction`). Each helper's own body is checked by the same rule. A `set local …` may come before the lock.
  - `EXEMPT` is a second list of `file#function`, each with a reason. It holds only: audit rows marked **LATE or NO LOCK** whose fix is to leave them; the app-settings functions; `resetDemo` (its own `FOR UPDATE`); read-only transactions; savepoints that only run inside a caller's locked transaction; the `skipLocked` detection; and the deferred Mercury functions that still don't lock first. **No audit row marked OK may be on it.**
  - An entry on either list that no longer exists fails the test. Test the scanner on four small samples: locks first, reads first, locks through a helper, and a helper that reads first.
- [ ] **Step 3: Apply the audit's fixes** row by row. Keep each function's order of refusals (`NOT_FOUND` before `READ_ONLY_COMPANY` where it is so today).
- [ ] **Step 4: Change the two Home reads** as section 7 says: detection in its own short transaction with `skipLocked`, then the checklist without the lock. `closeBooks` keeps the waiting lock through all of it.
- [ ] **Step 5: Map `dbConflict` to 409 `BUSY`** in `errorHandler` and in the two guards. Test with a fake error nested two causes deep.
- [ ] **Step 6: Run** typecheck, lint, `npm test`, `test:pg`, then the local e2e suite from a copy outside the repo (see `CLAUDE.md`). All as green as on `main`: 126 pass and `workflows.spec.ts` test 8 fails, as before. Push: all CI jobs pass.
- [ ] **Step 7: Commit** as `fix(core): read a business's books only after taking its lock`.

### Task 3: An actor and a role on every request

**Files:**
- Modify: `apps/books-local/server/scope.ts`, `app.ts`, all route modules (the 80 uses of `ACTOR`, and a marker on all 156 routes), `routes/companies.ts`, `routes/mercury.ts`, `routes/imports.ts`, `routes/receipts.ts` (split as the route rules say)
- Modify in core: `cleanup/card-payments.ts`, `mercury/changes.ts`, `import/undo.ts`, `rules/rules.ts`, `ledger/upsert.ts`, `ledger/errors.ts`, `invoices/match.ts`
- Modify: `apps/books-local/server/errors.ts` (`RoleError` is 403; the new code in Step 7 is 422) and `server/test/errors.test.ts` (it fails on any exported error class without a case), and the route rules document
- Create: `packages/books-core/src/members/roles.ts`, `apps/books-local/server/test/route-rules.ts` (the table), `route-rules.test.ts`, `roles.test.ts`

**Interfaces:**
- Produces, in core and exported: `ROLES = ["viewer", "bookkeeper", "accountant", "owner"] as const`; `type Role`; `roleAtLeast(role: Role, min: Role): boolean`
- Produces, in `scope.ts`:
  - `interface Caller { actor: string; role: Role }`, kept on `res.locals.caller`
  - `actorOf(res: Response): string`, `roleOf(res: Response): Role` and the existing `companyOf(res)` all **throw** unless a marker has run for this request. `requireRole` (once it passes) and `access(...)` set `res.locals.ruleChecked = true`; the scope and `localCaller` never do. So a route with no marker fails with a 500 before it can name a business or an actor
  - `requireRole(min: Role): RequestHandler` reads `res.locals.caller` directly and throws when it is unset. Too low a role is 403 `ROLE_NOT_ALLOWED`, "Your role in this business can't do that."
  - `type AccessKind = "signedIn" | "approvedCreator" | "webhook" | "localOnly"`; `access(kind: AccessKind): RequestHandler` only marks. The hosted app puts the real check for the first two in the handler right after it (Task 5)
  - `routeRule(handler: unknown): { min: Role } | { access: string } | undefined`, for the tests
  - `companyScope(db)` sets `{ actor: "local-user", role: "owner" }`. `ACTOR` is deleted; the unscoped local routers use `localCaller`, a middleware that sets the same
- Produces, in `test/route-rules.ts`: `ROUTE_RULES: Record<string, { rule: Role | AccessKind; kind: "read" | "write"; group: "core" | "files" | "mercury" | "none"; foreign: ForeignCase[] }>`, keyed `"POST /api/companies/:companyId/close"`, and `walkRoutes(app: Express): { key: string; first: unknown }[]` (the walker in the recon: `layer.route`, `layer.handle.stack`, `layer.rawPath`; it throws if `rawPath` is missing)
- Produces, in the same file, the types the gate uses:
  ```ts
  export type IdKind = "entry" | "journalEntry" | "ledger" | "ledgerCode" | "sourceAccount" | "batch" | "row" | "receipt"
    | "file" | "rule" | "tag" | "tagGroup" | "task" | "payee" | "invoice" | "application" | "bankTransaction"
    | "mercuryAccount" | "mercuryTransaction" | "customer" | "einToken" | "member";
  export interface ForeignCase {
    in: "path" | "query" | "body";
    field: string; // as in the route rules, for example "splits[].ledgerId"
    kind: IdKind; // ledgerCode: for parentKey, a sort code only the other business has
    status: number;
    code?: string;
    empty?: true; // 200 with no rows, or a count of 0
  }
  ```
- Produces in core: `allowPriorPeriod?: boolean` (default `true`) in the options of `recordCardPaid`, `previewCardPaid`, the Mercury change `apply` and `undoBatch`. `false` refuses, before anything is written, with `RoleError` code `PRIOR_PERIOD_NOT_ALLOWED` (403; the class is in `members/roles.ts` and exported) when the work would post or remove a prior-period correction

- [ ] **Step 1: Write `route-rules.test.ts` first:** the walked routes and `ROUTE_RULES` are equal in both directions (156 today); each route's first handler carries a rule; it equals the table's. Fill the table from the route rules document. Run: it fails on every route.
- [ ] **Step 2: Write `roles.test.ts`:** for `bookkeeper` against `requireRole("accountant")`, 403 and the handler never runs; with no caller set, the request fails with 500 and the handler never runs; `actorOf` throws when unset; a scoped test route with no marker that calls `companyOf(res)` answers 500, and the code after that call never runs.
- [ ] **Step 3: Implement the scope helpers and add the markers.** The marker is the first handler of every route, before `rawUpload()`.
- [ ] **Step 4: Move `PUT /:companyId/name` and `POST /:companyId/onboarding/complete` into the scoped router.** Both take the business from `companyOf(res).id`. URLs and answers stay the same, including 404 for an unknown id and the mirror's refusal.
- [ ] **Step 5: Split the mixed routers** into `core`, `files`, `mercury` and `local` groups, keeping the mount order the route rules name.
- [ ] **Step 6: Add the checks a marker can't make,** each with a test for a bookkeeper (refused) and an accountant (allowed):
  - card payments and Mercury changes that would post into a later month; the preview refuses the same
  - undoing an import whose entries include a prior-period correction
  - `PUT /business-profile`: its marker is `accountant`, and below owner a body with any field other than `taxClassification` is 403
  - `GET /business-profile`: the EIN goes through `maskEin` below accountant
- [ ] **Step 7: Fix three answers the gate needs,** keeping the message texts:
  - `ledger/upsert.ts`: an unknown `parentKey` is `EntryValidationError("UNKNOWN_LEDGER")`, and a loop is a new code `LEDGER_PARENT_LOOP`. Both are 422, not 500.
  - `saveRule`: a `match.sourceAccountId` that isn't this business's is a `NotFoundError`, checked after the ledger.
  - `splitsFor` in `invoices/match.ts`: a given `ledgerForUnmapped` that isn't one of this business's ledgers is `UNKNOWN_LEDGER`, whether or not a line needs one. The business's own ledgers are treated as today.
  - `ROUTE_RULES` pins these new answers. Update the document's rows too.
- [ ] **Step 8: Run** typecheck, lint, `npm test`. The local suite passes with no change to its existing assertions.
- [ ] **Step 9: Commit** as `feat(api): every route says which role may call it`.

### Task 4: Who belongs to a business

**Files:**
- Modify: `packages/books-core/src/db/schema.ts`, `ledger/company.ts`, `ledger/audit.ts`, `demo/reset.ts` (`DEMO_COMPANY_TABLES`), `src/index.ts`, `package.json` (script), `test/migrate.test.ts` (the pinned count becomes 34), `test/races.test.ts`, `apps/books-local/server/errors.ts` (`MemberError`, with the statuses below) and `server/test/errors.test.ts`
- Create: `packages/books-core/drizzle/0033_members.sql` (generated), `src/members/members.ts`, `src/members/creators.ts`, `scripts/approve-creator.ts`, `test/members.test.ts`, and an upgrade test in `test/migrations.test.ts`

**Interfaces:**
- Consumes: `Role` (Task 3), `lockCompany` (Task 1).
- Produces, tables:
  - `company_members`: `id`, `company_id` fk, `clerk_user_id` null, `email` not null (trimmed, lower case), `display_name` null, `role` (check: the four), `invited_by` null, `invited_at`, `invite_expires_at` null, `invite_sent_at` null, `clerk_invitation_id` null, `joined_at` null, `revoked_at` null, `revoked_by` null. Unique where `revoked_at is null` on (`company_id`, `email`) and on (`company_id`, `clerk_user_id`). Index on `clerk_user_id`.
  - `approved_creators`: `email` primary key (lower case), `approved_at`, `note` null. No `company_id`.
  - `companies.clerk_org_id` text null, unique. `audit_log.actor_role` text null.
- Produces, functions:
  - `activeMember(db: DbOrTx, companyId, userId): Promise<{ id: string; role: Role } | null>` (bound, not revoked)
  - `listCompaniesFor(db: DbOrTx, userId): Promise<(CompanySummary & { role: Role })[]>`
  - `createCompany(db, input, actor)` takes `input.owner?: { userId: string; email: string; displayName: string | null }` and writes that member in the same transaction
  - `listMembers(db, companyId): Promise<MemberView[]>`, revoked ones included, marked (History needs the names)
  - `MemberView = { id; email; displayName: string | null; role: Role; status: "invited" | "expired" | "active" | "revoked"; userId: string | null; invitedAt; joinedAt; revokedAt; inviteSentAt }`
  - `inviteMember(db, companyId, { email, role, displayName? }, actor): Promise<MemberView>`; expires after 30 days. An expired, unbound row for the same address is revoked in the same transaction before the new one is added, because the unique index doesn't know about expiry
  - `renewInvite` (also sets `invited_at` to now), `markInviteSent(db, companyId, memberId, clerkInvitationId | null)`, `changeRole`, `revokeMember`, each `(db, companyId, memberId, …, actor)`
  - `hasOpenInvites(db: DbOrTx): Promise<boolean>`: any business has an invite that is unbound, not revoked and not expired
  - `bindInvites(db: BooksDb, { userId, verifiedEmails, displayName }): Promise<number>` returns how many rows it bound. It finds the matching open invites without a lock, then handles **each business in its own transaction** through `bindInBusiness`
  - `bindInBusiness(db: BooksDb, companyId, { userId, emails, displayName, memberId? }): Promise<boolean>`: locks, reads the invites again, and binds **at most one**, the newest by `invited_at` (or only `memberId`, when given). It revokes instead (`revoked_by` `system`, audited): the person's other open invites there; every open invite when they already have an active row there, whose role stays; and an invite older than the latest time a row of theirs there was revoked. It never fails on the (`company_id`, `clerk_user_id`) index
  - `isApprovedCreator(db, emails: string[]): Promise<boolean>`, `approveCreator(db, email, note?)`
  - Every member read and write filters on both `company_id` and `id`; another business's member id is `NOT_FOUND`
  - `MemberError` codes: `ALREADY_MEMBER` 409, `LAST_OWNER` 409, `NOT_FOUND` 404
  - `withRole(userId: string, role: Role): string` gives `user_abc#accountant`. `writeAudit` splits it into `actor` and `actor_role`; any other column that stores an actor (`reconciliations.reconciled_by`, `shadow_decisions.actor`) stores `actorId(actor)`, the part before `#`. So do `invited_by` and `revoked_by`. A plain actor such as `local-user` comes back unchanged, with a null `actor_role`. This keeps the 99 core signatures as they are

- [ ] **Step 1: Write failing tests** in `members.test.ts`, on both drivers:
  - an invite to `Pat@Example.com` binds to a user whose verified email is `pat@example.com`; binding again returns 0
  - an expired or revoked invite doesn't bind; inviting that address again makes a new row
  - the same address twice is `ALREADY_MEMBER`
  - removing or demoting the only owner is `LAST_OWNER`; with two owners it works
  - an invited owner who hasn't joined doesn't count as an owner for `LAST_OWNER`
  - `activeMember` is null for an unbound row, a revoked row and another business
  - each change writes an audit row with `actor` and `actor_role` apart (`member.invite`, `member.join`, `member.role`, `member.revoke`)
  - `recategorizeEntry` called with `withRole("user_a", "accountant")` audits `user_a` and `accountant`
  - one user with two verified emails, both invited to one business: one row binds, with the newest invite's role; the other is revoked; nothing throws; calling again returns 0
  - a member who was removed while an invite to their other address was waiting does not get back in; an invite made or renewed after the removal does bind
  - a member invited again at their second address: nothing binds, the spare invite is revoked, their role is unchanged
  - invites from two businesses both bind
  - in `races.test.ts`, because only it runs on a real Postgres: two joined owners demote each other (the second is `LAST_OWNER`, one owner is left); `revokeMember` against `bindInvites` (the row stays revoked and unbound); `inviteMember` twice for one address (the second is `ALREADY_MEMBER`, not a raw error)
- [ ] **Step 2: Edit the schema and generate the migration** with `npm run db:generate -w @maslow/books-core -- --name members`. Read the SQL: only `CREATE TABLE`, `ADD COLUMN`, indexes and constraints.
- [ ] **Step 3: Write the upgrade test** (`upgradeFrom(33, …)`): a business with entries and audit rows from before is unchanged afterwards, with `clerk_org_id` and `actor_role` null.
- [ ] **Step 4: Implement the functions.** Each write locks the business first. None calls the network.
- [ ] **Step 5: Add `npm run approve -w @maslow/books-core -- <email>`.** It reads `DATABASE_URL_DIRECT` by name, as `scripts/migrate.ts` does, and prints only the email, "approved", and "If they have no account yet, invite them from the Invitations page in Clerk's dashboard." Errors go through `describeDbError`.
- [ ] **Step 6: Run** typecheck, lint, `npm test`, `test:pg`. Push: `core-races` passes.
- [ ] **Step 7: Commit** as `feat(core): business members, roles and approved creators`.

### Task 5: The hosted entry

**Files:**
- Modify: `apps/books-local/server/app.ts` (options and groups), `errors.ts` (`createErrorHandler`), `redetect.ts` and its callers in `routes/` (`entries.ts`, `invoices.ts`, `card-payments.ts`, `journal.ts`, `close.ts`), `package-lock.json` (run `npm install` and commit it: CI uses `npm ci`)
- Create: `apps/books-cloud/package.json` (`@maslow/books-cloud`, `type: module`, `engines.node` `24.x`, scripts `test` and `typecheck`; dependencies `@maslow/books-core` and `@maslow/books-local` at `*`, `express`, `zod`; dev dependencies as in `apps/books-local`, at its ranges), `tsconfig.json`, `vitest.config.ts` (`include: ["server/test/**/*.test.ts"]`, both timeouts 60 s), `server/hosted-app.ts`, `identity.ts`, `guard.ts`, `scope.ts`, `routes/companies.ts`, `routes/people.ts`, `routes/me.ts`, `no-files.ts`, and `server/test/` with `helpers.ts`, `guard.test.ts`, `companies.test.ts`, `people.test.ts`, `route-rules.ts`, `route-rules.test.ts`, `errors.test.ts`, `local-unchanged.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4. Import the shared server by path (`@maslow/books-local/server/app.ts`, `…/server/test/route-rules.ts`). Don't add an `exports` field to books-local; it would block these.
- Produces, in `app.ts`: `AppOptions` gains
  - `guard?: RequestHandler[]` (default `[loopbackOnly]`)
  - `beforeBody?: (app: Express) => void`
  - `scope?: (db: BooksDb) => RequestHandler` (default `companyScope`)
  - `unscoped?: (db: BooksDb) => [path: string, router: Router][]` (default: today's companies, AI and data-location routers)
  - `scopedExtras?: (db: BooksDb) => Router[]`
  - `store?: FileStore`, used in both places that build a store today (`createApp` and `mercurySyncDeps`). With it set, the disk store is never built; a test asserts that
  - `groups?: ReadonlySet<"core" | "files" | "mercury" | "local">` (default: all)
  - `logError?: (e: unknown, req?: Request) => string | undefined` (default: today's `console.error`). `errors.ts` gains `createErrorHandler(logError?)`. A returned string is the request id, sent as `error.details = { requestId }`; the local body doesn't change. `createApp` also puts it on `app.locals.logError`, and `redetect` takes it as an optional last argument
- Produces, in `identity.ts`:
  ```ts
  export interface Identity { userId: string }
  export interface Profile { verifiedEmails: string[]; displayName: string | null }
  export interface IdentitySource {
    middleware: RequestHandler[];
    resolve(req: Request): Identity | null;
    profile(userId: string): Promise<Profile>; // a network call: never inside a transaction
  }
  export interface Inviter {
    send(i: { companyId: string; memberId: string; email: string; role: Role }): Promise<{ invitationId: string | null }>;
    withdraw(i: { companyId: string; invitationId: string }): Promise<void>;
    remove(i: { companyId: string; userId: string }): Promise<void>;
  }
  ```
- Produces, in `hosted-app.ts`: `createHostedApp(db: BooksDb, o: { origins: string[]; identity: IdentitySource; inviter: Inviter; webhook?: RequestHandler[]; groups?: ReadonlySet<"core" | "files" | "mercury">; store?: FileStore; secrets?: SecretStore; mercury?: { baseUrl: string; fetch?: typeof fetch } }): Express`. Default groups are `core` only. `local` throws, and so does `mercury` when the `mercury` option isn't given, so a test can never reach the real Mercury by accident. It never passes `envFilePath`. It mounts the webhook as `access("webhook")` followed by the given handlers.
- Produces, routes: `GET /api/me`; `GET /api/companies`; `POST /api/companies`; under a business, `GET /people` (viewer), `POST /people/invites`, `POST /people/:memberId/resend`, `PUT /people/:memberId/role`, `DELETE /people/:memberId` (all owner). Add their rows to the route rules document under "Hosted only", and to a new `HOSTED_ROUTE_RULES` (same type) in `apps/books-cloud/server/test/route-rules.ts`. `ROUTE_RULES` stays exactly the local app's 156. `GET` and `POST /api/companies` keep their rows there. The three `:memberId` routes list it as a foreign id that answers 404.

- [ ] **Step 1: Write `guard.test.ts`** with a fake identity whose token is `Bearer test:<userId>`:

  | Request | Answer |
  |---|---|
  | no `Authorization`, or `Basic …`, even with a good cookie | 401 `SIGN_IN_REQUIRED` |
  | a Bearer token nobody knows | 401 `SIGN_IN_REQUIRED` |
  | a write with an `Origin` that isn't listed, or with none | 403 `FORBIDDEN_ORIGIN` |
  | a read with a foreign `Origin` | 403 `FORBIDDEN_ORIGIN` |
  | a read with no `Origin` and a good token | 200 |
  | `createHostedApp` with no origins, or one that isn't `https://` or `http://localhost:<port>` | throws at start |

  The guard deletes `req.headers.cookie` before any identity code runs, and refuses before the body is read (a 2 MB body with no token is a 401).
- [ ] **Step 2: Write `companies.test.ts`:** the list holds only the caller's businesses, each with their role; an unapproved person's `POST` is 403 `NOT_APPROVED` and creates nothing; an approved person's creates the business and their owner row together; `GET /api/companies` binds waiting invites first: when `hasOpenInvites` is true it makes one `profile` call and runs `bindInvites`, otherwise it makes none (a token has no email, so the server can't know earlier whose invite it is); a person in A who is invited to B sees both on their next list; a failing `profile` still lists A; an owner's rename and an accountant's categorization leave audit rows with `actor` = the plain user id and the right `actor_role`; nothing lists the mirror or a demo.
- [ ] **Step 3: Write `people.test.ts`:** an invite is stored, then sent; when sending fails the answer is 201 with `sent: false` and a resend works; removing someone revokes the row first, then tells Clerk, and a Clerk failure doesn't bring them back; a viewer can list people but not invite; nobody can change their own role to a higher one, because only owners reach the route. `Inviter` is called only after the core call has succeeded.
- [ ] **Step 4: Implement.** The order in the app is: `beforeBody` (webhook), guard, identity middleware, `express.json`, routers, 404, errors. The hosted scope loads the company and the caller's member row in one query and answers the same 404 body for an unknown business, a non-member, a revoked member, a mirror and a demo. It sets `res.locals.caller = { actor: withRole(userId, role), role }`. `POST /api/companies` passes `withRole(userId, "owner")` as the actor and the plain id in `input.owner`. The handler right after `access("signedIn")` answers 401 `SIGN_IN_REQUIRED`, and the one after `access("approvedCreator")` 403 `NOT_APPROVED`.
- [ ] **Step 5: `no-files.ts`** is a `FileStore` whose every method rejects with `FILES_NOT_AVAILABLE` (503). The hosted app never builds the disk store.
- [ ] **Step 6: The hosted error handler** answers an unknown error with 500, a code and a request id. It logs only the id, the method, the route pattern (never the URL), the error's class name, an upper-case or SQLSTATE `code` found along `cause`, and the stack's frames without the message. It never logs a `message`, `detail`, `query`, `params` or body, so it doesn't use `describeDbError`: Postgres messages can quote values. Tests in `errors.test.ts`: a test route throws a Drizzle query error whose `params`, and whose cause's `message` and `detail`, hold `123-45-6789`, and the number is nowhere in the console output; the same for a failure inside `redetect`; a `TypeError` logs its class name and a frame. (Not through `savePayee`, which already strips its errors.)
- [ ] **Step 7: `local-unchanged.test.ts`:** `createApp` with no options still has exactly the 156 routes, and still refuses a non-loopback host. `route-rules.test.ts`: walk `createHostedApp` with all three groups and a stub webhook. The routes equal, in both directions, the `ROUTE_RULES` rows of those groups plus `HOSTED_ROUTE_RULES`, and each first handler carries the table's rule.
- [ ] **Step 8: Run** typecheck, lint, `npm test` (the new workspace runs too). Commit as `feat(cloud): hosted API with membership-checked businesses`.

### Task 6: The tenancy gate

**Files:**
- Create: `apps/books-cloud/server/test/gate/seed.ts`, `gate/cases.ts`, `gate/outside.test.ts`, `gate/roles.test.ts`, `gate/foreign-ids.test.ts`, `gate/absent.test.ts`
- Modify: `CLAUDE.md` (a line: a new route needs a rule and a gate case)

**Interfaces:**
- Consumes: `ROUTE_RULES`, `HOSTED_ROUTE_RULES`, `walkRoutes`, `createHostedApp`. Every suite runs over both tables.
- Produces: `seedTwoBusinesses(db, store): Promise<{ a: Ids; b: Ids; users: Record<"ownerA" | "bookkeeperA" | "accountantA" | "viewerA" | "ownerB" | "revokedA" | "clerkOnlyA" | "stranger", string> }>`, where `Ids` is `Record<IdKind, string>` with a real id of every kind, the member being a joined one who isn't the owner. `bodyFor(key, ids)` gives a valid body for every route that needs one; for `PUT /business-profile` it sends only `taxClassification`.

The gate runs the hosted app with `core`, `files` and `mercury` all mounted, a temporary file store, and the mock Mercury (`startMercuryMock` from `packages/books-core/test/support/mock-server.ts`, by relative path as `apps/books-local/server/test/mercury-accounts.test.ts` does) with a `createMemorySecretStore()`. That proves the later groups now, before H3 and H4 turn them on. `absent.test.ts` runs it as H2a ships it.

**Every write case starts from the same books.** Seed once per file, on in-memory PGlite. Run each allowed write inside `db.transaction`: build the hosted app on that `tx` (a `Tx` is a `BooksDb`, and core's own transactions become savepoints), make the one call, then throw to roll back. Give each case its own secret store, because secrets don't roll back. Run the cases one at a time.

- [ ] **Step 1: `outside.test.ts`.** For every scoped route and each of `ownerB`, `revokedA`, `clerkOnlyA` and `stranger`, against A's URL: 404, with a body identical to the one for an id that doesn't exist. Also with no token: 401. HEAD gets the same as its GET.
- [ ] **Step 2: `roles.test.ts`.** For every scoped route, each role below its minimum gets 403 `ROLE_NOT_ALLOWED`, and each role at or above it gets neither 401, 403 nor 404 with a valid body. A viewer gets 200 on `needs-you` and `close/checklist` while an ended month is open.
- [ ] **Step 3: `foreign-ids.test.ts`.** For every route with foreign ids: `ownerA` on A's URL with B's id gets the answer pinned in `ROUTE_RULES`, and a dump of every row of B's is the same before and after. One id is foreign at a time; the rest are A's own. A case missing for any listed id fails the test. For the `:memberId` routes, the fake `Inviter` also records no call.
- [ ] **Step 4: `absent.test.ts`.** In the shipped app, the walked routes equal exactly the `core` group plus the new hosted routes. No `localOnly` route exists under any group setting. `/api/ai/settings`, `/api/data-location` and `/api/companies/demo` are 404 for an owner.
- [ ] **Step 5: Prove the gate bites.** Temporarily remove the membership check, then one route's `requireRole`, then one `company_id` filter in a core query. Each must fail at least one test. Put the three outputs in the task report and revert.
- [ ] **Step 6: Commit** as `test(cloud): prove nobody reaches a business they don't belong to`.

### Task 7: Spike: Clerk on Express 5 on Vercel

**Files:**
- Create: `spikes/clerk-vercel/` (`package.json` with exact versions and `engines.node` `24.x`, its own lockfile, `vercel.json` with `{"framework":"express","regions":["iad1"]}`, `src/index.js`, `public/index.html`, `test.js`), outside the npm workspaces
- Create: `docs/superpowers/spikes/2026-12-clerk-vercel-spike.md`
- Delete `spikes/clerk-vercel/` in the same task once the report is written

**Only the owner can do these.** The agent prepares the folder and the exact steps, and never sees a key:
1. Create a Clerk application and use its Development instance. Settings: access mode Invite-only; Organizations on, membership optional, people can't create organizations, member limit 20; verify email at sign-up on; changing email off; first and last name on. Then invite yourself from the Invitations page and sign up through that link (checks 4 and 5 need an account). Use a different, new address for check 8.
2. Start a Vercel Pro trial (14 days, $20 of credit, one per account) or a Pro team. The free plan doesn't allow commercial use.
3. Deploy the folder with `npx vercel@68.5.0 deploy --prod`, after adding the variables the report names in Vercel's dashboard, for the Production environment only.
4. Add the webhook endpoint in Clerk. Click the checks on the page and report only the statuses.

- [ ] **Step 1: Write the spike and its local test.** Order in the app: webhook with `express.raw`, then the origin and Bearer check, then `clerkMiddleware({ authorizedParties, jwtKey })`, then `express.json`. The local test signs a webhook with a generated secret: a body with unusual spacing passes, and one changed byte fails.
- [ ] **Step 2: Hand the owner the steps,** and continue with anything that doesn't need them.
- [ ] **Step 3: Run the checks:**

  | # | Check | Expect |
  |---|---|---|
  | 1 | Health | 200, Node 24, `iad1` |
  | 2 | No token; garbage token; token signed with another key | 401, our JSON |
  | 3 | A listed and an unlisted `Origin` | 200 and 403 |
  | 4 | Signed in: GET and POST with the token | 200, and the JSON body comes back |
  | 5 | Signed in: the cookie alone | 401 |
  | 6 | The same deployment at its other URL, not listed | 401 |
  | 7 | Webhook: bad signature; Clerk's own test event | 400 and 200 |
  | 8 | **An organization invitation to a new address, in Invite-only mode, through to membership** | Pass or fail decides default 6 |
  | 9 | Creating an organization from the server with no `createdBy` while people can't create them, then inviting an `org:member` with no `inviterUserId` (use this one for check 8) | Works. If not, treat it as a failed check 8 |
  | 10 | Deleting a user in Clerk and, separately, an organization with two members: which events arrive, and in what order | Recorded |

- [ ] **Step 4: Write the report:** what passed, what Vercel needed (for example `NODEJS_HELPERS=0`), the ruling on check 8, and whether deleting an organization also sends `organizationMembership.deleted` (check 10). If checks 1 to 7 fail, try the `api/` layout, then stop and report.
- [ ] **Step 5: Commit** as `docs(spike): Clerk with Express 5 on Vercel`.

### Task 8: Clerk behind the identity interface

**Files:**
- Create: `apps/books-cloud/server/clerk/identity.ts`, `clerk/inviter.ts`, `clerk/webhook.ts`, `server/main.ts`, `server/env.ts`, with tests `clerk-identity.test.ts`, `inviter.test.ts`, `webhook.test.ts`, `env.test.ts`
- Modify: `apps/books-cloud/package.json` (`@clerk/express` at exactly `2.1.102`, and `@clerk/backend` at the exact version the lockfile resolves), `package-lock.json`, `packages/books-core/src/members/members.ts` and `src/index.ts` (the functions below), `test/route-rules.ts` (the webhook's row)

**Interfaces:**
- Consumes: `IdentitySource`, `Inviter` (Task 5), the member functions (Task 4), the spike's ruling (Task 7).
- Produces:
  - `clerkIdentity(o: { client: ClerkClient; publishableKey; secretKey; jwtKey; origins }): IdentitySource`
  - `clerkInviter(o: { client: ClerkClient; db: BooksDb; redirectUrl }): Inviter`
  - `clerkWebhook(o: { db: BooksDb; client: ClerkClient; signingSecret }): RequestHandler[]` at `POST /api/webhooks/clerk`. `client` is only for the organization check in Step 2; leave it out if the spike showed it isn't needed
  - In core, each locking the business first:
    - `revokeByClerk(db, { userId, clerkOrgId?: string, at: Date }): Promise<{ revoked: number; refusedLastOwner: number }>`: without `clerkOrgId`, every business, one transaction each. It skips a row whose `joined_at` is after `at`
    - `setClerkOrg(db, companyId, clerkOrgId): Promise<boolean>`: only when it is null; false when another request set it first
    - `clearClerkOrg(db, clerkOrgId): Promise<void>`
  - `readEnv(env): HostedEnv`, which names every missing variable and never prints a value: `DATABASE_URL`, `APP_ORIGINS`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_JWT_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`

- [ ] **Step 1: Write the identity tests** with a locally made RSA key as `jwtKey` and no network (a `fetch` that throws). Good token: the user id. Expired, wrong key, wrong or missing `azp`, and a `pending` session: 401 and no redirect. A token with an `act` claim (someone impersonating a user from Clerk's dashboard) is refused with 401.
  - Sign with RS256. The header needs `typ: "JWT"`, a `kid` and the undocumented `cat: "cl_B7d4PD111AAA"`. Claims: `sub`, `sid`, `azp` (an allowed origin), `iss`, `iat`, `nbf`, `exp`, `v: 2`, `sts: "active"`. Pass made-up but well-formed publishable and secret keys: the middleware answers 500 without a secret key even when `jwtKey` is set. Use `clerkMiddleware()` and `getAuth(req)`, never `requireAuth()`, which redirects.
  - Test `profile` against a fake client. `verifiedEmails` holds only the `user.emailAddresses` whose own `verification?.status` is `"verified"`, trimmed and lower case. An unverified address, one with no verification, and an unverified **primary** address are left out.
- [ ] **Step 2: Write the webhook tests** with a generated signing secret:
  - a bad signature is 400 and changes nothing
  - `organizationInvitation.accepted` binds the row named in `private_metadata.memberId`, only if that row belongs to the event's organization and its email matches. It goes through `bindInBusiness`, so the same rules hold
  - an `accepted` for someone who already has an active row there binds nothing, keeps their role and answers 200
  - the same event twice changes nothing the second time
  - an `accepted` that arrives after the row was revoked doesn't bring it back
  - `organizationMembership.deleted` revokes the row, unless the person joined again after the event's time
  - `user.deleted` revokes all of that person's rows, and `organization.deleted` only clears `clerk_org_id` and revokes nobody. After it, and a new organization, every member still has access
  - if spike check 10 showed membership deletions when an organization is deleted: before `organizationMembership.deleted` revokes anyone, ask Clerk (outside any transaction) whether the organization still exists. If it is gone, treat the event as `organization.deleted`. If Clerk can't be reached, answer 500 so the event comes again. Test both orders of arrival
  - a removal that would leave a business with no owner is refused by the app's rule: the row stays, and the event is logged by type and id
  - an unknown event is 200
- [ ] **Step 3: Write the inviter tests** against a fake client. The first invite for a business creates its organization **with no `createdBy`**, stores `clerk_org_id` and sets `adminDeleteEnabled: false`. Every invitation uses the Clerk role `org:member`, whatever the app role is, and passes no `inviterUserId`. Test that inviting an owner sends `org:member`. If another request got there first, the spare organization is deleted. The invitation carries the member id in `privateMetadata` and expires in 30 days. **If spike check 8 failed:** build only the application-invitation version (`invitations.createInvitation`, `ignoreExisting: true`), skip organizations and the organization events, and bind through `bindInvites` alone.
- [ ] **Step 4: Do not compare the member list with Clerk's.** Being absent from the Clerk organization never revokes anyone: a person bound by email, and the owner who created the business, may never have been in it. Only a signed `organizationMembership.deleted` or `user.deleted` event does.
- [ ] **Step 5: Implement.** No Clerk call inside a transaction.
- [ ] **Step 6: `main.ts`** builds the app from `readEnv` and `openPostgres`, and runs none of the local startup jobs. It listens on `PORT` for local runs (never 5180). Vercel's own entry is H3.
- [ ] **Step 7: Run** typecheck, lint, `npm test`; push, and all CI jobs pass. Commit as `feat(cloud): sign in and invite people with Clerk`.

### Task 9: Final check and outcome

- [ ] **Step 1:** Run everything once more at the final commit: lint, typecheck, `npm test`, `test:pg`, local e2e, and CI's three jobs. Record the counts.
- [ ] **Step 2:** Start the local app from this branch on a **copy made by the demo builder**, never `.data`, on port 5191. Check that migration 0033 applies and that Home, Questions, Money, Taxes and Settings load.
- [ ] **Step 3:** Whole-branch review with three separate readers: who can reach what; the ledger under two writers; and the local app unchanged.
- [ ] **Step 4:** Write `2026-12-03-hosted-h2a-identity-tenancy-outcome.md`: results, rulings, owner steps (including how to approve a new business owner: the command, then the Clerk invitation), and a backlog that names the six deferred Mercury re-checks, the lock timeouts for H3, the secret-store rule for H3 (`DbSecretStore` must use the caller's transaction), that a removal made in Clerk's dashboard goes unnoticed if its webhook is lost (the owner removes the person in People), a command to un-approve a creator, and anything new. Update `CLAUDE.md` (layout, commands, counts) and `docs/project-history.md`.
- [ ] **Step 5:** Open the pull request. Merging needs the owner's OK. Tell them that updating the local app will apply migration 0033 to their real books, after its usual automatic backup.
