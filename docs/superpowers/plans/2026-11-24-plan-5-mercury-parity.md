# Plan 5: Mercury parity by Dec 31 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the last gaps between Maslow Books and Mercury Books before Mercury Books starts charging on 2026-12-31:
- AI provider adapters that work in a real run (live checks of 2026-11-24 found them broken);
- invoices synced from Mercury Invoicing, then matched to deposits;
- reconciliation, tags, XLSX export and Mercury receipt links;
- a worksheet for the 74 old card-payment tasks;
- the D-U-N-S Number;
- the two dated Plan 3 follow-ups;
- the §12.5 workflow proof.

**Architecture:**
- Every feature sits on tables and services that already exist (`mercury_statements`, `import_batches`, `payment_applications`, `tags`/`line_tags`, `recategorizeEntry`, `postPriorPeriodCorrection`, the Mercury client).
- New engine code lives in books-core under one folder per feature. Express routes stay thin.
- books-ui gets one screen per feature and one XLSX writer, and never imports books-core.
- Four pre-numbered migrations, run in order.

**Tech Stack:** Node ≥ 24.2, TypeScript strict, Drizzle over PGlite, Express, React + React Query, Vitest, Playwright, Biome. New
dependency: `write-excel-file@4.1.1` (books-ui).

**Spec:** `docs/superpowers/specs/2026-11-24-plan-5-mercury-parity-design.md` (the "design"). It extends
`docs/superpowers/specs/2026-11-21-maslow-books-local-design.md` (the "base spec": §11 Screens, §12 Proof) and
`docs/superpowers/specs/2026-11-22-onboarding-import-and-tax-ready-design.md` (the "onboarding spec": §7.7, §9, §10).
Carry-overs come from the Plan 2, 3 and 4 outcome docs in `docs/superpowers/plans/`.

## Global Constraints

Hard project rules (verbatim, owner):
- no `any`;
- functions about 50 lines or fewer;
- no `new Date("YYYY-MM-DD")`;
- books-ui never imports books-core at runtime;
- every write audited and the mirror company refused (READ_ONLY_COMPANY);
- tests never touch `.data/` and never call real Mercury, Keychain or AI vendors;
- tokens, keys, TINs and EINs never appear in logs, audit rows, responses, errors or the client unless masked;
- new company-scoped tables go on the demo-reset list with a coverage test;
- the next migration number follows the latest in `packages/books-core/drizzle`;
- existing design tokens, no restyle.

Carried from Plans 3a–4:
- **Money:** bigint cents in TypeScript. JSON cents are integer strings in fields ending `Cents`. The only float is an XLSX cell (Task 16).
- **Dates:** ISO strings with string date math; `localToday` (`packages/books-core/src/dates.ts`) is the one "today".
- **Locking:** `CLOSED_PERIOD` and the `TAXES_FILED` floor are never bypassed.
- **Contract:** every new JSON shape is added to the type-only contract test `apps/books-local/contract/api-contract.ts` (`Expect<Assignable<Served<typeof fn>, UiType>>`).
- **Server:** loopback-only, with the existing Host/Origin guard. New error classes are mapped in `apps/books-local/server/errors.ts` with their codes, never their inputs.
- **Migrations:** `0028_invoice_sync` (Task 5), `0029_reconciliations` (Task 6), `0030_payment_application_matches` (Task 10), `0031_business_profile_duns` (Task 18).
  - Generate each with drizzle-kit from `schema.ts` on top of the previous one. These three tasks run in order, never in parallel (snapshots collide).
  - `test/migrations.test.ts` gains an upgrade test per migration (it applies to a database at the previous migration with rows in it).
- **Real-data input classes:** every task names the ones it meets. The owner's books have:
  - 18 Mercury-native source accounts;
  - 4 years of history (Nov 2022 → today), closed through 2025-12-31;
  - Mercury statements (monthly depository; card cycles that don't end at month end);
  - about 112 open cleanup tasks, 74 of them `cardPaymentToCardPayable`.
- **UI:** status always as text; every control keyboard-operable and labelled; dialogs trap focus, close on Esc and return focus; one `h1` per screen; Mercury-mirror screens show no write controls.
- **Commits:** Conventional Commits, each ending with the line `Authored-By: Rakesh David <rakesh@maslow.ai>`.
  - Stage only `maslow-books/` paths, by explicit path.
  - Never stage `design-lab/`, `.claude/` or `../client/`.
- **Shared tree:** `packages/books-core/src/cli.ts` carries the owner's uncommitted mode change (100644 → 100755).
  - Keep it in the working tree and never stage it. Task 1 is the only task that edits `cli.ts`.
  - It stages the content only, with `git -c core.fileMode=false add packages/books-core/src/cli.ts`, and says so in the commit body.
- **Real Mercury, copy first (owner consent 2026-11-24):** the first real run of the statement history (Task 7) and of the invoice sync (Task 5) is a controller step. It runs read-only against Mercury into a **copy** of `.data`, and the results are shown to the owner before anything touches the real `.data/`. No implementer runs either against real Mercury.
- **Checks before each commit:** `npm test -w <touched workspace>`, `npm run typecheck`, `npm run lint`.

## Review Focus

1. **Card statements that close mid-month** (Mercury card cycles, 4 years of them). A period is keyed by its statement end date, and the
   ledger is compared at that date, never at month end. A month can hold two periods.
   *Pinned in:* Task 6 `a card statement ending on the 14th compares the ledger on the 14th`.
2. **A reconciled period that moves later.** An undone batch, a late sync row or a correction dated inside the period must show
   "Changed since reconciled" and count again on Home, not stay green.
   *Pinned in:* Task 6 `a posting dated inside a reconciled period makes it stale`.
3. **Loading 4 years of Mercury statements must not flood Cleanup tasks.** History statements that disagree are a reconciliation
   finding, not ~18 × 48 cleanup tasks.
   *Pinned in:* Task 7 `history statements before the sync start raise no mismatch task`.
4. **The 74 card-payment tasks span closed and open years.**
   - A 2022–2025 one goes through a correction, a 2026 one is recategorized in place, never both.
   - Recording the same task twice is refused.
   - *Pinned in:* Task 12 `an open-period task is recategorized to 19300, not corrected` and `a resolved task can't be recorded again`.
5. **One invoice, two sources.** Every invoice in the Nov 21 export also exists in Mercury Invoicing. The sync must adopt it, not
   add a second copy that could take a second payment.
   *Pinned in:* Task 5 `an exported invoice with the same number is adopted, not duplicated`.

---

## Task order and independence

| Task | What | Depends on | Can run in parallel with |
|---|---|---|---|
| 1 | `backfillFromMirror` in the Dec 28 refresh (**due before 2026-12-28**) | — | everything |
| 2 | Mercury-comparison e2e on any date (**due before 2026-12-31**) | — | everything |
| 3 | AI provider adapters work for real | — | everything |
| 4 | Carried parity fixes (close link, Try again, "no tax line") | — | everything |
| 5 | Invoice sync from Mercury + migration 0028 | — | 1–4, 7, 12–14, 17 |
| 6 | Reconciliation engine + migration 0029 | 5 (migration order) | 7, 12–14, 17 |
| 7 | Mercury statement history | — | 1–6, 12–14, 17 |
| 8 | Register and diff finder | 6 | 7, 10–17 |
| 9 | Reconciliation screen, Home count, close line | 6, 7, 8 | 10–17 |
| 10 | Invoice matching engine + migration 0030 | 5, 6 (migration order) | 7–9, 12–17 |
| 11 | Invoices screen (sync button, suggestions, match) | 5, 10 | 12–17 |
| 12 | Card-payment worksheet engine | — | 1–11, 14–17 |
| 13 | Card-payment worksheet screen | 12 | 14–17 |
| 14 | Tags engine | — | 1–13, 17 |
| 15 | Tags UI | 14 | 16, 17 |
| 16 | XLSX export | 14 (Tags column) | 15, 17 |
| 17 | Mercury receipt links | — | everything |
| 18 | D-U-N-S Number + migration 0031 | 10 (migration order) | 11–17 |
| 19 | §12.5 e2e: reconcile a month, match an invoice payment | 9, 11 | 18 |

"Parallel" means there is no interface dependency. Parallel tasks still append to the same shared files, so expect additive merge conflicts in:
- `api-contract.ts`;
- books-ui `api/types.ts`, `client.ts`, `hooks.ts` and `nav.ts`;
- `server/app.ts` and `server/errors.ts`;
- `books-core/src/index.ts`.

---

### Task 1: `backfillFromMirror` in the Dec 28 refresh (before 2026-12-28)

**Real data:** the Dec 28 export goes into the mirror only (Plan 3 ruling 14). The working books' synced rows (Nov 22 onward)
get Mercury's categorizations from the refreshed mirror wherever a daily pull missed them.

**Files:**
- Modify `packages/books-core/src/cli.ts` (new `backfill` command; usage text), `README.md` ("Dec 28 refresh").
- Modify `packages/books-core/test/cli.test.ts`. Move the mirror-plus-synced-row setup from `test/mercury-shadow.test.ts` (`describe("backfillFromMirror")`) into `test/helpers.ts` as `seedSyncedWithMirror(db)`.

**Interfaces:**
- Consumes `backfillFromMirror(db, companyId, mirrorCompanyId): Promise<{ filled: number }>` (`src/mercury/books-pull.ts`) and the CLI's role lookup.
- Produces the command `books backfill [--data-dir <dir>]`:
  - It finds the working and mirror companies by `mercury_role`, calls `backfillFromMirror`, prints `Filled <n> Mercury categorizations from the mirror`, and exits 0.
  - With no mirror it prints `books: no Mercury mirror in this data folder` and exits 1.

- [ ] **Step 1: Write the failing tests** in `cli.test.ts`:
  - `books backfill fills the comparison from the mirror`: after `seedSyncedWithMirror`, the output contains `Filled 1`, and `mercury_books_categorizations` has one row with `source 'mirror'`.
  - `books backfill twice fills nothing the second time`: the second run prints `Filled 0`.
  - `books backfill without a mirror exits 1`.
- [ ] **Step 2:** `npm test -w packages/books-core -- cli` → the three FAIL (unknown command).
- [ ] **Step 3:** Add the `backfill` case and usage line.
  - README: insert step **5a** after "import --mode mirror": `npm run books -w packages/books-core -- backfill`, with "keep the output for the owner".
  - Renumber nothing else.
- [ ] **Step 4:** `npm test -w packages/books-core`, typecheck, lint pass.
- [ ] **Step 5:** Stage `cli.ts` with `git -c core.fileMode=false add` (content only; the owner's mode change stays unstaged). Check that `git diff --cached --summary` shows no mode change. Commit `feat(core): books backfill fills the Mercury comparison from the refreshed mirror`, with a body that says the owner's mode change was left unstaged.

### Task 2: The Mercury-comparison e2e runs on every date (before 2026-12-31)

**Files:** Modify `packages/books-core/src/mercury/shadow.ts`, `packages/books-core/test/mercury-shadow.test.ts`, `apps/books-local/e2e/mercury.spec.ts`.

**Interfaces:**
- Produces `shadowComparison(db, companyId, opts: { from?: string; to?: string; filter?: ShadowFilter; today?: string })`, where `today` defaults to `localToday()`.
  - `frozenState` takes `today` and freezes on `MERCURY_BOOKS_END` when `today > MERCURY_BOOKS_END`.
- No route change: the route keeps calling it without `today`.

- [ ] **Step 1: Write the failing tests** in `mercury-shadow.test.ts`:
  - `the comparison is live on 2026-12-15`: `frozenOn === null`.
  - `the comparison freezes after the end date`: `today: "2027-01-02"` → `frozenOn === "2026-12-31"`, and the stored rows are still compared (`compared > 0`).
- [ ] **Step 2:** Run → FAIL (`today` ignored).
- [ ] **Step 3:** Thread `today` through. Then rewrite e2e test 8:
  - Delete `test.skip` and the hand-built `today()`. Import `localToday` and `MERCURY_BOOKS_END` from `@maslow/books-core`.
  - Sync as now, then branch on `localToday() > MERCURY_BOOKS_END`:
    - **after the end date:** click "Pull again" (the daily sync no longer pulls) and expect the note `Mercury Books ended on December 31, 2026; this comparison is final.`;
    - **both branches:** the existing headline, "Use Mercury's" and Transactions assertions.
- [ ] **Step 4:** `npm test -w packages/books-core -- mercury-shadow` passes. `npm run e2e -- mercury` passes; today's date exercises the live branch.
- [ ] **Step 5:** Commit `test(e2e): the Mercury comparison workflow runs after Books ends instead of skipping`.

### Task 3: AI provider adapters work for real

**Evidence:** the owner-consented live checks of 2026-11-24, `docs/research/2026-11-ai-cfo-feasibility-and-pmf.md` §1.1 on branch
`docs/ai-cfo-feasibility-pmf`:
- **row 1:** every Claude Code run fails while the status says connected;
- **row 5:** `STRIP_ENV` misses `ANTHROPIC_BASE_URL`;
- **row 7:** Codex loads `~/.codex/config.toml`, giving 400 `model_not_found` and starting the owner's MCP servers;
- **row 9:** Gemini `run()` maps a 400 `API_KEY_INVALID` to `PROVIDER_ERROR`.

**Real data:** the owner's own `~/.codex/config.toml`, MCP servers and skills, and a shell that may export gateway variables.

**Files:**
- Modify `packages/books-core/src/ai/schema.ts`, `src/ai/cli/{claude-code.ts,codex.ts}`, `src/ai/api/gemini.ts`, `src/ai/{registry.ts,usage.ts,run.ts,types.ts}`.
- Modify `apps/books-local/server/routes/ai.ts` (+ `server/test/ai.test.ts`), `contract/api-contract.ts`, books-ui `api/*`, `screens/settings/ai/*`.
- Tests: `test/ai-claude-code.test.ts`, `test/ai-codex.test.ts`, `test/ai-gemini.test.ts`, `test/ai-framework.test.ts`, books-ui `test/ai-providers.test.tsx`.

**Interfaces:**
- `withoutDialect(schema: object): object` in `schema.ts` drops the top-level `$schema` key.
  - Claude Code's `--json-schema` uses `withoutDialect(toStrictJsonSchema(...))`; `gemini.ts`'s `responseSchema` uses the same helper instead of its own copy.
  - Codex and OpenAI are unchanged (Codex passed live with it).
- `codexArgs` adds `--ignore-user-config` (documented in `codex exec --help` 0.145.0, live-checked 3 of 3) right after `exec`. The status probe is unchanged.
- Claude Code's environment filter becomes `stripEnv(name: string): boolean`. It is true for the existing list plus every name matching:
  - `/^ANTHROPIC_(.*_)?BASE_URL$/`;
  - `/^ANTHROPIC_(.*_)?AUTH_TOKEN$/`;
  - `/^ANTHROPIC_(.*_)?API_KEY$/`;
  - `ANTHROPIC_CUSTOM_HEADERS`;
  - `/^CLAUDE_CODE_USE_/`.
  - This covers the documented `ANTHROPIC_BASE_URL` and the Bedrock, Bedrock Mantle, Vertex, Google Cloud, AWS and Foundry `*_BASE_URL` variables (code.claude.com/docs/en/env-vars).
  - Proxy and CA variables (`HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`) are kept: they are the owner's network setup and don't change the destination.
  - It applies to the run and to `claude auth status`.
- Gemini `run()`: on an HTTP 400 whose error carries no reason, it calls the key check (`GET /v1beta/models`) once.
  - `keyInvalid` → `AUTH_FAILED`; anything else → `PROVIDER_ERROR`.
- "Connected" (design P5-16):
  - `ProviderListing` gains `lastRun: { ok: boolean; errorCode: AiErrorCode | null; at: string } | null`, the latest `ai_runs` row.
  - `testProviderRun(ctx: AiRunContext, providerId: ProviderId): Promise<AiRunResult<{ ok: true }>>` sends one tiny text-only request through the same schema and argv path as a real task, recorded in `ai_runs` as task `connectionTest`. `AiRequest.task` widens to `AiTask | "connectionTest"`; per-task overrides keep using `AI_TASKS` only.
  - Route `POST /ai/providers/:id/test`.
  - Settings shows "Connected · last run failed (<code>) on <date>" when `lastRun.ok` is false, and a "Test a run" button.

- [ ] **Step 1: Write the failing tests:**
  - `the Claude Code --json-schema argument has no $schema key`.
  - `the Gemini response schema still has no $schema key` (now through `withoutDialect`).
  - `codex exec argv carries --ignore-user-config once, before the prompt`.
  - `Claude Code runs and auth status without ANTHROPIC_BASE_URL, the Bedrock, Vertex and Foundry base URLs, ANTHROPIC_CUSTOM_HEADERS or CLAUDE_CODE_USE_*`, and with `HTTPS_PROXY` kept.
  - `a Gemini run answered 400 with an array body maps to AUTH_FAILED when the key check says API_KEY_INVALID`, with exactly one extra request.
  - `…and to PROVIDER_ERROR when the key check passes`.
  - `listProviders shows the last run's failure`.
  - `Test a run records a connectionTest run and returns its outcome` (fake provider).
  - UI: `a provider whose last run failed says so beside Connected`; `Test a run shows the outcome`.
- [ ] **Step 2:** `npm test -w packages/books-core -- ai` → FAIL.
- [ ] **Step 3:** Implement. Tests use the existing fake runners and fetches only; no real CLI, API or Keychain.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `fix(ai): Claude Code, Codex and Gemini adapters work in a real run; show the last run beside Connected`.

### Task 4: Carried parity fixes

**Real data:**
- The close dialog's uncategorized count includes journal-only activity (manual entries, corrections) that the Transactions filter can't show.
- Tax mapping on the working books.

**Files:**
- Modify `packages/books-ui/src/screens/settings/CloseDialog.tsx`, `packages/books-ui/src/screens/taxes/TaxMappingScreen.tsx`, `packages/books-core/src/tax/year-end.ts`.
- Tests: `packages/books-ui/test/settings.test.tsx`, `test/taxes.test.tsx`, `packages/books-core/test/` (the year-end test that asserts the uncounted note).
- Before editing, grep `packages/*/test` and `apps/books-local/e2e` for `no tax category` and update every hit.

**Interfaces:**
- `itemLink` for `uncategorized` → `{ to: "/reports/general-ledger?from=<from>&to=<to>", label: "View in General ledger" }`, the Plan 4 Year end pattern.
- Tax mapping shows a `mapping.error` through `useLoadFailure([mapping])` + `LoadFailureAlert` (with Try again), not a bare `ErrorAlert`.
- The uncounted note copy becomes:
  - `1 account with activity in <y> has no tax line, so it isn't counted: <names>.`
  - `<n> accounts with activity in <y> have no tax line, so they aren't counted: <names>.`

- [ ] **Step 1: Write the failing tests:**
  - `close dialog links uncategorized to the General ledger for the window` (href `/reports/general-ledger?from=2026-01-01&to=2026-10-31`);
  - `a failed tax-mapping load offers Try again and refetches` (the second fetch succeeds → the table shows);
  - `the uncounted note says "no tax line"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the three changes.
- [ ] **Step 4:** books-ui and books-core tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `fix: close dialog links to the General ledger; Tax mapping retries; "no tax line" wording`.

### Task 5: Invoice sync from Mercury Invoicing

**Why now:** the owner sent Mercury invoices after Nov 21 that will be paid in November or December (owner, 2026-11-24). Matching
(Tasks 10–11) and the §12.6 month need them in the books.

**Real data:**
- Every invoice in the Nov 21 export also exists in Mercury Invoicing, so it must not be duplicated.
- New invoices since Nov 21.
- Cancelled invoices.
- Invoices paid by card charge or marked paid by hand (no bank row).
- A Read Only token that may not be allowed to read Invoicing (Mercury documents no scopes for `/ar/*`).

**Files:**
- Create `packages/books-core/src/mercury/invoices-sync.ts`, `packages/books-core/test/mercury-invoices-sync.test.ts`.
- Modify `src/db/schema.ts`, `src/mercury/sync.ts` (call it after posting; non-fatal), `src/index.ts`, `test/migrations.test.ts`, `test/support/mock-server.ts` (AR routes).
- Modify `apps/books-local/server/routes/invoices.ts` (+ `server/test/invoices-tags.test.ts`), `contract/api-contract.ts`.
- Migration `drizzle/0028_invoice_sync.sql`.

**Interfaces:**
- Mercury endpoints (design §7; docs.mercury.com/reference/listinvoices, /getinvoice, /listinvoicepayments, /listcustomers):
  - `GET /ar/customers` and `GET /ar/invoices` (cursor: `limit` ≤ 1000, `start_after` = `page.nextPage`);
  - `GET /ar/invoices/{id}` (`lineItems`);
  - `GET /ar/invoices/{id}/payments`.
- Migration 0028:
  - `invoices` gains `ext_ar_id text` (unique per company), `ar_status text`, `ar_payments jsonb`, `ar_updated_at timestamptz`;
  - `customers` gains `ext_ar_id text` (unique per company);
  - both tables are already on the demo-reset list.
- ```ts
  type InvoiceSyncResult =
    | { status: "ok"; customers: { created: number; updated: number };
        invoices: { created: number; updated: number; adopted: number; unchanged: number; skipped: { invoiceNumber: string; reason: "currency" }[] } }
    | { status: "unavailable"; reason: "forbidden" | "notFound"; message: string };
  syncMercuryInvoices(db: BooksDb, client: MercuryClient, companyId: string, actor: string): Promise<InvoiceSyncResult>
  ```
- Mapping into the existing invoice model:
  - `invoiceNumber` → `reference_number`; `invoiceDate` → `effective_date`; `due_date`;
  - `amount` → `gross_cents`; Mercury's `status` → `ar_status`.
  - Lines come from `lineItems`, with `name` as description and cents = `quantity × unitPrice`, rounded half away from zero in bigint/decimal-string math. Their ledger is the revenue ledger most used by the company's exported invoice lines, else the first revenue ledger by sort code.
  - `amount − Σ lines` (sales tax), when not 0, becomes one "Sales tax" line with ledger null (Task 10 asks for it: `LINE_NEEDS_LEDGER`).
  - Payments are stored in `ar_payments` as `{ id, amountCents, appliedDate, type, transactionId }[]`, where `transactionId` is `transaction.id` for type `transaction`, else null.
- Books' own figures:
  - `remaining_cents = gross − Σ the books' own payment applications` (Mercury's payments never reduce it: a deposit is booked only when the owner matches it);
  - `status`: `cancelled` for Mercury `Cancelled`; `paid` when remaining is 0; else `unpaid`.
- **Idempotent:**
  - upsert by `ext_ar_id`;
  - detail and payments are fetched only for invoices that are new, whose `updatedAt` changed, or that Mercury doesn't show as `Paid`/`Cancelled`;
  - an unchanged run writes nothing.
- **Adopting exported invoices:** an exported invoice (`ext_books_id` set, `ext_ar_id` null) with the same `reference_number` and gross amount is **adopted**. It gets `ext_ar_id`, `ar_status` and `ar_payments`; its lines and applications are kept. A customer is adopted by `ext_books_id = id`, else by equal name and email.
- Non-USD invoices are skipped (`currency`).
- **Fail safe:**
  - a 401 or 403 on `/ar/*` → `unavailable/forbidden`, message `Mercury didn't share invoices with this token. Invoices from the Nov 21 export still work.`;
  - a 404 → `unavailable/notFound`, message `Mercury Invoicing isn't available for this business.`;
  - nothing is written, and the outcome is audited.
- Every created or changed invoice and customer gets an audit row `invoice.sync` / `customer.sync` with before and after fields.
- `loadMercuryCompany` refuses the mirror and the demo.
- The daily sync calls it after posting. A failure there is recorded in the run's counts and never fails the transaction sync.
- Route `POST /invoices/sync` → `InvoiceSyncResult`. The UI button is in Task 11.

- [ ] **Step 1: Write the failing tests** (mock Mercury only):
  - `a first sync creates customers and invoices with lines, the tax line and Mercury's payments`.
  - `a second sync changes nothing and writes no audit row`.
  - `a changed updatedAt updates the invoice, audited with before and after`.
  - `an exported invoice with the same number is adopted, not duplicated`, keeping its lines and payment application.
  - `paging follows page.nextPage`.
  - `a cancelled invoice is not open for matching`.
  - `a non-USD invoice is skipped`.
  - `a Mercury payment never lowers remaining_cents`.
  - `403 on /ar/invoices returns unavailable/forbidden, writes nothing, and the message holds no token`.
  - `404 returns unavailable/notFound`.
  - `the mirror and the demo are refused`.
  - `a failing invoice sync doesn't fail the daily transaction sync`.
  - `0028 applies over 0027 with exported invoices`.
  - Server: `POST invoices/sync returns the result shape`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All books-core and books-local tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(mercury): sync invoices, customers and payments from Mercury Invoicing, read-only`.

### Task 6: Reconciliation engine

**Real data:**
- 18 source accounts × 4 years.
- Mercury depository statements (calendar months) and card statements (billing cycles).
- No file statements on the owner's books today, but CSV/PDF batches elsewhere (demo, new businesses).
- Closed periods through 2025-12-31.

**Files:**
- Create `packages/books-core/src/reconcile/{statements.ts,periods.ts,reconcile.ts,errors.ts}`, `packages/books-core/test/reconcile.test.ts`.
- Modify `src/db/schema.ts`, `src/demo/reset.ts` (add `reconciliations` before `source_accounts`), `src/index.ts`, `test/demo.test.ts` (the coverage test already enforces the list; add a seeded-row reset test), `test/migrations.test.ts`.
- Migration `drizzle/0029_reconciliations.sql`.

**Interfaces:**
- Table `reconciliations`:
  - PK `(company_id, source_account_id, end_date)`.
  - Columns:
    - `company_id` (FK companies);
    - `source_account_id` (FK source_accounts);
    - `end_date date not null`;
    - `typed_ending_cents bigint null`;
    - `reconciled_at timestamptz null`, `reconciled_by text null`;
    - `reconciled_ledger_cents bigint null`, `reconciled_statement_cents bigint null`;
    - `reconciled_source text null` (`mercury|file|typed`);
    - `updated_at timestamptz not null default now()`.
- Every balance below is in the account ledger's **natural** terms (bank: balance; card: amount owed), converted from debit-positive by the ledger's `normal_side`.
- ```ts
  type StatementSource = "mercury" | "file" | "typed";
  interface StatementBalance { endDate: string; endingCents: Cents; source: StatementSource }
  type PeriodStatus = "reconciled" | "stale" | "ready" | "different" | "noStatement" | "nothingToReconcile";
  interface ReconciliationPeriod {
    month: string;            // YYYY-MM of endDate
    startDate: string;        // day after the previous period's end (or the month's first day)
    endDate: string;          // the statement's end date, else the month's last day
    statement: StatementBalance | null;
    ledgerCents: Cents;       // at endDate
    differenceCents: Cents | null; // ledger − statement
    status: PeriodStatus;
    reconciledAt: string | null;
    locked: boolean;          // endDate <= close date (display only; reconciling is allowed)
  }
  interface ReconciliationAccount {
    sourceAccountId: string; name: string; kind: "bank" | "card"; ledgerId: string;
    archived: boolean; hasMercuryStatements: boolean; unreconciledOpen: number;
  }
  listReconciliationAccounts(db: DbOrTx, companyId: string): Promise<ReconciliationAccount[]>
  reconciliationPeriods(db: DbOrTx, companyId: string, sourceAccountId: string, year: number, today?: string): Promise<ReconciliationPeriod[]>
  setTypedStatementBalance(db: BooksDb, companyId: string, input: { sourceAccountId: string; endDate: string; endingCents: Cents | null }, actor: string): Promise<void>
  markReconciled(db: BooksDb, companyId: string, input: { sourceAccountId: string; endDate: string }, actor: string): Promise<void>
  unmarkReconciled(db: BooksDb, companyId: string, input: { sourceAccountId: string; endDate: string }, actor: string): Promise<void>
  countUnreconciled(db: DbOrTx, companyId: string, opts: { after: string | null; through: string }): Promise<number>
  class ReconcileError { code: "UNKNOWN_ACCOUNT" | "NO_STATEMENT" | "NOT_BALANCED" | "STATEMENT_FROM_SOURCE" | "INVALID_DATE" }
  ```
- Statement sources, in precedence:
  1. `mercury_statements` rows on the account's `ledger_id` (`expected_cents` → natural);
  2. `import_batches` with `status 'posted'`, `format <> 'mercuryApi'` (a sync batch is never a statement), this account, `period_end` and `ending_cents` not null (already natural);
  3. `typed_ending_cents`.
- Periods for a year run through the month containing `today` (default `localToday()`). Each month gets one period per statement end date in it, else one period ending on its last day.
- Status, in order:
  1. `reconciled_at` set, and the current ledger and statement equal the stored ones → `reconciled`;
  2. `reconciled_at` set otherwise → `stale`;
  3. no statement, no activity in the period, and ledger 0 → `nothingToReconcile`;
  4. no statement → `noStatement`;
  5. difference 0 → `ready`;
  6. otherwise `different`.
- `countUnreconciled`: periods with status `stale | different | noStatement | ready`, ending after `after` (the close date) and on or before `through`, for non-archived accounts.
- Writes:
  - `loadWritableCompany` (mirror → `READ_ONLY_COMPANY`);
  - typed balance refused with `STATEMENT_FROM_SOURCE` when a Mercury or file statement ends that day;
  - `markReconciled` needs a statement (`NO_STATEMENT`) and difference 0 (`NOT_BALANCED`);
  - all allowed in closed periods;
  - audited `reconcile.statement`, `reconcile.mark`, `reconcile.unmark` with the cents as strings.
- Implementation note: month-end balances come from one query per account-year (cumulative sums over the period end dates), not one query per period.

- [ ] **Step 1: Write the failing tests** in `reconcile.test.ts`:
  - Fixtures: a seeded company with a checking source account, a card source account, `mercury_statements` rows inserted directly, and a posted CSV batch via the existing import helpers.
  - `a checking month with a Mercury statement that agrees is ready`: difference `0n`, status `ready`.
  - `a card statement ending on the 14th compares the ledger on the 14th`: a charge on the 15th is outside it, so `ledgerCents` excludes it; `month` is that month.
  - `two statements ending in one month are two periods`.
  - `a posted file batch supplies the statement when Mercury has none`: `source 'file'`.
  - `a posted Mercury sync batch is never a statement`.
  - `Mercury wins over a file batch ending the same day`.
  - `a typed balance is refused where a statement exists` → `STATEMENT_FROM_SOURCE`.
  - `a typed balance can be cleared` (`endingCents: null` → `noStatement`).
  - `mark reconciled needs a zero difference` → `NOT_BALANCED`; `…needs a statement` → `NO_STATEMENT`.
  - `a 2024 period can be reconciled while 2024 is closed`.
  - `the mirror refuses every write` → `READ_ONLY_COMPANY`.
  - `a posting dated inside a reconciled period makes it stale`, and it counts in `countUnreconciled` again.
  - `a new typed balance after reconciling makes the period stale`.
  - `an account with no activity and a zero balance has nothing to reconcile`.
  - `countUnreconciled counts only periods after the close date for non-archived accounts`.
  - `each write is audited with cents as strings`.
  - In `demo.test.ts`: `a demo reset deletes reconciliations`.
  - In `migrations.test.ts`: `0029 applies over 0028 with rows`.
- [ ] **Step 2:** `npm test -w packages/books-core -- reconcile demo migrations` → FAIL.
- [ ] **Step 3:** Schema, migration, reset list, then the module.
- [ ] **Step 4:** All books-core tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(core): reconciliation periods, statement balances and reconciled marks`.

### Task 7: Mercury statement history

**Real data:**
- 18 Mercury accounts, back to Nov 2022.
- Accounts Mercury no longer lists (closed).
- Accounts mapped but whose sign isn't confirmed.
- ~17 depository requests per account (≤ 3 months each). The client's 429 retry stays.

**Files:**
- Create `packages/books-core/src/mercury/statement-history.ts`, `packages/books-core/test/mercury-statement-history.test.ts`.
- Modify `src/mercury/statements-check.ts` (the window and floor become parameters), `src/cleanup/detectors.ts` (`mercuryStatementMismatch`), `src/index.ts`.
- Modify `apps/books-local/server/routes/mercury.ts` and its test `apps/books-local/server/test/mercury-accounts.test.ts`.

**Interfaces:**
- `readStatementChecks(client, account, opts: { since: string; today: string })`:
  - `since` replaces `syncStart` as the floor;
  - depository statements are read in consecutive ≤ 3-month windows from `since` to `today`;
  - the sync passes its `syncStart` as before.
- ```ts
  interface StatementHistoryResult {
    statements: number;
    accounts: { sourceAccountId: string | null; name: string; stored: number;
      skipped: null | "notMapped" | "signUnconfirmed" | "notListed" }[];
  }
  loadMercuryStatementHistory(db: BooksDb, client: MercuryClient, companyId: string, opts: { since: string; today: string }, actor: string): Promise<StatementHistoryResult>
  ```
  - It reads every `mercury_accounts` row with a source account, a mapping and a `card_sign`.
  - Rows without a sign → `signUnconfirmed`. A 404 on an account → `notListed`.
  - It also reports Mercury-origin source accounts with no mapped Mercury account → `notMapped`.
  - It stores the statements through `storeStatementChecks`. One audit row `mercury.statements_load` holds the counts (never Mercury's text).
  - `loadMercuryCompany` refuses the mirror and the demo.
- `mercuryStatementMismatch` adds `and ms.end_date >= (select mc.sync_start from mercury_connections mc where mc.company_id = ${companyId})`. A null `sync_start` raises nothing.
- Route `POST /api/companies/:id/mercury/statements/load` with body `{ since?: string }`:
  - `since` defaults to the company's books start date;
  - it returns `StatementHistoryResult`;
  - Mercury API errors map as the sync's do.

- [ ] **Step 1: Write the failing tests** (mock Mercury from `test/support/mock-server.ts`):
  - `history reads depository statements in 3-month windows back to since`: assert the requested `start`/`end` pairs for a 2025-01-01..2025-12-31 range (4 windows).
  - `card statements are read whole and signed`: the stored `expected_cents` is the negated `endingBalance` when `card_sign 'flipped'`.
  - `an account without a confirmed sign is skipped as signUnconfirmed and nothing is stored for it`.
  - `a 404 account is reported notListed and the others still load`.
  - `a Mercury source account with no mapping is reported notMapped`.
  - `loading twice stores each statement once`.
  - `history statements before the sync start raise no mismatch task`.
  - `a statement after the sync start that disagrees still raises one`.
  - `the mirror and the demo are refused`.
  - Server: `POST statements/load returns the result shape and 409s on the mirror`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All books-core and books-local tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(mercury): load statement history for reconciliation without raising cleanup tasks`.

### Task 8: Register and diff finder

**Real data:**
- A month of a busy checking account (hundreds of rows).
- Duplicates from overlapping imports.
- A sign flipped by a CSV mapping.
- Statement-only accounts (Mercury: no running balances), so "first divergence" falls back to the first statement period that disagrees across the 4 years.

**Files:** Create `packages/books-core/src/reconcile/{register.ts,differences.ts}`, `packages/books-core/test/reconcile-differences.test.ts`. Modify `src/index.ts`.

**Interfaces:**
- Consumes `reconciliationPeriods` (Task 6) and `similarity` (`src/import/dedupe.ts`).
- ```ts
  interface RegisterLine { date: string; entryId: string; bankTransactionId: string | null; description: string; amountCents: Cents; runningCents: Cents }
  interface Register { startDate: string; endDate: string; openingCents: Cents; closingCents: Cents; lines: RegisterLine[]; truncated: boolean }
  accountRegister(db: DbOrTx, companyId: string, sourceAccountId: string, endDate: string): Promise<Register>   // ≤ 2,000 lines
  type SuspectKind = "duplicate" | "signFlip" | "equalsDifference";
  interface Suspect { kind: SuspectKind; date: string; amountCents: Cents; entryIds: string[]; bankTransactionIds: string[]; description: string }
  interface Differences {
    differenceCents: Cents | null;
    firstDivergence: { date: string; booksCents: Cents; statementCents: Cents; basis: "runningBalance" | "statementPeriod" } | null;
    suspects: Suspect[];
  }
  findDifferences(db: DbOrTx, companyId: string, sourceAccountId: string, endDate: string): Promise<Differences>
  ```
- Amounts in natural terms. The register covers the period's `startDate`–`endDate` lines on the account's ledger, all lines (journal-only ones too).
- `firstDivergence`:
  - **`runningBalance`:** when posted `import_rows` of this account carry `running_balance_cents` inside the period, it is the earliest date where the books' balance at end of day ≠ the last row's running balance that day.
  - **`statementPeriod`:** otherwise, the earliest period (any year, up to `endDate`) whose statement difference ≠ 0.
  - **null:** when everything agrees.
- Suspects (the period's bank rows only):
  - `duplicate`: two rows with equal amount, ≤ 3 days apart, description similarity ≥ 0.5;
  - `signFlip`: `2 × amount = difference`;
  - `equalsDifference`: `|amount| = |difference|`.
  - Sorted with the suspects that would close the difference exactly first, then by date.

- [ ] **Step 1: Write the failing tests:**
  - `the register runs from the opening balance to the period's ledger balance` (`closingCents === ledgerCents` of the period).
  - `journal-only lines appear in the register`.
  - `a statement 7.50 above the books flags the 7.50 row as equalsDifference`.
  - `a row booked with the wrong sign is a signFlip suspect`.
  - `two equal rows two days apart with similar descriptions are duplicates`.
  - `running balances locate the first day the balances diverge`.
  - `without running balances the first disagreeing statement period is reported` (a 2024 period disagrees, 2025 agrees → the 2024 end date).
  - `an agreeing period has no divergence and no suspects`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(core): reconciliation register and diff finder`.

### Task 9: Reconciliation screen, Home count, close-checklist line

**Real data:**
- An account picker over 18 accounts (archived ones last).
- Year pills 2022–2026.
- The owner reconciling 2026 first.
- A Mercury account with no statements loaded yet.

**Files:**
- Create `apps/books-local/server/routes/reconciliation.ts` (+ `server/test/reconciliation.test.ts`), `packages/books-ui/src/screens/reconciliation/{ReconciliationScreen.tsx,PeriodSummary.tsx,RegisterTable.tsx,DifferencesPanel.tsx,StatementBalanceForm.tsx}`, `packages/books-ui/test/reconciliation.test.tsx`.
- Modify:
  - `server/app.ts`, `server/errors.ts`, `server/schemas.ts`, `contract/api-contract.ts`, `apps/books-local/e2e/workflows.spec.ts` (checklist item count);
  - books-ui `api/{types,client,hooks,keys}.ts`, `components/shell/nav.ts`, `apps/books-local/src/routes.tsx`;
  - `packages/books-core/src/dashboard/metrics.ts`, `src/close/checklist.ts` (+ their tests);
  - `screens/home/HomeScreen.tsx`, `screens/settings/CloseDialog.tsx`.

**Interfaces:**
- Routes under `/api/companies/:id`:
  - `GET /reconciliation/accounts`;
  - `GET /reconciliation/:sourceAccountId?year=YYYY`;
  - `GET /reconciliation/:sourceAccountId/register?end=YYYY-MM-DD`;
  - `GET /reconciliation/:sourceAccountId/differences?end=`;
  - `PUT /reconciliation/:sourceAccountId/statement` `{ endDate, endingCents: string | null }`;
  - `POST /reconciliation/:sourceAccountId/reconciled` `{ endDate }`;
  - `DELETE /reconciliation/:sourceAccountId/reconciled?end=`.
  - `ReconcileError` maps to 409 (`NOT_BALANCED`, `NO_STATEMENT`, `STATEMENT_FROM_SOURCE`) or 404/400.
- `DashboardMetrics.attention` gains `unreconciled: number`, from `countUnreconciled(after: close date, through: last day of the month before today)`.
- `ChecklistItem`:
  - `key` gains `"unreconciled"`;
  - a new field `blocks: boolean`, true for the four existing items and false for `unreconciled`;
  - `canClose = items.every((i) => i.ok || !i.blocks)`; `closeBooks` already refuses on `!canClose`, and `CloseBlockedError` names only items with `!ok && blocks`;
  - the label is "Accounts reconciled", and the count covers periods ending in the closing window.
- Screen `/reconciliation` (nav item "Reconciliation", icon `bank`, after "Accounts"):
  - account picker; year pills; month pills with a status dot and text;
  - the summary "Statement · Books · Difference";
  - "Mark reconciled" (enabled only for `ready`), or "Unmark";
  - a typed-balance form when the statement source isn't Mercury or a file;
  - the register;
  - "Find the difference" (DifferencesPanel; each suspect opens the entry side panel);
  - when the company has a Mercury connection, "Load statements from Mercury" (Task 7 route) with the result summary.
  - Copy for `stale`: "Changed since reconciled".
- Home "Needs attention" gains `<n> unreconciled months` linking to `/reconciliation`. CloseDialog links the item to `/reconciliation`.

- [ ] **Step 1: Write the failing tests:**
  - Server: `GET periods returns string cents`, `PUT statement then POST reconciled succeeds`, `POST reconciled with a difference is 409 NOT_BALANCED`, `the mirror's writes are 409 READ_ONLY_COMPANY`.
  - Core:
    - `dashboard attention counts unreconciled periods after the close date`;
    - `an unreconciled period in the window shows on the checklist but does not block`, i.e. `canClose` true with only `unreconciled` failing;
    - `existing blocking items still block`;
    - `closing succeeds when only "Accounts reconciled" fails`, and the refusal message never names it.
  - e2e: `workflows.spec.ts` asserts the checklist has 4 items (line 156); it becomes 5.
  - UI:
    - `month pills show each period's status as text`;
    - `Mark reconciled is enabled only at a zero difference`;
    - `typing a statement balance shows the difference`;
    - `Find the difference lists a suspect and opens its entry`;
    - `Load statements from Mercury shows how many were stored and which accounts were skipped`;
    - `the mirror shows no write controls`;
    - `Home shows the unreconciled count with a link`.
  - Contract: the reconciliation and dashboard shapes are added.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat: Reconciliation screen with diff finder, Home count and a non-blocking close line`.

### Task 10: Invoice matching engine

**Real data:**
- Exported invoices (Nov 21) and invoices synced from Mercury Invoicing (Task 5), with Mercury's own payment links.
- 32 Mercury `paymentApplication` entries, most in closed years.
- Open-period deposits on Uncategorized Cash Inflow.
- Customer names vs bank counterparty text.

**Files:**
- Create `packages/books-core/src/invoices/{suggest.ts,match.ts,detail.ts,errors.ts}`, `packages/books-core/test/invoice-match.test.ts`.
- Modify `src/db/schema.ts`, `src/ledger/edit.ts` (the `MATCHED_TO_INVOICE` guard in `bankAndOtherLines`), `src/index.ts`, `test/migrations.test.ts`.
- Migration `drizzle/0030_payment_application_matches.sql`.

**Interfaces:**
- `payment_applications` gains:
  - `method text not null default 'import'` (`import|user`);
  - `journal_entry_id text null` (FK journal_entries);
  - `prior_lines jsonb null` (the replaced splits: `{ ledgerId, amountCents: string, memo, tagIds }[]`);
  - `prior_method text null`, `prior_status text null`;
  - `created_at timestamptz not null default now()`.
  - Partial unique index on `(journal_line_id) where method = 'user'`.
  - `payment_applications` is already on the demo-reset list.
- ```ts
  interface InvoiceDetail { invoice: InvoiceRow; lines: { description: string | null; ledgerId: string | null; ledgerName: string | null; amountCents: Cents }[];
    payments: { applicationId: string; method: "import" | "user"; date: string; entryId: string; amountCents: Cents; locked: boolean }[] }
  invoiceDetail(db: DbOrTx, companyId: string, invoiceId: string): Promise<InvoiceDetail>
  interface DepositCandidate { bankTransactionId: string; entryId: string; date: string; accountName: string; description: string;
    counterparty: string | null; amountCents: Cents; score: number; reasons: ("mercuryMatched" | "amountEqualsRemaining" | "amountWithinRemaining" | "nameMatches" | "nearDueDate")[] }
  suggestDeposits(db: DbOrTx, companyId: string, invoiceId: string): Promise<DepositCandidate[]>               // top 5, score ≥ 0.3
  unmatchedDeposits(db: DbOrTx, companyId: string, opts: { from?: string; to?: string }): Promise<(DepositCandidate & { bestInvoice: { invoiceId: string; number: string | null; score: number } | null })[]>
  matchInvoicePayment(db: BooksDb, companyId: string, input: { invoiceId: string; bankTransactionId: string; ledgerForUnmapped?: string }, actor: string): Promise<{ applicationId: string }>
  unmatchInvoicePayment(db: BooksDb, companyId: string, applicationId: string, actor: string): Promise<void>
  class InvoiceMatchError { code: "INVOICE_NOT_OPEN" | "NOT_A_DEPOSIT" | "ALREADY_MATCHED" | "AMOUNT_EXCEEDS_REMAINING" | "PARTIAL_NEEDS_POSITIVE_LINES" | "LINE_NEEDS_LEDGER" }
  ```
- **Candidates:**
  - positive bank lines on non-card accounts;
  - entry after the close date;
  - no application on the bank line;
  - non-bank lines only on uncategorized-inflow or revenue ledgers;
  - dated ≥ invoice issue date − 7 days;
  - amount ≤ remaining.
- **Score:**
  - +1.0 (`mercuryMatched`) when a synced Mercury payment of this invoice names this bank row (`transaction.id` = `ext_bank_id`); still a suggestion, never applied on its own;
  - +0.6 when the amount equals remaining, else +0.3;
  - +0.3 when the customer name `similarity` with the counterparty or description is ≥ 0.5;
  - +0.1 when within 14 days of the due date.
- **Open invoice:** `remaining_cents > 0` and status not `draft|void|cancelled`.
- **Match**, in one transaction:
  - the deposit's non-bank lines become the invoice lines' ledgers, at the full amounts or pro rata (largest remainder in bigint, ties by line order) for a partial payment;
  - this goes through `recategorizeEntry(..., { method: "matched", reason: "invoicePayment" })`;
  - insert the application on the **bank line** with the prior lines, method and status;
  - `remaining_cents -= amount`; status `paid` at 0;
  - audit `invoice.match`.
- **Unmatch**, in one transaction and in this order:
  1. delete the application (so the `MATCHED_TO_INVOICE` guard no longer applies);
  2. restore `prior_lines` and `prior_method` through `recategorizeEntry` (an imported application without prior lines → the Uncategorized Cash Inflow ledger via `uncategorizedLedger`);
  3. `remaining += amount`; a status this match set to `paid` returns to `prior_status`;
  4. audit `invoice.unmatch`.
- **Guards:** `CLOSED_PERIOD` for a locked deposit (match and unmatch); `READ_ONLY_COMPANY` on the mirror. `recategorizeEntry` refuses an entry whose bank line has any application: `EntryValidationError("MATCHED_TO_INVOICE")`.

- [ ] **Step 1: Write the failing tests** (a working mini import plus an open invoice and a 2026 deposit, inserted with a test helper `addOpenInvoice(db, companyId, { grossCents, lines })`):
  - `a deposit equal to the remaining amount is suggested first with amountEqualsRemaining`.
  - `a deposit Mercury linked to a synced invoice ranks first with mercuryMatched and is not applied until matched`.
  - `a closed-period deposit is never suggested`.
  - `a deposit already applied is not suggested`.
  - `matching books the deposit to the invoice line's ledger with the Matched badge`: `listTransactions` badge `matched`; the invoice is `paid` with remaining `0n`.
  - `a partial payment spreads over two lines by largest remainder`: 1,000.00 of a 3-line 3,000.00 invoice → 333.34 / 333.33 / 333.33, summing exactly.
  - `an invoice with a credit line can only be matched in full`.
  - `matching more than the remaining amount is refused`.
  - `unmatching restores the previous category, method and status`.
  - `unmatch succeeds through the MATCHED_TO_INVOICE guard` (and a failure in the restore leaves the application in place).
  - `unmatching an imported 2026 application books the deposit to Uncategorized Cash Inflow`.
  - `matching or unmatching a closed-period deposit is refused`.
  - `recategorizing a matched deposit is refused with MATCHED_TO_INVOICE`.
  - `the mirror refuses match and unmatch`.
  - `match and unmatch are audited`.
  - `0030 applies over 0029 with the mini import's applications`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All books-core tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(core): match deposits to invoice payments and unmatch them, audited`.

### Task 11: Invoices screen: suggestions, match and unmatch

**Real data:** paid exported invoices (read-only rows with an imported payment); an empty "Unmatched deposits" list on books with no
open invoices.

**Files:**
- Modify `apps/books-local/server/routes/invoices.ts` (+ `server/test/invoices-tags.test.ts`), `server/errors.ts`, `contract/api-contract.ts`.
- Modify books-ui `api/*`, `screens/invoices/InvoicesScreen.tsx`.
- Create `screens/invoices/{InvoicePanel.tsx,MatchDialog.tsx,UnmatchedDeposits.tsx}`.
- Modify `screens/transactions/EntryPanel.tsx` (a "Paid invoice INV-…" line), `test/invoices.test.tsx`.

**Interfaces:**
- Routes:
  - `GET /invoices/:invoiceId` → `InvoiceDetail`;
  - `GET /invoices/:invoiceId/suggestions` → `DepositCandidate[]`;
  - `GET /invoices/unmatched-deposits?from&to`;
  - `POST /invoices/:invoiceId/payments` `{ bankTransactionId, ledgerForUnmapped? }` → `{ applicationId }`;
  - `DELETE /invoices/:invoiceId/payments/:applicationId`.
  - `InvoiceMatchError` maps to 409, `MATCHED_TO_INVOICE` to 409.
- `GET /entries/:entryId` gains `invoicePayments: { invoiceId: string; number: string | null }[]`.
- UI:
  - "Sync invoices from Mercury" on the Invoices screen (Task 5 route), shown when the company has a Mercury connection; the result line, or the plain `unavailable` message;
  - synced invoices show "From Mercury Invoicing" and Mercury's own payment list ("Mercury: paid by transfer on <date>");
  - the invoice row opens InvoicePanel (Details · Payments · Suggested deposits);
  - "Match" opens MatchDialog, which shows the split and a revenue-ledger picker only when a line has no ledger;
  - "Unmatch" shows a confirm;
  - an "Unmatched deposits" tab on Invoices lists `unmatchedDeposits` with each one's best invoice;
  - locked payments show "Closed period" and no Unmatch.

- [ ] **Step 1: Write the failing tests:**
  - Server: `GET suggestions`, `POST payments then GET detail shows the payment`, `DELETE payment restores remaining`, `a closed deposit is 409 CLOSED_PERIOD`, `the mirror is 409`.
  - UI:
    - `Sync invoices shows the counts, and the unavailable message when Mercury refuses`;
    - `Suggested deposits lists the candidate with its reasons as text`;
    - `Match shows the split, posts and the invoice reads Paid`;
    - `Unmatch asks first and restores Outstanding`;
    - `a closed-period payment has no Unmatch`;
    - `Unmatched deposits shows each deposit's best invoice`;
    - `the entry panel links to the paid invoice`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat: match an invoice payment from the Invoices screen`.

### Task 12: Card-payment worksheet engine

**Real data:**
- The 74 open `cardPaymentToCardPayable` tasks: mostly 2022–2025 (closed, so they get corrections), possibly some 2026 (open, so they are recategorized in place).
- Mercury fields that may be null on old rows.
- The 18 source accounts, including any Mercury card accounts.

**Files:** Create `packages/books-core/src/cleanup/card-payments.ts`, `packages/books-core/test/card-payments.test.ts`. Modify `src/ledger/corrections.ts`
(accept `DbOrTx`; use a savepoint when given a transaction), `src/index.ts`.

**Interfaces:**
- ```ts
  interface CardPaymentRow {
    taskId: string; status: "open" | "resolved" | "dismissed"; entryId: string; date: string; amountCents: Cents;
    description: string; sourceAccountName: string; counterparty: string | null; methodKind: string | null;
    mercuryCategory: string | null; cardLast4: string | null; liabilityLedgerName: string; locked: boolean;
    payeeGroup: string;                       // payeeKey(counterparty ?? description)
    paidCard: { sourceAccountId: string; name: string } | null;
    /** Card rows with the opposite, equal amount within 5 business days: the card's own "payment received" row. */
    counterparts: { sourceAccountId: string; bankTransactionId: string; date: string }[];
  }
  listCardPayments(db: DbOrTx, companyId: string, opts: { status: "open" | "all" }): Promise<CardPaymentRow[]>   // date asc
  cardPaymentsCsv(rows: CardPaymentRow[]): string
  listCardAccounts(db: DbOrTx, companyId: string): Promise<{ sourceAccountId: string; name: string; last4: string | null; rowsInBooks: number }[]>
  recordCardPaid(db: BooksDb, companyId: string, input: { taskIds: string[]; cardSourceAccountId: string; correctionDate?: string }, actor: string): Promise<{ corrected: number; recategorized: number }>
  class CardPaymentError { code: "WRONG_TASK_KIND" | "TASK_NOT_OPEN" | "NOT_A_CARD" }
  ```
- CSV:
  - columns `Date, Amount, Description, From account, Counterparty, Mercury kind, Mercury category, Card last 4, Booked to, Status, Paid card`;
  - CRLF; RFC 4180 quoting;
  - a text cell starting with `= + - @` gets a leading `'` (formula-safe).
- `recordCardPaid` runs all or nothing in one transaction. The target is chosen per task (design P5-13):
  - **19300** (`findClearingLedger(tx, companyId, "cardPayment")`) when the chosen card has a counterpart row for this payment, or has no rows in the books at all (its statements will bring the payment row);
  - **the chosen card's own ledger** when the card has rows in the books but no counterpart for this payment (its charges are in the books; its payment never arrived as a row);
  - per task, the entry's card-liability lines (`CARD_PAYABLE_LEDGER_SQL`) are the ones moved;
  - a **closed** entry gets `postPriorPeriodCorrection` with lines `+A` on 19300 and `−A` on each liability ledger, note `Paid <card name>`, date `correctionDate ?? the day after the close date`;
  - an **open** entry gets `recategorizeEntry` with those lines swapped to 19300 (other lines kept), `reason: "cardPaymentWorksheet"`, then the task becomes `resolved` with `userSet`;
  - both paths set `tasks.detail.paidCard = { sourceAccountId, name }`, audited `task.status`.
  - The card must be a source account whose class is card (`classOf`); otherwise `NOT_A_CARD`.

- [ ] **Step 1: Write the failing tests** (the mini import has E4 = Checking → Credit Cards Payable, 2025-08-01; add a 2026 one with `addExportEntry` on a fixture copy):
  - `listCardPayments lists E4 with its Mercury fields and locked true`.
  - `the CSV has the header and neutralizes a leading =`.
  - `listCardPayments finds a card's opposite equal row within 5 business days as a counterpart`.
  - `a closed task whose card has a counterpart gets a 2026-01-01 correction to 19300 and is resolved with its card`.
  - `a closed task on a card with rows but no counterpart is corrected to the card's own ledger` (E4 and the fixture's Card).
  - `a card with no rows in the books takes 19300`.
  - `an open-period task is recategorized to 19300, not corrected` (no entry with `corrects_entry_id`; the card has a counterpart).
  - `a resolved task can't be recorded again` → `TASK_NOT_OPEN`.
  - `a checking account is not a card` → `NOT_A_CARD`.
  - `one bad task id records nothing` (all or nothing).
  - `after recording, detection doesn't reopen the task`.
  - `the mirror refuses`.
  - `every posting and task change is audited`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All books-core tests (including `corrections` and `cleanup`), typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(core): card-payment worksheet records which card each old payment paid`.

### Task 13: Card-payment worksheet screen

**Real data:**
- 74 rows grouped by payee (e.g. one card issuer's autopay repeated monthly).
- The owner working through them over several sittings (open by default, "All" to see done ones).

**Files:**
- Create `apps/books-local/server/routes/card-payments.ts` (+ test), `packages/books-ui/src/screens/tasks/CardPaymentsScreen.tsx`, `packages/books-ui/test/card-payments.test.tsx`.
- Modify `server/app.ts`, `server/errors.ts`, `contract/api-contract.ts`, books-ui `api/*`, `screens/tasks/TasksScreen.tsx` (a link "Card payment worksheet (<n> open)"), `apps/books-local/src/routes.tsx`.

**Interfaces:**
- Routes:
  - `GET /card-payments?status=open|all` → `{ rows: CardPaymentRow[]; cards: Awaited<ReturnType<typeof listCardAccounts>> }`;
  - `GET /card-payments.csv` (`Content-Disposition: attachment; filename="card-payments.csv"`);
  - `POST /card-payments/paid` `{ taskIds, cardSourceAccountId, correctionDate? }` → `{ corrected, recategorized }`.
- Screen `/cleanup-tasks/card-payments`:
  - a table grouped by `payeeGroup`, with a group header "Mark all <n> as paid to…";
  - a row action "Paid card…", a picker listing the card accounts, plus "Add a card…" (the existing `AccountForm` in a dialog with kind fixed to Credit card) and "Something else…" (opens the existing CorrectionDialog for closed rows, or the entry panel for open rows);
  - a column "Card's own payment row" (Found <date> / Not found) from `counterparts`;
  - a confirm that states what will post, with the ledger the rule chose ("Posts a correction dated Jan 1, 2026: <ledger> 300.00 / Credit Cards Payable 300.00");
  - "Export CSV".

- [ ] **Step 1: Write the failing tests:**
  - Server: `GET lists rows`, `CSV download has the header`, `POST paid returns counts`, `the mirror is 409`.
  - UI:
    - `rows show date, amount, description, account and Mercury fields`;
    - `Paid card… confirms the posting text and the row moves to done`;
    - `a group action records every row in the group`;
    - `Add a card… creates the card and selects it`;
    - `Something else… opens the correction dialog for a closed row`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(ui): card-payment worksheet with CSV export`.

### Task 14: Tags engine

**Real data:**
- Mercury tags and tag groups from the export (on 2022–2026 lines).
- Possible duplicate names in real data.
- No tags on synced rows (the banking API has none).

**Files:** Create `packages/books-core/src/tags/{tags.ts,errors.ts}`, `packages/books-core/test/tags.test.ts`. Modify `src/queries/tags.ts`, `src/queries/transactions.ts`, `src/index.ts`, `test/queries.test.ts`.

**Interfaces:**
- ```ts
  createTagGroup(db: BooksDb, companyId: string, input: { name: string }, actor: string): Promise<{ id: string }>
  renameTagGroup(db: BooksDb, companyId: string, groupId: string, name: string, actor: string): Promise<void>
  deleteTagGroup(db: BooksDb, companyId: string, groupId: string, actor: string): Promise<void>      // TAG_GROUP_NOT_EMPTY
  createTag(db: BooksDb, companyId: string, input: { name: string; groupId: string | null }, actor: string): Promise<{ id: string }>
  updateTag(db: BooksDb, companyId: string, tagId: string, patch: { name?: string; groupId?: string | null; enabled?: boolean }, actor: string): Promise<void>
  deleteTag(db: BooksDb, companyId: string, tagId: string, actor: string): Promise<void>            // TAG_IN_USE
  setEntryTags(db: BooksDb, companyId: string, input: { entryIds: string[]; add?: string[]; remove?: string[] }, actor: string): Promise<{ updated: number }>
  class TagError { code: "TAG_EXISTS" | "TAG_IN_USE" | "TAG_GROUP_NOT_EMPTY" | "TAG_DISABLED" | "UNKNOWN_TAG" | "INVALID_NAME" }
  ```
- `TagGroupList` tags gain `usageCount: number`.
- `TransactionRow` gains `tags: { id: string; name: string }[]`: the distinct tags on the entry's non-bank lines, by name.
- `TransactionFilter` gains `tagIds?: string[]`: rows with any of them on a non-bank line.
- `setEntryTags`:
  - applies to every non-bank line of each entry;
  - all or nothing; `NotFoundError` for an unknown entry; `READ_ONLY_COMPANY` on the mirror;
  - **allowed on entries on or before the close date** (owner, 2026-11-24: tags are labels). It writes `line_tags` only, never `journal_lines` or `journal_entries` (no lock trigger covers `line_tags`), so amounts, categories and dates stay locked by the existing guards. It must not call `guardEditable`, `replaceLines` or `recategorizeEntry`;
  - a disabled tag can't be added; entries with no change are not counted or audited;
  - audit `entry.tags` per changed entry `{ before: tagIds[], after: tagIds[] }`.
- Names: trimmed, 1–60 characters; unique per group, case-insensitive, checked by the engine only (no index). Every write is audited (`tag.*`, `tag_group.*`).

- **Real data:** Mercury tags imported on 2022–2025 (closed) lines can be removed and set again.

- [ ] **Step 1: Write the failing tests** (tags added with a `withFixtureCopy` editor `addExportTags(dir, …)`, never by editing the shared mini fixture):
  - `imported tags show on their transaction row`.
  - `the tag filter returns only rows with any chosen tag`.
  - `setEntryTags adds to every category line and is audited`.
  - `removing a tag the entry doesn't carry changes nothing`.
  - `tagging a 2025 (closed) entry is allowed and audited`, and `booksSnapshot` of its entry and lines is unchanged.
  - `an imported tag on a closed 2025 line can be removed and set again`.
  - `recategorizing the same closed entry is still refused with CLOSED_PERIOD after a tag change`.
  - `a split carrying tagIds through recategorizeEntry on a closed entry is still refused` (the tag path is the only open door).
  - `a disabled tag can't be added`.
  - `a duplicate name in the same group is refused, in another group allowed`.
  - `a used tag can't be deleted; disabling it works`.
  - `a group with tags can't be deleted`.
  - `recategorizing keeps tags on a line whose ledger stays` (regression on `replaceLines`).
  - `the mirror refuses every tag write`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(core): manage tags and tag groups; tag transactions; filter by tag`.

### Task 15: Tags UI

**Files:**
- Modify `apps/books-local/server/routes/tags.ts` (+ `server/test/invoices-tags.test.ts`), `server/routes/transactions.ts`, `server/schemas.ts`, `server/errors.ts`, `contract/api-contract.ts`.
- Modify books-ui `api/*`, `screens/transactions/{TransactionsScreen.tsx,TransactionsFilters.tsx,EntryPanel.tsx}`, `screens/settings/SettingsScreen.tsx`.
- Create `screens/settings/TagsSection.tsx`, `screens/transactions/TagPicker.tsx`, `test/tags.test.tsx`.

**Interfaces:**
- Routes:
  - `POST /tag-groups`, `PATCH /tag-groups/:id`, `DELETE /tag-groups/:id`;
  - `POST /tags`, `PATCH /tags/:id`, `DELETE /tags/:id`;
  - `POST /entries/tags` `{ entryIds, add?, remove? }`;
  - `GET /transactions?tags=<id,id>`.
- UI:
  - Transactions gets a "Tags" column (names joined, with a "+n" overflow), a "Tags" filter (multi-select, URL param `tags`), and the bulk actions "Add tag" / "Remove tag" on selected rows;
  - the entry panel gets a TagPicker on every entry, closed ones included (with the note "Closed period: only tags can change"); the category and amount controls stay locked as today;
  - Settings → "Tags" section: groups with their tags, "Add group", "Add tag", rename inline, an "Enabled" checkbox, and Delete shown only when unused.

- [ ] **Step 1: Write the failing tests:**
  - Server:
    - CRUD round trip; `GET transactions?tags= filters`;
    - `POST entries/tags on a closed entry succeeds`, and the same entry's `PUT /entries/:id/categorization` right after is still 409 `CLOSED_PERIOD`;
    - `POST entries/tags with a ledgerId, splits or amountCents key is 400` (strict body: `{ entryIds, add?, remove? }` only).
  - UI:
    - `the Tags column shows each row's tags`;
    - `filtering by a tag updates the URL and the rows`;
    - `bulk Add tag tags the selected rows`;
    - `the panel offers tags on a locked entry and keeps its category locked`;
    - `Settings adds a group and a tag, renames, disables`;
    - `Delete is offered only for an unused tag`;
    - `the mirror shows tags read-only`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat(ui): Tags column, tag filter and bulk tagging; tags in Settings`.

### Task 16: XLSX export for reports and Transactions

**Real data:**
- ~1.3k working bank rows across 4 years (the Transactions export pages 500 at a time).
- Descriptions that start with `=` or `-`.
- Multi-year monthly report columns (about 49 columns).

**Files:**
- Create `packages/books-ui/src/export/{sheet.ts,xlsx.ts}`, `packages/books-ui/test/xlsx.test.ts`.
- Modify `packages/books-ui/package.json` (dependency `"write-excel-file": "4.1.1"` exact; devDependency `"fflate": "0.8.3"` exact for the test), the root `package-lock.json`.
- Modify `screens/reports/{csv.ts,ReportScreen.tsx,TrialBalanceScreen.tsx,GeneralLedgerScreen.tsx}`, `screens/transactions/TransactionsScreen.tsx`, `test/reports.test.tsx`, `test/transactions.test.tsx`.

**Interfaces:**
- ```ts
  type Cell = { kind: "text"; value: string } | { kind: "money"; cents: CentsString } | { kind: "date"; value: IsoDate };
  interface Sheet { name: string; header: string[]; rows: Cell[][] }
  reportSheet(model: ReportModel, title: string): Sheet          // depth indentation as in reportCsv; footer last
  trialBalanceSheet(tb: TrialBalance): Sheet
  generalLedgerSheet(lines: LineRow[]): Sheet                    // the GL screen's current rows
  transactionsSheet(rows: TransactionRow[]): Sheet               // Date, Account, Description, Counterparty, Category, Tags, Amount, Review
  sheetToXlsx(sheets: Sheet[]): Promise<Blob>                    // write-excel-file/browser writeExcelFile(...).toBlob()
  exportFileName(kind: string, from: IsoDate, to: IsoDate | undefined, ext: "csv" | "xlsx"): string  // csvFileName delegates to it
  fetchAllTransactions(client: BooksClient, companyId: string, filter: TransactionFilter): Promise<TransactionRow[]> // pages of 500 until total
  ```
- Cells:
  - money → `{ value: Number(centsToDecimal(cents)), type: Number, format: "#,##0.00" }`, throwing `RangeError` when `|BigInt(cents)| > Number.MAX_SAFE_INTEGER`;
  - text → `{ value, type: String }`;
  - date → a text cell holding the ISO date;
  - the header row is bold.
- Buttons: "Export XLSX" beside every "Export CSV" (Balance sheet, P&L, Cash flow, Trial balance), and on the General ledger and Transactions toolbars. Transactions exports every row matching the current filters.

- [ ] **Step 1: Write the failing tests** (`xlsx.test.ts` unzips the Blob with `fflate.unzipSync` and reads `xl/worksheets/sheet1.xml`):
  - `a money cell holds the exact decimal and the #,##0.00 format` (`-123450` → `<v>-1234.5</v>` with the format's style).
  - `a description starting with = is a text cell, never a formula` (no `<f>` element).
  - `a cents value above 2^53 is refused`.
  - `reportSheet indents children and keeps the footer last`.
  - `transactionsSheet includes the Tags column`.
  - `fetchAllTransactions pages until total` (a fake API with total 1,234 → 3 calls).
  - UI: `Export XLSX on the P&L saves profit-and-loss_<from>_<to>.xlsx`; `Transactions Export XLSX uses the current filters`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** `npm install write-excel-file@4.1.1 --save-exact -w @maslow/books-ui` and `npm install fflate@0.8.3 --save-exact --save-dev -w @maslow/books-ui`.
  - Check the lockfile has a single `fflate@0.8.3` and that `npm audit --omit=dev` reports nothing new.
  - Then implement.
- [ ] **Step 4:** Tests, typecheck, lint pass. Manually open one exported P&L in Numbers or Excel: amounts are numbers and right-aligned.
- [ ] **Step 5:** Commit `feat(ui): XLSX export for reports, the General ledger and Transactions` (with `package.json` and `package-lock.json`).

### Task 17: Receipt links from Mercury

**Real data:**
- Mercury-export and synced bank rows with `ext_bank_id`.
- Rows with no attachments.
- Check images (`checkImage`).
- A company with no Mercury connection (the demo, new businesses).

**Files:**
- Create `packages/books-core/src/mercury/attachments.ts`, `packages/books-core/test/mercury-attachments.test.ts`, `packages/books-ui/src/screens/transactions/MercuryReceipts.tsx`.
- Modify `src/index.ts`, `apps/books-local/server/routes/entries.ts` (+ test), `contract/api-contract.ts`, books-ui `api/*`, `screens/transactions/EntryPanel.tsx`, `test/transactions.test.tsx`.

**Interfaces:**
- ```ts
  interface MercuryAttachment { bankTransactionId: string; fileName: string; kind: "receipt" | "checkImage" | "other"; url: string }
  type MercuryAttachmentsResult = { status: "ok"; items: MercuryAttachment[] } | { status: "notConnected" | "notMercury" };
  mercuryAttachments(db: DbOrTx, client: MercuryClient | null, companyId: string, entryId: string): Promise<MercuryAttachmentsResult>
  ```
- It reads the entry's bank lines' `ext_bank_id`s (none → `notMercury`; no client → `notConnected`). It calls `GET /transaction/{id}` per id (docs.mercury.com/reference/gettransactionbyid) and maps `attachments[]` `{ fileName, url, attachmentType }`. A 404 gives no items.
- Nothing is stored or audited (a read).
- **`url` is a time-limited file link, not an API token or key.** It goes only to the owner's local browser, in a `no-store` response. It is never logged, stored, audited or put in an error message.
- Route `GET /entries/:entryId/mercury-attachments`, with `Cache-Control: no-store`.
- UI: in the entry panel, a "Receipts in Mercury" disclosure. It is fetched only when opened (`staleTime` 10 minutes, never persisted) and lists links `Open <fileName>` (new tab, `rel="noopener noreferrer"`, "opens in a new tab" in the accessible name). The states read "Connect Mercury in Settings to see its receipts" and "No receipts in Mercury".

- [ ] **Step 1: Write the failing tests** (mock Mercury):
  - `an entry's Mercury attachments are listed with their kinds`.
  - `an entry without a Mercury id is notMercury and calls nothing` (mock request count 0).
  - `no connection is notConnected`.
  - `a 404 is an empty list`.
  - `a Mercury error message never contains the attachment url`.
  - Server: `the route sets Cache-Control no-store`.
  - UI: `the disclosure fetches on open and shows the links`; `the not-connected state links to Settings`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat: receipt links from Mercury on the transaction panel`.

### Task 18: D-U-N-S Number in Business details

**Real data:**
- Maslow AI, Inc.'s D-U-N-S Number (D&B: "a unique nine-digit identifier", design §7). It may start with 0 and may be typed with dashes or spaces.
- Businesses without one.

**Files:**
- Modify `packages/books-core/src/db/schema.ts`, `src/profile/{fields.ts,business-profile.ts}`, `src/tax/package.ts`, `test/business-profile.test.ts`, `test/cpa-package.test.ts`, `test/migrations.test.ts`.
- Migration `drizzle/0031_business_profile_duns.sql` (`duns text` with `CHECK (duns ~ '^[0-9]{9}$')`).
- Modify `apps/books-local/server/schemas.ts`, `contract/api-contract.ts`, books-ui `api/types.ts`, `screens/settings/{BusinessProfileForm.tsx,BusinessSection.tsx,businessProfile.ts}`, `test/business-profile.test.tsx`.

**Interfaces:**
- `BusinessProfile.duns: string | null` (9 digits).
- The field normalizer `duns(v)` removes spaces and dashes; an empty result → null; anything but 9 digits → `ProfileFieldError("duns", "D-U-N-S Number must be 9 digits")`. The message never echoes the value.
- `business-details.txt` gains the line `D-U-N-S Number: <9 digits or "not set">` after the EIN line.
- Settings shows "D-U-N-S Number (optional)" beside the EIN.
- The profile audit row records `duns` like the other non-tax fields (design P5-12).

- [ ] **Step 1: Write the failing tests:**
  - `a D-U-N-S typed with dashes is stored as 9 digits` (`"04-123-4567"` → `"041234567"`).
  - `a leading zero is kept`.
  - `8 digits or letters are refused, and the error doesn't contain the input`.
  - `an empty value clears it`.
  - `business-details.txt lists the D-U-N-S Number`.
  - `0031 applies over 0030 with a profile row`.
  - UI: `the form accepts dashes and shows the saved number`; `a bad number shows the field error`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All workspaces' tests, typecheck, lint pass.
- [ ] **Step 5:** Commit `feat: D-U-N-S Number in business details and the CPA package`.

### Task 19: §12.5 workflows: reconcile a month, match an invoice payment

**Files:** Modify `apps/books-local/e2e/seed.ts` (adds INV-0002 to the working books: "Example Customer LLC", issued 2026-04-01, due
2026-04-30, gross and remaining 1,250.00, one line on the fixture's Sales Revenue ledger, status `unpaid`; a test seed's direct insert,
no entry or report changes). Modify `apps/books-local/e2e/workflows.spec.ts`.

The two tests:
- `11. reconcile a month: a wrong statement balance is found by the diff finder, the right one reconciles, and Home's count drops`:
  1. Open Reconciliation → Checking → 2026 → March.
  2. Type 1,200.00 → Difference −7.50, and "Find the difference" lists "Unknown Merchant" 7.50.
  3. Type 1,192.50 (the fixture's E1, E2, E4, E5, E7, E8, E9 checking lines) → Difference 0.00.
  4. Mark reconciled → the pill reads "Reconciled".
  5. Home's "unreconciled months" count is one lower than before.
  6. Reload: still "Reconciled".
- `12. match an invoice payment: a deposit is matched to INV-0002 and unmatched again`:
  1. Upload a one-row April 2026 checking CSV to "Checking": "Example Customer LLC" +1,250.00, beginning 1,192.50, ending 2,442.50. Use `uploadStatement` and `postImport`, with the file built in the spec.
  2. Invoices → INV-0002 → Suggested deposits shows it → Match → INV-0002 reads Paid.
  3. Transactions April shows the deposit with the Matched badge and Sales Revenue.
  4. Unmatch → Outstanding 1,250.00, and the deposit is back on Uncategorized Cash Inflow.

- [ ] **Step 1:** Write both tests; run `npm run e2e -- workflows` → they FAIL only where the features are missing (none, if Tasks 9 and 11 have landed).
- [ ] **Step 2:** Fix test-side issues only (selectors, waits). A product bug goes back to its task's owner.
- [ ] **Step 3:** The full `npm run e2e` passes (24 workflows).
- [ ] **Step 4:** Commit `test(e2e): reconcile a month and match an invoice payment (§12.5)`.

---

## §12.6 side-by-side checklist (the controller runs this with the owner; not an implementer task)

Before Dec 31, on the real books, after Plan 5 is merged and the go-live below is done. Amounts stay in the owner's files. The
Plan 5 outcome records only pass/fail and counts.

1. **Month:** November 2026. Nov 1–21 come from the export; Nov 22–30 come from the daily sync (base §14).
2. **Review:** every November transaction is reviewed in Maslow Books. In Mercury Books, the same month is left as Mercury categorized it.
3. **Mercury comparison:** read the agreement rate. Resolve each disagreement with Use Mercury's, Keep ours or Make a rule.
4. **Reconcile:**
   - Load statements from Mercury.
   - Reconcile November for every active account against Mercury's November statements: difference 0.00, "Reconciled".
5. **Invoices:** run "Sync invoices from Mercury" (its first real run already shown to the owner on a copy), then match every November invoice payment. If the sync reported `unavailable`, record that and match against exported invoices only.
6. **Reports side by side:**
   - Export P&L, Balance sheet and Cash flow for November (XLSX) from both apps.
   - Compare each line.
   - Every difference gets a reason:
     - (a) a cleanup fix of a Mercury mistake (name the task kind and count);
     - (b) a categorization the owner chose differently (from step 3);
     - (c) unexplained.
   - Any (c) is a bug and blocks sign-off.
7. **Close:** close the books through 2026-11-30 in Maslow Books.
8. **Sign-off:** the owner confirms in chat. The controller records the date and the (a)/(b)/(c) counts in the Plan 5 outcome.

## Done when

- `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e` pass (24 e2e workflows).
- **Dates:** Task 1 is merged into `main` before 2026-12-28; Task 2 before 2026-12-31.
- **Copy of the real data dir** (the controller; never `.data/` itself):
  - Migrations 0028–0031 apply as additive changes.
  - Every Plan 4 real-copy report figure is unchanged.
  - Reconciliation lists all 18 accounts.
  - The card-payment worksheet lists the open `cardPaymentToCardPayable` tasks (expected 74) and posts nothing until a card is chosen.
  - **Gate before the owner records any card:** for each card source account, count the open tasks that have a counterpart on it. Report the counts to the owner. If most tasks have no counterpart on any card in the books, stop and re-decide the target with the owner (design §6) before anything is posted.
  - Imported tags show in the Tags column.
  - An XLSX P&L opens with numeric amounts.
- **Go-live (controller; owner consent given 2026-11-24 for read-only calls, copy first; not an implementer task):**
  1. on a **copy** of `.data`, against real Mercury (read-only): refresh accounts, sync, Load statements from Mercury (Task 7), Sync invoices from Mercury (Task 5);
  2. show the owner the results (statement counts and skipped accounts, invoice counts or `unavailable`, new transactions) before anything touches the real `.data/`;
  3. on the owner's approval, run the same on the real books and turn on the daily sync (`BOOKS_MERCURY_SCHEDULER=on`, then flip the default).
- **AI live checks rerun (controller, after Task 3 is merged):** rows 1 (Claude Code run), 7 (Codex PNG run), 8 (Anthropic API with a real key) and 10 (Gemini with a real key) of `docs/research/2026-11-ai-cfo-feasibility-and-pmf.md` §1.1 (branch `docs/ai-cfo-feasibility-pmf`). Rows 8 and 10 wait for the owner to add the Anthropic and Gemini keys in Settings.
- The §12.6 checklist is run with the owner and recorded, before 2026-12-31.
- The Dec 28 refresh runs per the README runbook, including step 5a (`books backfill`).
