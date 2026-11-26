# Wave 1: One Sync, "Needs you" and Categorize-for-you Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the owner opens Maslow Books and finds it already synced, every new bank row already in a category and waiting
for their OK, months that match the bank marked done, and one ordered "Needs you" list on Home. Old manual sync
controls are gone.

**Architecture:**
- **Engine (books-core).** New units:
  - `categorize/` ("Same as last time" plus AI by payee group, approach B: post first, then categorize);
  - `reconcile/auto-mark.ts`;
  - `invoices/auto-match.ts`;
  - `mercury/seed-opening.ts`;
  - `needs-you/`.

  `mercury/sync.ts` runs them in the binding order of spec §5.1, with the AI step last and outside every transaction.
- **Server (books-local).** One shared AI registry for routes and the sync runner. New routes `GET /needs-you`, group
  categorize and restore.
- **Screens (books-ui).** Home renders the list, the header gets the one Sync button, and the old controls are removed.

**Tech Stack:** TypeScript (Node ≥ 24.2, ESM, `.ts` imports), PGlite + Drizzle, Express, React + React Query, Vitest,
Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-11-26-wave-1-sync-and-needs-you-design.md` (owner-approved 2026-11-26). Read §3
(decisions) and §5 (behaviour and exact copy) before any task.

**Paths:**

| Alias | Path |
|---|---|
| CORE | `packages/books-core/src` |
| CORE-T | `packages/books-core/test` |
| SRV | `apps/books-local/server` |
| SRV-T | `apps/books-local/server/test` |
| UI | `packages/books-ui/src` |
| UI-T | `packages/books-ui/test` |
| E2E | `apps/books-local/e2e` |
| CONTRACT | `apps/books-local/contract/api-contract.ts` |

All paths are relative to the worktree root `/Users/kesh/Documents/CodeVault-worktrees/wave-1/maslow-books`.

**Commands:** run from the worktree root.

| What | Command |
|---|---|
| Core, one file | `npm test -w @maslow/books-core -- test/<file>.test.ts` |
| Server, one file | `npm test -w @maslow/books-local -- server/test/<file>.test.ts` |
| Screens, one file | `npm test -w @maslow/books-ui -- test/<file>.test.tsx` |
| e2e, one spec | `npm run e2e -w @maslow/books-local -- e2e/<spec>.ts` |
| Typecheck, includes the contract test | `npm run typecheck` |
| Lint | `npm run lint` |

- Sandboxed shells each get their own `$TMPDIR`. Write any log you need to read back under
  `.superpowers/sdd/2026-11-26-wave-1-sync-and-needs-you/`, never to `$TMPDIR`.
- Run test commands in the foreground.

## Global Constraints

- Never touch `.data/` or `.env`. Verify only against a copy.
- The real Mercury API is read-only and called only on a copy with the owner's consent. The real Keychain and real AI
  providers are not used by tests or builders.
- Tests:
  - use `BOOKS_AI_PROVIDERS=fake` and `ai/fake.ts` answers;
  - the scheduler stays off under `VITEST`;
  - with no provider, or AI off, the categorize step is skipped. Every other step runs, and every row it would have
    touched stays Uncategorized and shows under "Needs a category";
  - the contract test (CONTRACT) covers new and changed routes.
- Core:
  - money is bigint cents (`Cents`);
  - every write is audited (`writeAudit` in the same transaction);
  - AI calls run outside DB transactions;
  - `singleFlight` stays the only sync entry.
- books-ui never imports core at runtime (types only, via its own `api/types.ts` mirrors).
- Interactive controls that wait use `aria-disabled`, not native `disabled` (Wave 0 pattern).
- The e2e suite stays green and gains a sync-then-approve journey (fake Mercury, fake AI) and an "All caught up"
  journey.
- Migrations, if any turn out to be needed, are additive. None is expected: `categorization_method`, `app_settings`,
  `mercury_sync_runs.counts` and `tasks.detail` are already free text or jsonb.
- The owner's live app runs on port 5180 from the main checkout. Never use that port or that checkout.
- Glossary for every new string: "Category", "Waiting for your OK", "Lock the month", "Matches the bank". Never write
  "staged", "batch", "card sign", "statement check", "Pull" or "mirror" in new UI strings.
- AI receives only the payee group key, count, total and ledger names. No descriptions, dates, account names or
  per-row amounts.
- Nothing the app categorized (rule, match, "Same as last time", AI, import) is approved without the owner's click. The
  only bulk approval is Task 2's one-time backfill of the owner's own past picks.
- The app never categorizes or recategorizes a row in a locked (closed) period, a `reviewed` row, or a row with method
  `user` or `ai`.
- Commits:
  - Conventional Commits;
  - stage explicit paths only;
  - every commit message ends with the line `Authored-By: Rakesh David <rakesh@maslow.ai>`;
  - run `npm run lint` before each commit.

## Review Focus

1. **The owner unmarks a month that matches the bank.** The next sync must not mark it again until its numbers change.
   Owned by Task 5's test `an owner-unmarked period stays unmarked until its books change`.
2. **The AI answers loosely.** It names a ledger in different case or with spaces, an archived or balance-sheet ledger,
   or a group it wasn't asked about. Name matching ignores case and surrounding spaces; anything else leaves the rows
   Uncategorized and never throws. Owned by Task 3's test `loose or invalid AI answers leave rows uncategorized`.
3. **A refund from a vendor.** Money in from a payee whose charges are "Software" must not get "Same as last time":
   Software. Direction is part of the key. Owned by Task 3's test `a refund does not take the charge's category`.
4. **Sync is pressed again, or the scheduler fires, while AI is still categorizing.** It gets `SYNC_RUNNING`, never a
   second overlapping run. Owned by Task 6's test `a second sync during categorize is refused`.
5. **A waiting row in a locked month.** The list shows it read-only, with no Approve or Change. The engine never
   recategorizes it. Owned by Task 3's test (locked rows are untouched) and Task 8's test
   `rows in a locked month are flagged locked`.

---

### Task 1: Choosing a category counts as reviewed, with Undo

**Files:**
- Modify: `CORE/ledger/edit.ts` (`RecategorizeOptions`, `recategorizeEntry` return, new `restoreCategorization`)
- Modify: `CORE/import/post.ts` (owner picks post `reviewed`)
- Modify: `CORE/index.ts` (exports)
- Modify: `SRV/routes/entries.ts`, `SRV/schemas.ts` (restore body)
- Modify: `UI/api/types.ts`, `UI/api/client.ts`, `UI/api/hooks.ts`, CONTRACT
- Test: `CORE-T/ledger-edit.test.ts` (create it if no recategorize test file exists; otherwise add to the existing one,
  found with `grep -l recategorizeEntry packages/books-core/test`), `CORE-T/import-batch.test.ts`,
  `SRV-T/entries.test.ts` (or the server file that already covers `/entries/:id/categorization`)

**Interfaces:**
- Produces:
  ```ts
  export interface CategorizationSnapshot {
    entryId: string;
    splits: Split[];
    method: string | null;
    reviewStatus: "reviewed" | "unreviewed";
  }
  // RecategorizeOptions gains: reviewed?: boolean   (true => review_status 'reviewed' in the same transaction)
  export async function recategorizeEntry(db: DbOrTx, companyId: string, entryId: string, splits: Split[], actor: string, opts?: RecategorizeOptions): Promise<CategorizationSnapshot>  // returns the PRIOR state
  export async function restoreCategorization(db: BooksDb, companyId: string, snapshot: CategorizationSnapshot, actor: string): Promise<void>
  ```
- Routes:
  - `PUT /entries/:entryId/categorization` now marks the entry reviewed and responds `200 { prior: CategorizationSnapshot }`;
  - new `POST /entries/:entryId/categorization/restore`, body `CategorizationSnapshot`, responds `204`.
- UI: `useRecategorize` resolves to `{ prior }`; new `useRestoreCategorization()`.

- [ ] **Step 1: Write the failing core tests**

```ts
it("a user pick marks the entry reviewed and returns the prior state", async () => {
  // entry posted unreviewed to Uncategorized Cash Outflow, method null
  const prior = await recategorizeEntry(db, companyId, entryId, [{ ledgerId: software, amountCents: 4500n }], "owner", { reviewed: true });
  expect(prior).toMatchObject({ entryId, method: null, reviewStatus: "unreviewed" });
  expect(prior.splits[0].ledgerId).toBe(uncatOutflow);
  expect(await reviewStatusOf(entryId)).toBe("reviewed");
  expect(await methodOf(entryId)).toBe("user");
});
it("a system recategorize without `reviewed` leaves the review status alone", async () => {
  await recategorizeEntry(db, companyId, entryId, splits, "sync", { method: "rule" });
  expect(await reviewStatusOf(entryId)).toBe("unreviewed");
});
it("restoreCategorization puts back the splits, the method and the review status, audited", async () => {
  const prior = await recategorizeEntry(db, companyId, entryId, splits, "owner", { reviewed: true });
  await restoreCategorization(db, companyId, prior, "owner");
  expect(await reviewStatusOf(entryId)).toBe("unreviewed");
  expect(await methodOf(entryId)).toBe(null);
  expect(await categoryLedgerOf(entryId)).toBe(uncatOutflow);
  expect(await auditCount("entry.restore_categorization")).toBe(1);
});
it("restoreCategorization refuses a closed period with CLOSED_PERIOD", async () => { /* close after entry date, expect rejects code */ });
```

In `CORE-T/import-batch.test.ts`:

```ts
it("rows the owner categorized in import review post reviewed; rule rows post unreviewed", async () => {
  // stage two rows; categorizeGroup one with source "user"; let a rule catch the other; post
  expect(statuses).toEqual({ user: "reviewed", rule: "unreviewed" });
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npm test -w @maslow/books-core -- test/ledger-edit.test.ts test/import-batch.test.ts`

Expected: FAIL. `restoreCategorization` is not exported; the status is `unreviewed`.

- [ ] **Step 3: Implement `recategorizeEntry`, `restoreCategorization`, and posting owner picks as reviewed**
  - Read the prior splits, method and review status inside the same transaction, before writing.
  - The `reviewed: true` write is part of the `entry.recategorize` audit `after` (`reviewStatus: "reviewed"`).
  - `restoreCategorization` uses one transaction. Audit action `entry.restore_categorization`, entity `journal_entry`,
    `before`/`after` = the snapshots.
  - In `post.ts`, rows whose `categorySource` is `user` or `ai` post with `reviewStatus: "reviewed"`.
  - Export the new type and function from `CORE/index.ts`.

- [ ] **Step 4: Run the core tests and confirm they pass**

Run the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Server route test, then routes**

```ts
it("PUT categorization marks reviewed and returns the prior state; restore undoes it", async () => {
  const put = await call(h, "PUT", `/api/companies/${h.workingId}/entries/${id}/categorization`, { splits });
  expect(put.status).toBe(200);
  expect(put.body.prior.reviewStatus).toBe("unreviewed");
  const back = await call(h, "POST", `/api/companies/${h.workingId}/entries/${id}/categorization/restore`, put.body.prior);
  expect(back.status).toBe(204);
});
```

Add `categorizationSnapshotBody` (zod) to `SRV/schemas.ts`, with `splits` reusing the existing split schema. Wire the
routes and call `redetect` after both.

- [ ] **Step 6: UI types, client, hooks and contract**
  - `CategorizationSnapshot` in `UI/api/types.ts`, with `amountCents` as `CentsString`.
  - `client.recategorize` returns `{ prior }`; add `client.restoreCategorization(c, snapshot)`.
  - Add `useRestoreCategorization` using `LEDGER_WRITE`.
  - CONTRACT gets two lines:
    - `Expect<Assignable<Served<typeof recategorizeEntry>, CategorizationSnapshot>>`;
    - `Expect<Same<z.input<typeof categorizationSnapshotBody>, CategorizationSnapshot>>`.

  Run: `npm run typecheck && npm test -w @maslow/books-local -- server/test/entries.test.ts`

  Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/books-core/src/ledger/edit.ts packages/books-core/src/import/post.ts packages/books-core/src/index.ts packages/books-core/test/ledger-edit.test.ts packages/books-core/test/import-batch.test.ts apps/books-local/server/routes/entries.ts apps/books-local/server/schemas.ts apps/books-local/server/test/entries.test.ts apps/books-local/contract/api-contract.ts packages/books-ui/src/api/types.ts packages/books-ui/src/api/client.ts packages/books-ui/src/api/hooks.ts
git commit -m "feat(review): choosing a category counts as reviewed, with a restorable prior state

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 2: One-time approval of the owner's earlier import picks

**Files:**
- Create: `CORE/ledger/owner-picks.ts`
- Modify: `CORE/index.ts`, `SRV/main.ts`
- Test: `CORE-T/owner-picks.test.ts`

**Interfaces:**
- Consumes: `setReviewStatus(db, companyId, entryIds, "reviewed", actor)` (`ledger/edit.ts:293`).
- Produces:
  ```ts
  export const OWNER_PICKS_ACTOR = "wave-1-backfill";
  export async function approveEarlierOwnerPicks(db: BooksDb, companyId: string): Promise<{ updated: number; alreadyDone: boolean }>
  ```

**Rule** (spec §3, "Decision 3 applied to rows already posted"):
- In a working company (not mirror, not demo), mark `reviewed` every `unreviewed` entry that has a bank-linked line
  and `categorization_method in ('user','ai')`.
- Run once per company. The marker is the `app_settings` key `backfill.ownerPicksReviewed`, holding a JSON array of
  company ids; use the module's existing get and set helpers.
- If `setReviewStatus` refuses closed-period entries, skip them and count only those updated.

- [ ] **Step 1: Write the failing tests**

```ts
it("marks the owner's own import picks reviewed and leaves rule, matched and uncategorized rows waiting", async () => {
  const r = await approveEarlierOwnerPicks(db, companyId);
  expect(r).toEqual({ updated: 2, alreadyDone: false }); // one 'user', one 'ai'
  expect(await statusByMethod()).toEqual({ user: "reviewed", ai: "reviewed", rule: "unreviewed", matched: "unreviewed", none: "unreviewed" });
  expect(await auditActors()).toContain("wave-1-backfill");
});
it("runs only once: a later 'unreviewed' toggle by the owner is not undone", async () => {
  await approveEarlierOwnerPicks(db, companyId);
  await setReviewStatus(db, companyId, [userPickId], "unreviewed", "owner");
  expect(await approveEarlierOwnerPicks(db, companyId)).toEqual({ updated: 0, alreadyDone: true });
  expect(await reviewStatusOf(userPickId)).toBe("unreviewed");
});
it("never touches the mirror or the demo business", async () => { /* expect updated 0, alreadyDone false, no marker for them */ });
```

- [ ] **Step 2: Run and confirm failure**

Run: `npm test -w @maslow/books-core -- test/owner-picks.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement `approveEarlierOwnerPicks`.**

- [ ] **Step 4: Hook it into start-up.** In `SRV/main.ts`, after the database opens and before `listen`, call it for
  each working company. Wrap each call so a failure logs `owner-picks backfill failed: <code>` and never stops
  start-up.

- [ ] **Step 5: Run the core test, typecheck and lint. Confirm they pass.**

- [ ] **Step 6: Commit**

```bash
git add packages/books-core/src/ledger/owner-picks.ts packages/books-core/src/index.ts packages/books-core/test/owner-picks.test.ts apps/books-local/server/main.ts
git commit -m "feat(review): approve the owner's own earlier import picks once (decision 3)

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 3: Categorize for you: "Same as last time", then AI by payee group

**Files:**
- Create: `CORE/categorize/waiting.ts` (selection and grouping)
- Create: `CORE/categorize/categorize.ts` (the step)
- Modify: `CORE/settings/app-settings.ts` (`autoCategorize`)
- Modify: `CORE/index.ts`
- Modify: `UI/api/types.ts` (`AiSettings.autoCategorize`), CONTRACT if `AiSettings` is checked there
- Test: `CORE-T/categorize.test.ts`

**Interfaces:**
- Consumes:
  - `groupKey(description)` (`rules/suggest.ts:74`);
  - `recategorizeEntry` (Task 1);
  - `runAiTask(ctx, req)` (`ai/run.ts:126`);
  - `getAiSettings`, `chosenProvider`;
  - `unmatchedDeposits(db, companyId, {})` (`invoices/suggest.ts:225`);
  - `createFakeAiProvider({ answers: (req) => ... })` in tests.
- Produces:
  ```ts
  // CORE/categorize/waiting.ts
  export interface WaitingGroup {
    key: string;            // `${groupKey} (${direction})`, e.g. "GOOGLE WORKSPACE (out)"
    groupKey: string;
    direction: "in" | "out";
    count: number;
    totalCents: Cents;      // signed bank total
    entryIds: string[];
  }
  export async function waitingUncategorized(db: DbOrTx, companyId: string, today: string): Promise<WaitingGroup[]>
  // CORE/categorize/categorize.ts
  export const AUTO_METHODS = { sameAsLast: "payee", ai: "auto-ai", aiUnsure: "auto-ai-unsure" } as const;
  export const AI_GROUPS_PER_CALL = 100;
  export const autoCategorySchema: z.ZodType<{ suggestions: { group: string; ledgerName: string | null; sure: boolean; why: string }[] }>;
  export function autoCategorizePrompt(groups: readonly WaitingGroup[], ledgerNames: readonly string[]): string;
  export type CategorizeOutcome =
    | { status: "done"; sameAsLast: number; ai: number; left: number }
    | { status: "aiOff"; sameAsLast: number; left: number }
    | { status: "aiFailed"; code: AiErrorCode; sameAsLast: number; left: number };
  export async function categorizeWaiting(db: BooksDb, registry: AiRegistry | null, companyId: string, opts: { today: string }, actor: string): Promise<CategorizeOutcome>
  // AiSettings gains: autoCategorize: boolean   (default true; patchable through the existing PUT /api/ai/settings)
  ```
- Counts are entries, not groups. `left` = entries still Uncategorized after the step.
- `auto-ai-unsure` is this plan's extension of spec method `auto-ai`. It stores "not sure" without a migration (ledger
  ruling).

**Selection** (spec §5.2): posted entries that meet all of these:
- they have a bank-linked line;
- they are `unreviewed`;
- every non-bank line is on an `uncatInflow`/`uncatOutflow` ledger;
- `entry_date` is after the close date;
- the company is working (not mirror, not demo);
- the method is not `user`/`ai`;
- the entry is not the deposit of any `unmatchedDeposits(...)` row whose `bestInvoice` is non-null.

Direction comes from the bank line's sign: `in` when it is greater than 0.

**"Same as last time":**
- For each group, find the most recent `reviewed` entry, by `entry_date` then `created_at`, whose bank description has
  the same `groupKey` and the same direction, and whose category line is not an uncategorized ledger.
- Apply its category ledger to every entry in the group with method `payee`.
- One `recategorizeEntry` per entry, with splits `[{ ledgerId, amountCents: -bankTotal }]`. Never set `reviewed`.

**AI:**
- Runs only when `registry` is non-null, `settings.autoCategorize` is true, and `chosenProvider(settings, registry,
  "categorySuggestion")` is enabled. Otherwise the outcome is `aiOff` and no `ai_runs` row is written.
- The remaining groups go in chunks of `AI_GROUPS_PER_CALL`. Each chunk calls `runAiTask({db, registry, companyId,
  fileId: null}, { task: "categorySuggestion", file: null, prompt, schema: autoCategorySchema, schemaName:
  "auto_categories" })` outside any transaction.
- The ledger list is the same `suggestableLedgers` set the import suggester uses (export it from
  `import/ai/suggest.ts` if it isn't already).
- The prompt has one line per group: `- <key>: <count>, <formatCents(totalCents)>`.
- Matching:
  - group keys are matched exactly;
  - ledger names are trimmed and compared case-insensitively;
  - unknown groups or ledgers, and `null`, are ignored.
- `sure` true writes method `auto-ai`; false writes `auto-ai-unsure`.
- The first `ok:false` result stops further calls and returns `aiFailed` with its code. Groups already written stay
  written.

- [ ] **Step 1: Write the failing tests.** A helper creates a fake provider with `answers: (req) => req.task ===
  "categorySuggestion" ? answerFor(req.prompt) : undefined`, `updateAiSettings(db, { enabled: ["fake"],
  defaultProvider: "fake" }, "test")`, and `registry = createAiRegistry([fake])`.

```ts
it("same as last time takes the latest approved category for the payee and direction", async () => {
  // reviewed: "GOOGLE *WORKSPACE" -45.00 -> Software (2026-02-03); waiting: "GOOGLE *WORKSPACE" -45.00 Uncategorized
  const out = await categorizeWaiting(db, null, companyId, { today: "2026-03-10" }, "sync");
  expect(out).toEqual({ status: "aiOff", sameAsLast: 1, left: 0 });
  expect(await lineOf(waitingId)).toMatchObject({ ledgerId: software, method: "payee", reviewStatus: "unreviewed" });
});
it("a refund does not take the charge's category", async () => {
  // reviewed GOOGLE -45.00 Software; waiting GOOGLE +45.00
  expect((await categorizeWaiting(db, null, companyId, { today }, "sync")).left).toBe(1);
});
it("AI categorizes the rest; not-sure answers are stored as auto-ai-unsure", async () => {
  // answer: [{group:"FIGMA (out)", ledgerName:"Software", sure:false}, {group:"DELTA AIR (out)", ledgerName:"Travel", sure:true}]
  expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({ status: "done", sameAsLast: 0, ai: 2, left: 0 });
  expect(await methodOf(figmaId)).toBe("auto-ai-unsure");
  expect(await methodOf(deltaId)).toBe("auto-ai");
});
it("loose or invalid AI answers leave rows uncategorized", async () => {
  // ledgerName " software " -> matched; "Cash" (balance-sheet) -> ignored; group "NOT ASKED (out)" -> ignored; null -> ignored
});
it("AI off: no provider, or autoCategorize false, writes no ai_runs row", async () => { /* expect status aiOff and ai_runs count 0 */ });
it("a provider failure returns aiFailed with its code and leaves the rows untouched", async () => {
  // fake answers throw/return RATE_LIMITED via createFakeAiProvider status or answers -> expect { status: "aiFailed", code: "RATE_LIMITED", left: n }
});
it("never touches locked months, reviewed rows, owner picks, or deposits waiting for an invoice match", async () => {});
it("sends only group keys, counts, totals and ledger names", async () => {
  // capture req.prompt: expect not toContain("GOOGLE *WORKSPACE 1234 CA"), not toContain("2026-03-0"), not toContain("Mercury Checking")
});
it("splits 150 groups into two AI calls", async () => { /* expect fake called twice */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npm test -w @maslow/books-core -- test/categorize.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement `waitingUncategorized`.** Use one SQL query for the entries, with `groupKey` applied in
  TypeScript.

- [ ] **Step 4: Implement `autoCategorizePrompt` and `categorizeWaiting`.** Add `autoCategorize` to `AiSettings` (zod
  default `true`) and mirror it in `UI/api/types.ts`.

- [ ] **Step 5: Run the core test file, `npm run typecheck` and lint. Confirm they pass.**

- [ ] **Step 6: Commit**

```bash
git add packages/books-core/src/categorize packages/books-core/src/settings/app-settings.ts packages/books-core/src/import/ai/suggest.ts packages/books-core/src/index.ts packages/books-core/test/categorize.test.ts packages/books-ui/src/api/types.ts apps/books-local/contract/api-contract.ts
git commit -m "feat(categorize): same-as-last-time then AI by payee group for waiting uncategorized rows

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 4: Sync loads new statements and seeds Mercury starting balances

**Files:**
- Modify: `CORE/mercury/statement-history.ts` (new `loadNewStatements`)
- Create: `CORE/mercury/seed-opening.ts`
- Modify: `CORE/mercury/sync.ts`: only the per-account window start, so a seeded account fetches from the day after its
  opening. Phase wiring is Task 6.
- Test: `CORE-T/mercury-statements-load.test.ts` (or the existing statement-history test file), `CORE-T/seed-opening.test.ts`

**Interfaces:**
- Consumes:
  - `storeStatementChecks`;
  - `updateSourceAccount(db, companyId, id, { openingBalance: { date, amountCents } }, actor)` (`accounts/source-accounts.ts:389`);
  - the `mercury_statements` table (`endingCents` as Mercury sent it);
  - `syncScene(mock)` and `serveWorld` test support.
- Produces:
  ```ts
  export async function loadNewStatements(db: BooksDb, client: MercuryClient, companyId: string, opts: { today: string }, actor: string): Promise<StatementHistoryResult>
  export interface SeededBalance { sourceAccountId: string; date: string; amountCents: Cents }
  export async function seedStartingBalances(db: BooksDb, companyId: string, opts: { syncStart: string }, actor: string): Promise<SeededBalance[]>
  ```

**Rules:**
- `loadNewStatements`:
  - the same as `loadMercuryStatementHistory`, except that per account `since` = the day after the latest stored
    `endDate` for that account, or the company `booksStartDate` when there is none;
  - it stores nothing for an account with no new statements;
  - it throws exactly as the history loader does. Task 6 catches.
- `seedStartingBalances` covers mapped Mercury accounts whose source account:
  - is not archived;
  - has `startingBalance === null`;
  - has a ledger with no journal lines at all;
  - has a mapped Mercury row with a non-null `cardSign`.

  For each:
  - Take the latest `mercury_statements` row with `endDate < syncStart`. With none, skip.
  - The opening is dated that `endDate`.
  - Amount for checking and savings (`source = "accounts"`): `endingCents`.
  - Amount for cards (`source = "credit"`): `-endingCents`. Mercury states the amount owed as negative; an opening
    balance is the amount owed, positive.
  - `amountCents === 0n` is still recorded as seeded, and posts nothing (`replaceOpening` behaviour).
  - Owner decision 2026-11-26: Mercury's sign is trusted for checking and savings, and no per-account sign question is
    asked.
- Window: an account seeded at `E` fetches transactions from `E + 1 day`, even when that is before `syncStart`.

- [ ] **Step 1: Write the failing tests**

```ts
it("loads only statements that end after the latest stored one", async () => {
  // world: CHECKING statements ending 2026-01-31, 2026-02-28; first call stores 2; add 2026-03-31; second call stores 1
});
it("seeds a new checking account from Mercury's statement before the sync start", async () => {
  // world: new depository "mx-savings" mapped via confirmMapping {create}; statement ending 2026-02-28 endingBalance 1000.00
  expect(await seedStartingBalances(db, companyId, { syncStart: "2026-03-02" }, "mercury-sync"))
    .toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 100000n }]);
});
it("seeds a card with the amount owed as a positive opening", async () => { /* endingBalance -500.00 -> amountCents 50000n */ });
it("never seeds an account that has a starting balance, any posted row, no statement before the sync start, or no sign", async () => {});
it("a seeded account's first sync fetches from the day after the opening and ties out", async () => {
  // full syncMercury with the scene; txn dated 2026-03-01 on mx-savings is posted; account status 'synced', not 'awaitingStatement'
});
```

- [ ] **Step 2: Run and confirm they fail.**

- [ ] **Step 3: Implement `loadNewStatements`, `seedStartingBalances` and the per-account window rule.**

- [ ] **Step 4: Run these files and `test/mercury-sync.test.ts`. Confirm everything passes and no existing sync test
  changes.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-core/src/mercury/statement-history.ts packages/books-core/src/mercury/seed-opening.ts packages/books-core/src/mercury/sync.ts packages/books-core/src/index.ts packages/books-core/test/mercury-statements-load.test.ts packages/books-core/test/seed-opening.test.ts
git commit -m "feat(mercury): load only new statements; seed a new account's starting balance from Mercury

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 5: Auto-mark matching months and auto-match certain invoice payments

**Files:**
- Create: `CORE/reconcile/auto-mark.ts`, `CORE/invoices/auto-match.ts`
- Modify: `CORE/reconcile/reconcile.ts`, if `unmarkReconciled`'s audit lacks the ledger and statement balances at
  unmark (see the rule below)
- Modify: `CORE/reconcile/periods.ts` (`ReconciliationPeriod.reconciledBy: string | null`), `UI/api/types.ts`, CONTRACT
- Test: `CORE-T/auto-mark.test.ts`, `CORE-T/invoice-auto-match.test.ts`

**Interfaces:**
- Consumes:
  - `periodsBetween` / `reconcileAccounts` (`reconcile/periods.ts`, `reconcile/statements.ts`);
  - `markReconciled(db, companyId, {sourceAccountId, endDate}, actor)`;
  - `suggestDeposits`, `unmatchedDeposits`, `matchInvoicePayment` (`invoices/`).
- Produces:
  ```ts
  export const AUTO_MARK_ACTOR = "sync";
  export async function autoMarkReady(db: BooksDb, companyId: string, opts: { today: string }): Promise<{ marked: number }>
  export async function autoMatchInvoices(db: BooksDb, companyId: string, actor: string): Promise<{ matched: number }>
  // ReconciliationPeriod gains reconciledBy: string | null  ("sync" when the app marked it)
  ```

**Rules:**
- **`autoMarkReady`:**
  - Every non-archived reconcile account. Periods from the books start through the end of last month (`lastMonthEnd`
    in `dates.ts`), closed periods included. `markReconciled` allows them.
  - Each period with status `ready` is marked with actor `sync`.
  - Skip a period when the latest `reconcile.unmark` audit for that account and end date recorded a ledger balance
    equal to the period's current `ledgerCents`.
  - If the unmark audit has no balances today, extend `unmarkReconciled` to write `before: { reconciledLedgerCents,
    reconciledStatementCents }`. The test pins the behaviour, not the storage.
- **`autoMatchInvoices`:**
  - For each open invoice: `suggestDeposits(db, companyId, invoiceId)`.
  - Match only when:
    - exactly one candidate has both `mercuryMatched` and `amountEqualsRemaining` in its reasons;
    - it is the invoice's only candidate;
    - no other open invoice lists that deposit as a candidate.
  - Call `matchInvoicePayment(db, companyId, { invoiceId, bankTransactionId }, actor)`.
  - Refusals (`LINE_NEEDS_LEDGER`, `CLOSED_PERIOD`, `ALREADY_MATCHED` and so on) skip that pair and never throw.
  - The matched entry keeps `unreviewed` with method `matched`.

- [ ] **Step 1: Write the failing tests**

```ts
it("marks every ready period reconciled by 'sync' and leaves different and no-statement periods alone", async () => {
  expect(await autoMarkReady(db, companyId, { today: "2026-03-10" })).toEqual({ marked: 2 });
  expect((await reconciliationPeriods(db, companyId, checkingId, 2026, "2026-03-10"))[0]).toMatchObject({ status: "reconciled", reconciledBy: "sync" });
});
it("an owner-unmarked period stays unmarked until its books change", async () => {
  await autoMarkReady(db, companyId, { today });
  await unmarkReconciled(db, companyId, { sourceAccountId: checkingId, endDate: "2026-01-31" }, "owner");
  expect((await autoMarkReady(db, companyId, { today })).marked).toBe(0);
  // post then delete a correcting pair so the ledger balance changes and changes back? No: change it and make it match a new typed statement
  // after the ledger balance at 2026-01-31 changes and the period is 'ready' again -> marked: 1
});
it("matches a deposit Mercury links to the invoice for exactly the amount owed", async () => {
  expect(await autoMatchInvoices(db, companyId, "mercury-sync")).toEqual({ matched: 1 });
  expect(await entryOf(depositId)).toMatchObject({ method: "matched", reviewStatus: "unreviewed" });
});
it("never matches on amount and name alone, on a partial amount, or when another invoice also fits", async () => {
  // three scenes, each expect { matched: 0 }
});
it("skips a pair the matcher refuses without failing", async () => { /* invoice line with no ledger -> matched 0, no throw */ });
```

- [ ] **Step 2: Run and confirm they fail.**

- [ ] **Step 3: Implement both functions.** Add `reconciledBy` (from `reconciliations.reconciledBy`) to the period view,
  and mirror it in `UI/api/types.ts` plus its CONTRACT line.

- [ ] **Step 4: Run both test files, plus `test/reconcile.test.ts` and the invoice match tests. Run typecheck. Confirm
  they pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-core/src/reconcile packages/books-core/src/invoices/auto-match.ts packages/books-core/src/index.ts packages/books-core/test/auto-mark.test.ts packages/books-core/test/invoice-auto-match.test.ts packages/books-ui/src/api/types.ts apps/books-local/contract/api-contract.ts
git commit -m "feat(reconcile): mark months that match the bank; match certain invoice payments

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 6: One Sync runs everything in order, with the AI step last

**Files:**
- Modify: `CORE/mercury/sync.ts` (phases, `SyncDeps`, `SyncResult`, counts)
- Modify: `CORE/mercury/sync-status.ts` (`running` phase)
- Modify: `SRV/app.ts`, `SRV/main.ts`, `SRV/mercury-scheduler.ts` (one shared registry)
- Modify: `UI/api/types.ts`, CONTRACT
- Test: `CORE-T/mercury-sync.test.ts`, `SRV-T/mercury-scheduler.test.ts`

**Interfaces:**
- Consumes:
  - `loadNewStatements`, `seedStartingBalances` (Task 4);
  - `autoMarkReady`, `autoMatchInvoices` (Task 5);
  - `categorizeWaiting` (Task 3);
  - `detectCleanupTasks`.
- Produces:
  ```ts
  export interface SyncDeps { client: MercuryClient; store: FileStore; registry?: AiRegistry | null; onStep?: (step: SyncStep) => Promise<void> | void }
  export interface SyncResult { ok: boolean; accounts: SyncAccountResult[]; errorCode: string | null; message: string | null; categorize: CategorizeOutcome | null }
  // mercury_sync_runs.counts gains: statements?: number; statementsError?: string; seeded?: number; autoMarked?: number; invoicesMatched?: number; categorize?: CategorizeOutcome
  export function syncPhase(db: BooksDb, companyId: string): "sync" | "categorize" | null
  // MercurySyncStatus gains: running: "sync" | "categorize" | null; lastCategorize: CategorizeOutcome | null
  // MercurySchedulerDeps gains: registry: AiRegistry | null
  // AppOptions.ai gains: registry?: AiRegistry
  ```
- `syncPhase` is in module memory next to `singleFlight`. `getSyncStatus` reads it.

**Order inside `run`** (spec §5.1, binding):
1. `resolveSyncStart`, `planAccounts`.
2. `loadNewStatements`. A throw is caught: `counts.statementsError = code` and the run continues.
3. `seedStartingBalances({ syncStart })`.
4. `syncAccounts` (stage, rules, sign gate, auto-post).
5. `pullBooks`.
6. `autoMarkReady`.
7. `syncInvoices`, then `autoMatchInvoices` only when the invoice sync status is `ok`.
8. `summarize`, then `finish`. The run is now recorded "Synced".
9. Still inside `singleFlight`, with phase set to `"categorize"`:
   - `categorizeWaiting(db, deps.registry ?? null, ...)`;
   - then `detectCleanupTasks(db, companyId, { asOf: today })`;
   - then update `counts.categorize` on the run row, with audit action `mercury.categorize`;
   - then `result.categorize = outcome`.

   A throw in step 9 is caught and recorded as `aiFailed` with code `PROVIDER_ERROR`. It never makes `ok` false.

On a failed run (catch path), step 9 is skipped and `categorize` is null.

**Server:**
- `main.ts` builds `createAiRegistry(opts.ai?.providers ?? [])` once and passes it as `opts.ai.registry`.
- `createApp` uses `opts.ai?.registry ?? createAiRegistry(opts.ai?.providers ?? [])`.
- `mercurySyncDeps` sets `registry: opts.ai?.registry ?? null`.
- `runNow` passes `{ client, store, registry }`.

- [ ] **Step 1: Write the failing tests**, in `CORE-T/mercury-sync.test.ts` with the existing `syncScene`.

```ts
it("one sync loads statements, seeds, posts, marks matching months, matches invoices, then categorizes", async () => {
  const r = await syncMercury(s.db, { client: s.client(), store, registry }, s.companyId, { today: "2026-03-10" });
  expect(r.ok).toBe(true);
  expect(r.categorize).toMatchObject({ status: "done" });
  expect(await lastRunCounts()).toMatchObject({ statements: expect.any(Number), seeded: 0, autoMarked: expect.any(Number), invoicesMatched: 0, categorize: { status: "done" } });
});
it("with no registry the categorize step is skipped and every other step runs", async () => { /* categorize.status 'aiOff', autoMarked recorded */ });
it("an AI timeout never fails the sync", async () => { /* fake answers TIMEOUT -> ok true, categorize { status: 'aiFailed', code: 'TIMEOUT' } */ });
it("a statements failure is recorded and the transactions still post", async () => { /* mock 500 on statements -> ok true, counts.statementsError set, posted > 0 */ });
it("a second sync during categorize is refused", async () => {
  // fake answers await a gate promise; start sync A; when syncPhase(...) === "categorize", syncMercury B rejects with code SYNC_RUNNING; release gate
});
```

In `SRV-T/mercury-scheduler.test.ts`:

```ts
it("scheduled runs get the shared AI registry", async () => { /* fake provider called once by a scheduled run */ });
```

- [ ] **Step 2: Run and confirm they fail.**

- [ ] **Step 3: Implement the phase order, `syncPhase`, the counts, and the result and status fields.**

- [ ] **Step 4: Plumb the registry through server start, app and scheduler.** Update the `MercurySyncResult` and
  `MercurySyncStatus` UI types and their CONTRACT lines.

- [ ] **Step 5: Run the core sync tests, every server Mercury test (`npm test -w @maslow/books-local`) and
  typecheck. Confirm they pass.**

- [ ] **Step 6: Commit**

```bash
git add packages/books-core/src/mercury/sync.ts packages/books-core/src/mercury/sync-status.ts packages/books-core/src/index.ts packages/books-core/test/mercury-sync.test.ts apps/books-local/server/app.ts apps/books-local/server/main.ts apps/books-local/server/mercury-scheduler.ts apps/books-local/server/test/mercury-scheduler.test.ts apps/books-local/contract/api-contract.ts packages/books-ui/src/api/types.ts
git commit -m "feat(sync): one Sync loads statements, seeds, posts, marks, matches, then categorizes

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 7: Uncategorized rows stop making a cleanup task each

**Files:**
- Modify: `CORE/cleanup/detectors.ts`, `CORE/cleanup/lifecycle.ts`, if resolution lives there
- Test: `CORE-T/cleanup.test.ts` (or the existing detectors test file)

**Interfaces:**
- Produces: no new exports. `DETECTORS` no longer includes `uncategorizedBalance`.
- New rule: an open task whose kind no detector produces is resolved on the next detection. Its audit is `task.status`,
  actor `cleanup`, with `after: { status: "resolved", reason: "kindRetired" }`.
- The close checklist's "Uncategorized balance" item and `attention.uncategorizedCents` are unchanged.

- [ ] **Step 1: Write the failing tests**

```ts
it("an uncategorized entry creates no cleanup task", async () => { /* detect -> no task of kind uncategorizedBalance */ });
it("open uncategorizedBalance tasks are resolved on the next detection, audited", async () => {
  // insert an open task row of that kind (as an older version would have), detect -> status 'resolved', audit reason kindRetired
});
it("a dismissed or user-set task of a retired kind is left as it is", async () => {});
```

- [ ] **Step 2: Run and confirm they fail. Step 3: Implement. Step 4: Run the cleanup, close-checklist and dashboard
  tests; update any test that counted per-row uncategorized tasks. Confirm they pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-core/src/cleanup packages/books-core/test/cleanup.test.ts
git commit -m "feat(cleanup): stop one task per uncategorized row; retire open ones

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 8: The "Needs you" engine and route

**Files:**
- Create: `CORE/needs-you/needs-you.ts`
- Create: `SRV/routes/needs-you.ts` (mounted beside `dashboardRoutes`)
- Modify: `CORE/index.ts`, `SRV/app.ts`, CONTRACT, `UI/api/types.ts`, `UI/api/client.ts`, `UI/api/hooks.ts`,
  `UI/api/keys.ts`
- Test: `CORE-T/needs-you.test.ts`, `SRV-T/needs-you.test.ts`

**Interfaces:**
- Consumes:
  - `getSyncStatus` / the latest `mercury_sync_runs` row (with `counts.categorize`);
  - `mercury_accounts` (unmapped; `cardSign` null; `status`);
  - `listImportBatches(db, companyId, { status: "staged" })` with `getBatchReview(...).counts.total`;
  - `bankMatch`;
  - period statuses (`stale`);
  - `listTasks(db, companyId, { status: "open" })`;
  - `unmatchedDeposits`;
  - `closeChecklist`, `getCloseDate`;
  - `yearEndChecklist`;
  - `companies.taxesFiledThrough`;
  - `groupKey`.
- Produces:
  ```ts
  export type ApproveSource = "aiUnsure" | "ai" | "sameAsLast" | "rule" | "matched" | "imported";
  export interface RowGroup { key: string; label: string; direction: "in" | "out"; count: number; totalCents: Cents; entryIds: string[]; date: string | null; locked: boolean }
  export interface ApproveGroup extends RowGroup { source: ApproveSource; ledgerId: string; ledgerName: string }
  export type SyncFix = "replaceToken" | "tryAgain" | "archiveAccount" | "chooseSign";
  export type NeedsYouItem =
    | { kind: "syncProblem"; code: string; message: string; fix: SyncFix; mercuryAccountId: string | null }
    | { kind: "aiNote"; code: AiErrorCode }
    | { kind: "continueImport"; batchId: string; name: string; rows: number }
    | { kind: "newMercuryAccount"; mercuryAccountId: string; name: string }
    | { kind: "booksNotBank"; sourceAccountId: string; accountName: string; endDate: string; booksCents: Cents; bankCents: Cents; changedAfterMatch: boolean }
    | { kind: "toFix"; taskId: string; taskKind: string; title: string; journalEntryId: string | null; ledgerId: string | null; periodDate: string | null }
    | { kind: "matchPayment"; bankTransactionId: string; entryId: string; invoiceId: string; invoiceNumber: string | null; amountCents: Cents }
    | { kind: "checkAndApprove"; total: number; groups: ApproveGroup[] }
    | { kind: "needsCategory"; total: number; groups: RowGroup[] }
    | { kind: "readyToLock"; month: string; through: string }
    | { kind: "cpaReady"; taxYear: number; stepsLeft: number };
  export interface NeedsYou { items: NeedsYouItem[]; count: number; syncedAt: string | null }
  export async function needsYou(db: BooksDb, companyId: string, today: string): Promise<NeedsYou>
  ```
- Route: `GET /needs-you` returns `200 NeedsYou`.
- UI: `useNeedsYou()` with key `queryKeys.needsYou(c)`. The new `Scope` `"needsYou"` is invalidated by every ledger,
  review, task, reconcile, import, rules, close and Mercury write.

**Rules** (spec §5.3; items appear in exactly this order and are omitted when empty):
1. **`syncProblem`**, from the latest sync run when `ok` is false:
   - a token code (`UNAUTHORIZED`, `TOKEN_*` and the like, from `MercuryError`'s code list) maps to `replaceToken`;
   - anything else maps to `tryAgain`.

   Also, one item per mapped account:
   - Mercury status closed or archived: `archiveAccount`;
   - `cardSign` null: `chooseSign`.
2. **`aiNote`**, when the latest run's `counts.categorize.status === "aiFailed"`.
3. **`continueImport`**, for each staged batch (file or Mercury), oldest first. `name` = file name or `"Mercury: " +
   account name`.
4. **`newMercuryAccount`**, for each unmapped, not-ignored Mercury account.
5. **`booksNotBank`**, for each mismatched statement month from `bankMatch`, plus each `stale` period
   (`changedAfterMatch: true`).
6. **`toFix`**, for each open task, then **`matchPayment`** for each `unmatchedDeposits` row with a non-null
   `bestInvoice`.
7. **`checkAndApprove`.** Unreviewed bank entries after the books start whose category is not uncategorized.
   - Source by method:
     - `auto-ai-unsure` → `aiUnsure`;
     - `auto-ai` → `ai`;
     - `payee` → `sameAsLast`;
     - `rule` → `rule`;
     - `matched` → `matched`;
     - null or anything else → `imported`.
   - Group by `(groupKey, direction, source, ledgerId)`.
   - Order groups by source in the order listed, then by `|totalCents|` descending.
   - `date` is set only when `count === 1`.
   - `locked` = entry date ≤ close date. A group is never mixed: split locked rows into their own group.
8. **`needsCategory`.** The same grouping without source or ledger, for unreviewed bank entries still uncategorized.
9. **`readyToLock`**, for the first month after the close date (or the books start) whose last day is before `today`
   and whose `closeChecklist(db, companyId, lastDay).canClose` is true.
10. **`cpaReady`**, from Jan 1 of year Y+1, where Y = the previous calendar year, while `taxesFiledThrough` is null or
    before `Y-12-31`. `stepsLeft` = `yearEndChecklist({ taxYear: Y }).items` not ok. Shown only when `stepsLeft > 0`.

- `count` = `items.length`.
- `syncedAt` = the last ok run's `finishedAt` (ISO), or null.
- A company with no Mercury connection simply has no sync items.

- [ ] **Step 1: Write the failing tests**

```ts
it("orders every kind of item as the spec lists", async () => {
  // a scene with one of each: failed run (token), staged file batch, unmapped Mercury account, mismatched month, open task,
  // an auto-ai-unsure row, a rule row, an uncategorized row, a lockable month, a prior-year checklist with steps left
  expect((await needsYou(db, companyId, "2027-01-15")).items.map((i) => i.kind)).toEqual([
    "syncProblem", "continueImport", "newMercuryAccount", "booksNotBank", "toFix", "checkAndApprove", "needsCategory", "readyToLock", "cpaReady",
  ]);
});
it("groups rows by payee, direction, source and category, unsure AI first", async () => {
  // expect groups[0].source "aiUnsure"; a GOOGLE out (Software, ai) group of count 3 with date null and 3 entryIds
});
it("rows in a locked month are flagged locked", async () => {});
it("an empty company says nothing", async () => { expect((await needsYou(db, companyId, today)).items).toEqual([]); });
it("an AI failure adds one note after sync problems", async () => {});
it("a month is ready to lock only when its close checklist passes", async () => {});
```

Server test: `GET /needs-you` returns 200 with `items` and `count`; the mirror company returns `items: []`.

- [ ] **Step 2: Run and confirm they fail. Step 3: Implement the engine, the route, the UI types, client, hook and key,
  and the CONTRACT line `Expect<Assignable<Served<typeof needsYou>, NeedsYou>>`.**

- [ ] **Step 4: Run the core and server tests, typecheck and lint. Confirm they pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-core/src/needs-you packages/books-core/src/index.ts packages/books-core/test/needs-you.test.ts apps/books-local/server/routes/needs-you.ts apps/books-local/server/app.ts apps/books-local/server/test/needs-you.test.ts apps/books-local/contract/api-contract.ts packages/books-ui/src/api
git commit -m "feat(needs-you): one ordered list of what needs the owner

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 9: Home shows "Needs you": approve, lock, continue, fix

**Files:**
- Create: `UI/screens/home/NeedsYouList.tsx`, `UI/screens/home/needsYouText.ts`, `UI/screens/tasks/taskFix.ts`
- Modify: `UI/screens/home/HomeScreen.tsx` (the list replaces `AttentionCard` and `useMercuryAttention`; the Cash,
  Expenses, Revenue and tax cards stay below), `UI/screens/tasks/TasksScreen.tsx` (each task gets its `taskFix`
  button), `UI/screens/imports/ImportChooser.tsx` ("Continue where you left off" list from `continueImport` items)
- Test: `UI-T/home.test.tsx`, `UI-T/tasks.test.tsx`, `UI-T/imports.test.tsx`

**Interfaces:**
- Consumes:
  - `useNeedsYou` (Task 8);
  - `POST /entries/review {entryIds, status: "reviewed"}` (existing `useSetReviewStatus`, or the existing review hook
    name);
  - the close route and hook used by `CloseDialog`.
- Produces: `taskFix(task: { kind: string; journalEntryId: string | null; ledgerId: string | null; periodDate: string |
  null }): { label: string; to: string }`. Task 10 reuses the group row component.

**Copy** (spec §5.3, exact):
- the heading "Needs you";
- "Continue where you left off: {name}, {N} rows";
- "Add {account}" / "Don't sync";
- "{Account}, {Month}: books ${x}, bank ${y}" with [Fix];
- "{N} categorized for you: check and approve" with [Approve all {N}];
- group buttons [Approve {count}] and [Change];
- source labels: "AI · not sure", "AI", "Same as last time", "Your rule", "Matched", "Imported";
- "{N} need a category";
- "{Month} is ready to lock" with [Lock {Month}];
- "Ready for your CPA: {N} steps left";
- "AI couldn't categorize this time ({reason}). These are below as 'Needs a category'.";
- "In a locked month. Unlock to change";
- the empty state "All caught up. Synced {time}." (`syncedWhen` from `syncText.ts`).

Sync fixes:

| Fix | Label | Goes to |
|---|---|---|
| `replaceToken` | Replace token | Settings, Mercury section |
| `tryAgain` | Try again | runs `useSyncMercury` |
| `archiveAccount` | Archive it | Accounts, that account |
| `chooseSign` | Choose | Settings, Mercury account row |

`taskFix` destinations (spec §5.5):

| Kind | Goes to |
|---|---|
| `cardPaymentToCardPayable` | the card-payments screen route |
| `clearingBalanceNonZero` | transfer matching filtered to the ledger |
| `debtWithoutOrigination` | Accounts, add form, with the label "Add the loan" |
| `automatedEquityCategorization` | the entry panel |
| `mercuryChangedAfterPost` | the entry panel |
| `mercuryStatementMismatch` | Reconciliation at `periodDate` |

Use the app's existing route paths; read them from `routes.tsx`.

- [ ] **Step 1: Write the failing UI tests**

```tsx
it("lists items in the engine's order with the spec's words", async () => { /* mock GET /needs-you; expect headings in order */ });
it("Approve 3 sends the group's entry ids", async () => {
  // click "Approve 3" -> calls contains { method: "POST", path: `/api/companies/${WORKING.id}/entries/review`, body: { entryIds: [a,b,c], status: "reviewed" } }
});
it("Approve all sends every waiting entry id", async () => {});
it("a locked group shows the locked note and no buttons", async () => {});
it("Lock November closes through 2026-11-30", async () => {});
it("an empty list says All caught up", async () => { expect(screen.getByText(/All caught up\. Synced/)).toBeInTheDocument(); });
it("every cleanup task kind has its own fix link", async () => { /* TasksScreen: each kind -> href */ });
```

- [ ] **Step 2: Run and confirm they fail. Step 3: Implement. Step 4: Run the UI test files and typecheck. Confirm they
  pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-ui/src/screens/home packages/books-ui/src/screens/tasks packages/books-ui/src/screens/imports/ImportChooser.tsx packages/books-ui/test/home.test.tsx packages/books-ui/test/tasks.test.tsx packages/books-ui/test/imports.test.tsx
git commit -m "feat(home): Needs you list with approve, lock, continue and real task fixes

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 10: Change or pick a category in the list, with Undo and "Always do this"

**Files:**
- Create: `CORE/categorize/owner-pick.ts`
- Modify: `SRV/routes/entries.ts`, `SRV/schemas.ts`, CONTRACT, `UI/api/*`, `UI/screens/home/NeedsYouList.tsx`
- Modify: the category pick on the Transactions screen and in the entry panel (the callers of `useRecategorize`). After
  a pick, show the toast "Saved. Undo"; Undo calls `useRestoreCategorization` with the returned `prior` (spec C3).
- Test: `CORE-T/owner-pick.test.ts`, `SRV-T/entries.test.ts`, `UI-T/home.test.tsx`, `UI-T/transactions.test.tsx`

**Interfaces:**
- Consumes:
  - `recategorizeEntry(..., { reviewed: true })` and `restoreCategorization` (Task 1);
  - `ruleFromCategorization`, `saveRule`, `deleteRule` (`rules/`).
- Produces:
  ```ts
  export async function categorizeEntries(db: BooksDb, companyId: string, input: { entryIds: string[]; ledgerId: string; makeRule: boolean }, actor: string): Promise<{ prior: CategorizationSnapshot[]; ruleId: string | null }>
  export async function undoCategorizeEntries(db: BooksDb, companyId: string, input: { prior: CategorizationSnapshot[]; ruleId: string | null }, actor: string): Promise<void>
  ```
- Routes:
  - `POST /entries/categorize` with body `{entryIds, ledgerId, makeRule}`, responding `200 {prior, ruleId}`;
  - `POST /entries/categorize/undo` with body `{prior, ruleId}`, responding `204`.

**Rules:**
- `categorizeEntries`:
  - one transaction;
  - each entry is recategorized to the single ledger, with splits `[{ledgerId, amountCents: -bankTotal}]` and
    `reviewed: true`;
  - an entry in a closed period fails the whole call with `CLOSED_PERIOD`.
- With `makeRule`, save the rule from `ruleFromCategorization(db, companyId, entryIds[0]).suggested`, using the chosen
  `ledgerId`. The rule's direction comes from that entry.
- `undoCategorizeEntries` restores every snapshot and deletes the rule (when non-null) in one transaction.
- UI:
  - [Change] opens the ledger picker the Transactions screen already uses, with an "Always do this" checkbox;
  - a pick in "Needs a category" uses the same call;
  - success shows the toast "Saved. Undo", whose action calls the undo route.

- [ ] **Step 1: Write the failing tests**

```ts
it("categorizes a group, approves it, and optionally makes a rule with the row's direction", async () => {
  const r = await categorizeEntries(db, companyId, { entryIds: [a, b], ledgerId: software, makeRule: true }, "owner");
  expect(r.prior).toHaveLength(2);
  expect(await statuses([a, b])).toEqual(["reviewed", "reviewed"]);
  expect((await listRules(db, companyId))[0].match.direction).toBe("out");
});
it("undo restores both rows and removes the rule", async () => {});
it("refuses the whole group when any row is in a locked month", async () => {});
```

UI test: click [Change], pick "Software", tick "Always do this", and expect a POST to `/entries/categorize` with
`makeRule: true`. Clicking Undo on the toast POSTs `/entries/categorize/undo` with the returned `prior` and `ruleId`.

- [ ] **Step 2: Run and confirm they fail. Step 3: Implement. Step 4: Run the core, server and UI tests and typecheck.
  Confirm they pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-core/src/categorize/owner-pick.ts packages/books-core/src/index.ts packages/books-core/test/owner-pick.test.ts apps/books-local/server/routes/entries.ts apps/books-local/server/schemas.ts apps/books-local/server/test/entries.test.ts apps/books-local/contract/api-contract.ts packages/books-ui/src/api packages/books-ui/src/screens/home packages/books-ui/test/home.test.tsx
git commit -m "feat(categorize): change or pick a group's category with Undo and Always do this

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

---

### Task 11: The header Sync, and the old controls go

**Files:**
- Create: `UI/components/shell/SyncButton.tsx` (replaces `SyncIndicator.tsx`; delete that file and its uses)
- Delete: `UI/screens/reconciliation/MercuryStatements.tsx`, and its use in `ReconciliationScreen.tsx`
- Modify:
  - `UI/components/shell/AppShell.tsx`;
  - `UI/screens/reconciliation/ReconciliationScreen.tsx` (no "Mark reconciled"; "Matches the bank ✓ (marked by Sync)"
    when `reconciledBy === "sync"`; Unmark stays for marked periods; `NoStatementsNote` copy);
  - `UI/screens/tasks/TasksScreen.tsx` (no "Re-check now");
  - `UI/screens/settings/mercury/SyncStatus.tsx` (no "Sync now");
  - `UI/screens/settings/mercury/AccountMapping.tsx` (no "Refresh accounts from Mercury", no per-row "Check again");
  - `UI/screens/settings/mercury/MercurySection.tsx` and the AI settings section (the switch "Categorize new
    transactions with AI");
  - `UI/screens/settings/mercury/TokenDialog.tsx` (start the first sync after saving);
  - `UI/screens/onboarding/StepBringData.tsx` (no "Sync now");
  - remove UI hooks and client methods left unused: `useRefreshMercuryAccounts`, `useDetectMercurySign`,
    `useLoadMercuryStatements`, `useRefreshTasks`, `useMarkReconciled`, if unused. Server routes stay;
  - `README.md` (the Sync section).
- Test: `UI-T/shell.test.tsx`, `UI-T/sync-status.test.tsx`, `UI-T/reconciliation.test.tsx`, `UI-T/tasks.test.tsx`,
  `UI-T/mercury-settings.test.tsx`, `UI-T/onboarding.test.tsx`, `UI-T/account-mapping.test.tsx`
- e2e: update every spec that clicks a removed control (`grep -rn "Sync now\|Refresh accounts\|Check signs\|Load
  statements\|Mark reconciled\|Re-check now" apps/books-local/e2e`), so the count stays 25 and green.

**Copy** (spec §5.1, exact):
- header button "Sync"; while running "Syncing…", or "Categorizing…" when `status.running === "categorize"`;
- beside it "Synced {syncedWhen}";
- after a failed last run "Sync stopped. See Needs you", linking to `/`;
- "Needs you · {count}" linking to `/`, hidden when count is 0;
- after a token is saved: "Connected. {N} accounts, {M} transactions waiting for your OK." with the button "See what
  needs you":
  - N = `result.accounts.length`;
  - M = the sum of `posted + needsReview` over accounts.

The header shows only for a connected working business. The Sync button is `aria-disabled` while the mutation is
pending or `running` is non-null.

- [ ] **Step 1: Write the failing UI tests**

```tsx
it("the header has one Sync button that shows Syncing… and is aria-disabled while running", async () => {});
it("the header shows Needs you · 3 from the list", async () => {});
it("Reconciliation has no Mark reconciled or Load statements, and says marked by Sync", async () => {
  expect(screen.queryByRole("button", { name: "Mark reconciled" })).toBeNull();
  expect(screen.getByText("Matches the bank ✓ (marked by Sync)")).toBeInTheDocument();
});
it("Cleanup, Settings and onboarding no longer offer Re-check now, Sync now, Refresh accounts or Check again", async () => {});
it("saving a token starts a sync and says Connected. 2 accounts, 14 transactions waiting for your OK.", async () => {});
it("the AI switch saves autoCategorize", async () => { /* PUT /api/ai/settings body { autoCategorize: false } */ });
```

- [ ] **Step 2: Run and confirm they fail. Step 3: Implement the changes and removals. Step 4: Run the UI tests,
  typecheck, lint and the e2e specs you touched. Confirm they pass.**

- [ ] **Step 5: Commit**

```bash
git add packages/books-ui/src packages/books-ui/test apps/books-local/e2e README.md
git commit -m "feat(sync): one header Sync; remove the manual sync, statement and re-check controls

Authored-By: Rakesh David <rakesh@maslow.ai>"
```

(Before committing, `git status` must show only files this task touched. Stage directories only after checking that.)

---

### Task 12: e2e journeys, Sync then approve, and All caught up

**Files:**
- Modify: `CORE/ai/fake.ts`. `fakeAnswersFromDir` answers a request with no file from `<dir>/<schemaName>.json` when
  that file exists, or `undefined` as before.
- Modify: `E2E/synth-files.ts`, adding `writeSchemaAnswer(aiDir: string, schemaName: string, value: unknown): Promise<void>`
- Create: `E2E/needs-you.spec.ts`
- Test: `CORE-T/ai-fake.test.ts` (or the existing fake test)

**Interfaces:**
- Consumes:
  - the e2e fixtures (`test.use({ mercury: true })`, `serveWorld`, `useTestProvider`);
  - Task 3's schema name `"auto_categories"`.

- [ ] **Step 1: Write the failing core test**

```ts
it("a file-less request is answered from <schemaName>.json", async () => {
  // write dir/auto_categories.json; provider.run({ file: null, schemaName: "auto_categories", ... }) -> ok with that value
});
```

- [ ] **Step 2: Run, implement, and confirm it passes.**

- [ ] **Step 3: Write two e2e journeys in `E2E/needs-you.spec.ts`**
  - **13. "Sync categorizes new transactions and you approve them."**
    1. Mercury world with three new checking transactions from two payees.
    2. Turn on the test AI provider.
    3. `writeSchemaAnswer(app.aiDir, "auto_categories", {...})` naming both groups.
    4. Click the header "Sync".
    5. Expect Home "3 categorized for you: check and approve" and a label "AI".
    6. Click "Approve all 3".
    7. Expect "All caught up. Synced".
  - **14. "Change a group with Always do this, then Undo."**
    1. Same scene.
    2. [Change], choose a ledger, tick "Always do this".
    3. Expect the rule on Rules.
    4. Click Undo.
    5. Expect the rule gone and the group back.

- [ ] **Step 4: Run the whole e2e suite**

Run: `npm run e2e -w @maslow/books-local`. Expected: `27 passed`.

- [ ] **Step 5: Run every suite once, and write the results to
  `.superpowers/sdd/2026-11-26-wave-1-sync-and-needs-you/final-suites.log`**

The suites are `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e -w @maslow/books-local`. Expected: all
green, with core, local and screen counts no lower than at the start except tests removed with retired controls, each
named in the task's report.

- [ ] **Step 6: Commit**

```bash
git add packages/books-core/src/ai/fake.ts packages/books-core/test/ai-fake.test.ts apps/books-local/e2e/synth-files.ts apps/books-local/e2e/needs-you.spec.ts
git commit -m "test(e2e): sync then approve, and change with Always do this

Authored-By: Rakesh David <rakesh@maslow.ai>"
```
