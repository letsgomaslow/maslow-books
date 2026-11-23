# Plan 3: Onboarding, Mercury daily sync, statement and receipt import, demo business

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner's working books sync from Mercury's banking API every day, shadow-compared with Mercury Books until Dec 31, 2026; and a brand-new user (or a demo audience) starts blank, creates a business, adds accounts, connects Mercury or uploads CSV/PDF statements and receipts, and gets correct, deduplicated, transfer-matched, rule-categorized books, with nothing posted from a file until it ties out.

**Task order (owner priority: the Mercury sync as early as possible, well before mid-December):**
- **Foundations (Tasks 1–7):** starter chart and businesses, multi-business UI, source accounts, staged batches with the accuracy gate, dedupe, transfers, rules. Transfers come before the sync so the owner's checking-to-card payments book correctly from the first synced day.
- **Mercury sync (Tasks 8–13):** `SecretStore` and token, API client and Fill from Mercury, account mapping and card sign, the sync engine, the daily schedule and status, the shadow comparison.
- **Files and AI (Tasks 14–21):** synthetic fixtures, CSV, PDF, the AI provider layer, its adapters and Settings, Read with AI.
- **Screens, receipts, onboarding, demo, e2e (Tasks 22–28)**; Task 29 is a stretch.
- Tasks 1–13 do not need the synthetic generators: their tests use hand-built rows, the mini fixture and a mocked Mercury API.

**Architecture:**
- **books-core** gains: a starter chart, source accounts, a Mercury banking-API client and daily sync (`mercury/`: token, accounts, card sign, sync, shadow comparison), a staged import pipeline (`import/`: CSV parser, local PDF extractor, AI statement extractor, accuracy gate, dedupe, transfer matcher, rules, closed-period hold, post/undo), receipts, a file store, an AI provider layer (`AiProvider`: Claude Code and Codex CLIs, Anthropic and OpenAI APIs, a fake; per-task choice; usage tracking) a Keychain `SecretStore` (Mercury token and AI keys), a synthetic data generator (`synth/`, used by tests and the Demo business) and demo seeding.
- **apps/books-local/server** adds thin routes, raw-body uploads, app-level AI provider settings and an in-process daily Mercury scheduler.
- **books-ui** adds the onboarding wizard, the import chooser and review, the Accounts and Receipts screens, rules, Settings → Mercury connection and AI providers, the Mercury comparison screen, demo mode, rename and multi-business in the switcher.

**Tech Stack:** as Plans 1–2 (Node ≥ 24.2, TypeScript strict, Drizzle + PGlite, Express 5, zod, React 19, React Router 7, TanStack Query/Table/Virtual, Vitest, Testing Library, Playwright, Biome), plus:
- `pdfjs-dist` (legacy Node build `pdfjs-dist/legacy/build/pdf.mjs`) for PDF text with positions;
- `pdf-lib` for generating synthetic statement and receipt PDFs (books-core runtime dependency, because the Demo business uses it);
- `@anthropic-ai/sdk` and `openai` (official SDKs) for the API-key providers;
- the user's installed `claude` and `codex` CLIs (not packages), and macOS `security` for the Keychain;
- Mercury's banking API (`https://api.mercury.com/api/v1`, GET only), and its `/books` endpoints for the shadow comparison until Dec 31, 2026.
Pin each new package to an exact version at least two weeks old.

**Spec:** `docs/superpowers/specs/2026-11-22-onboarding-import-and-tax-ready-design.md` (binding: §5 choices, §6 decisions, §7 design) and the base spec `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md` (§8 data model, §9.3 CSV, §10 categorization, §13 corrections).

Also read:
- `docs/superpowers/plans/2026-11-21-plan-2-local-app-and-screens.md` and its outcome: the screens, hooks and conventions this plan extends.
- `docs/mercury-books/reference/chart-of-accounts-template.md`: the source of the starter chart's codes and names.

**Out of scope:** syncing while the app is closed (launchd, spec §9); Mercury Treasury accounts, webhooks and any write to Mercury; subscription sign-in through a web OAuth flow; the Gemini CLI adapter (detected only); OFX/QFX; tax mapping and tax reports (Plan 4); automatic AI categorization (suggestions on request only); hosting.

## Global Constraints

- **Runtime and types:** Node ≥ 24.2. Strict TypeScript, no `any`. Functions of about 50 lines or fewer. Biome lint and format pass.
- **Money:** bigint cents in TypeScript. JSON cents are integer strings in fields ending `Cents`.
- **Dates:** ISO date strings, handled with string date math. Never `new Date("YYYY-MM-DD")`. Use the one local-calendar "today" helper (`localToday`).
- **Locking:** the mirror stays read-only (`READ_ONLY_COMPANY`). Locked periods (`CLOSED_PERIOD`) and the `TAXES_FILED` floor are never bypassed by import, matching, rules or receipts.
- **Writes:** every write is atomic and audited.
- **Module boundaries:** books-ui never imports books-core at runtime. The type-only contract test in `apps/books-local/contract/api-contract.ts` must be extended for every new JSON shape.
- **Server:** loopback-only, with the existing Host/Origin guard.
- **UI:** Maslow design tokens and the app density layer (Plan 2 Global Constraints). Status is always shown as text. Every control is keyboard-operable and labelled. Dialogs and panels trap focus, close on Esc, and return focus. One `h1` per screen.
- **Data safety:** tests never touch `.data/`, and no real financial data is ever committed. Every statement, receipt and image in tests is generated by `synth/`.
- **Commits:** Conventional Commits, each ending with `Authored-By: Rakesh David <rakesh@maslow.ai>`. Stage only `maslow-books/` paths, by explicit path.
- **AI:** tests use fake providers and recorded response fixtures; they never run a real CLI, call a real API or touch the real Keychain. Provider output never posts without passing the accuracy gate (statements) or the match rules and review (receipts). Nothing is sent to a provider the user hasn't turned on.
- **Mercury:** GET requests only; tests use a mocked Mercury API and never call the real one; tests never read `maslow-books/.env.local`; nothing syncs into the real `.data/` until the owner has seen a dry run on a copy (Task 12).
- **Secrets:** API keys and the Mercury token live only in the `SecretStore`; never in the database, logs, error payloads, audit rows or exports; shown masked (last 4).
- **Files:** uploaded statements and receipts are stored under `BOOKS_FILES_DIR` (default `<maslow-books>/.data/files`), git-ignored; tests use a temp dir.
- **Migrations:** drizzle-kit numbering in task order (the first is `0009`); one migration per task that changes the schema; the names in tasks are descriptive, not numbers.

## Review Focus

1. **A card statement printing charges as positive, uploaded as a bank statement.** The chooser sets the sign; the account must match the chooser (`ACCOUNT_KIND_MISMATCH`), so a card file can't be posted with flipped signs onto a checking account.
   *Pinned in:* Task 4 `stage refuses a card statement for a checking account`.
2. **A statement straddling the close date.** Rows on or before the close date are held, the rest post, and the tie-out still covers the whole file.
   *Pinned in:* Task 4 `held rows count in the tie-out but never post`.
3. **The same card payment from both files, uploaded months apart.** Checking first (posts to 19300 clearing, `clearingBalanceNonZero` raised), card file later: the match pairs with the posted row, and clearing returns to zero.
   *Pinned in:* Task 6 `late card file pairs with an already-posted checking payment`.
4. **Two genuine identical transactions on one day** (two $4.50 coffees). Dedupe must not merge them, and re-uploading the file must flag exactly two duplicates.
   *Pinned in:* Task 5 `identical same-day rows are two rows, and both are caught on re-upload`.
5. **An AI provider returns rows that don't tie out, or malformed JSON.** Nothing posts; the review shows the difference or "The AI couldn't read this file" with the reason.
   *Pinned in:* Task 21 `ai rows that do not tie out cannot post` and `invalid ai output is reported, not posted`.
6. **A key ends up somewhere it shouldn't** (an SDK error message, an audit row, a 500 body).
   *Pinned in:* Task 8 `tokens never leak`; Task 17 `keys never leak`; Task 19 `401 → AUTH_FAILED with no key text`.
7. **A synced transaction the Books export already holds.** The overlap window re-fetches Nov 2026 transactions; each must be recognized by its banking id and skipped, never booked twice.
   *Pinned in:* Task 11 `export transactions are never double-booked`; Task 5 `banking id beats fingerprints`.
8. **Card amounts with the wrong sign.** Mercury doesn't document the card `amount` sign; a wrong guess would flip every card charge into income.
   *Pinned in:* Task 10 `mixed signs stop the card` and `methods that disagree stop the card`; Task 11 `card rows use the confirmed sign; a paused card posts nothing`.
9. **Mercury edits a transaction after we posted it** (amount settles differently, a reversal). The books must not change silently.
   *Pinned in:* Task 11 `a change after posting asks, never edits`.

---

## File Structure

```
packages/books-core/src/
├─ chart/starter.ts, chart/tax-categories.ts      starter chart rows; TaxCategory union
├─ ledger/company.ts                              (modify) createCompany chart option, is_demo, onboarding
├─ accounts/source-accounts.ts                    createSourceAccount, updateSourceAccount, listSourceAccounts
├─ files/store.ts                                 FileStore (content-addressed, under BOOKS_FILES_DIR)
├─ import/types.ts                                NormalizedRow, StatementBalances, StatementKind, ExtractResult
├─ import/gate.ts                                 tieOut, continuity
├─ import/stage.ts, import/review.ts, import/post.ts, import/undo.ts, import/held.ts
├─ import/csv/{decode,sniff,detect,dates,amounts,parse,profiles}.ts
├─ import/pdf/{extract,layout,sections,image-only,registry}.ts
├─ import/ai/statement.ts                         AI statement extractor (schema + validation)
├─ import/dedupe.ts, import/transfers.ts
├─ rules/{rules,apply,suggest}.ts
├─ receipts/{receipts,extract,match}.ts
├─ ai/{types,registry,run,usage,prices,schema,fake}.ts, ai/cli/{run-cli,claude-code,codex,gemini-cli,detect}.ts, ai/api/{anthropic,openai,http-errors}.ts
├─ secrets/{store,keychain,memory,run-command}.ts SecretStore (macOS Keychain, in-memory), CommandRunner
├─ mercury/{token,client,org,accounts,card-sign,sync,snapshots,transitions,statements-check,books-pull,shadow}.ts
├─ settings/app-settings.ts                       app-level key/value (AI settings)
├─ synth/{rng,banks,csv,pdf,receipts,png,font5x7,variants}.ts
└─ demo/seed.ts                                   createDemoBusiness
apps/books-local/server/routes/{source-accounts,imports,receipts,files,rules,ai,companies,mercury}.ts, server/mercury-scheduler.ts
packages/books-ui/src/screens/{onboarding,accounts,imports,receipts,rules,settings/mercury,settings/ai}/**, screens/transactions/MercuryComparisonScreen.tsx, components/shell/{CompanySwitcher,DemoBanner,SyncIndicator}.tsx
apps/books-local/e2e/{onboarding,receipts,demo,ai-providers,mercury}.spec.ts
```

---

### Task 1: Starter chart of accounts, tax categories, create a business

**Files:** Create `packages/books-core/src/chart/{starter,tax-categories}.ts`, migration `company_onboarding_tax_category`. Modify `src/db/schema.ts`, `src/ledger/company.ts`, `src/index.ts`, `apps/books-local/server/routes/companies.ts`, `server/schemas.ts`, `contract/api-contract.ts`, `packages/books-ui/src/api/{types,client,hooks}.ts`. Tests: `packages/books-core/test/starter-chart.test.ts`, `apps/books-local/server/test/companies.test.ts`.

**Interfaces:**
- Schema: `companies.is_demo boolean not null default false`, `companies.onboarded_at timestamptz null`; `ledgers.tax_category text null`.
- `type TaxCategory = 'grossReceipts'|'returnsAllowances'|'otherIncome'|'interestIncome'|'costOfGoods'|'advertising'|'carTruck'|'commissions'|'contractLabor'|'depreciation'|'employeeBenefits'|'insurance'|'interestMortgage'|'interestOther'|'legalProfessional'|'officeExpense'|'retirementPlans'|'rentEquipment'|'rentProperty'|'repairs'|'supplies'|'taxesLicenses'|'travel'|'meals'|'utilities'|'wages'|'officerCompensation'|'guaranteedPayments'|'badDebts'|'charitable'|'otherExpenses'|'nonDeductible'|'incomeTaxes'|'ownerEquity'|'balanceSheet'`, exported with `TAX_CATEGORIES`. Form-neutral; Plan 4 maps them to lines.
- `createCompany(db, input: { name: string; booksStartDate: string; kind?: 'working'|'mirror'; chart?: 'starter'|'system'; isDemo?: boolean }): Promise<{ id: string }>`. Default `chart` is `'system'` (today's behaviour: the CLI, Mercury importer and existing tests don't change). `'starter'` inserts `STARTER_CHART` in one transaction, plus an audit row `company.create`.
- `STARTER_CHART: readonly StarterLedger[]`, `StarterLedger = { sortCode; name; type; subType; normalSide; parentCode?: string; requiredPurpose?: string; isRequired?: boolean; reportCashFlow?: boolean; taxCategory: TaxCategory }`. Codes and names from Mercury's template. `subType` values are the report sections' own (`currentAssets`, `nonCurrentAssets`, `transfersBetweenAccounts`, `currentLiabilities`, `nonCurrentLiabilities`, `equity`, `retainedEarnings`, `operatingRevenues`, `otherIncome`, `costOfGoodsSold`, `operatingExpenses`, `otherExpenses`). The rows, as `code name [purpose] → taxCategory`:
  - **Assets:** 10000 Cash and Cash Equivalents → balanceSheet (parent of bank accounts, `reportCashFlow`) · 13000 Prepaid Expenses · 15000 Other Current Assets · 16630 Fixed Assets · 16645 Accumulated Depreciation (credit) · 16900 Security Deposits → balanceSheet · 19000 Transfers Between Accounts [accountTransfers, required] · 19300 Credit Card Payments in Transit [cardPaymentsInTransit, required] → balanceSheet (both `transfersBetweenAccounts`).
  - **Liabilities:** 21000 Credit Cards Payable (parent of cards) · 24200 Sales Taxes Payable · 24500 Short Term Debt · 24900 Other Current Liabilities · 27000 Loans From Shareholders · 27050 Long Term Debt → balanceSheet.
  - **Equity:** 32200 Owner, Partner, or Member Contributions · 32300 Owner, Partner, or Member Draws (debit) · 37000 Dividends and Distributions Paid (debit) → ownerEquity · 80100 Opening Balance Retained Earnings [openingBalances] · 80200 Retained Earnings [retainedEarnings] · 80300 Current Year Earnings [currentYearEarnings] → balanceSheet (all three required).
  - **Revenue:** 41000 Sales Revenue · 41200 Services Revenue · 41300 Product Revenue → grossReceipts · 41250 Services Revenue: Refunds (debit) → returnsAllowances · 41900 Other Revenue · 43500 Other Income · 43520 Credit Card Rewards and Cashback → otherIncome · 43100 Interest Income → interestIncome · 43600 Uncategorized Cash Inflow [uncatInflow, required] → otherIncome.
  - **Expenses:** 51000 Cost of Revenue → costOfGoods · 51400 Payment Processing Fees (COGS) → costOfGoods · 53010 Salaries and Wages → wages · 53100 Officers' Salaries → officerCompensation · 53150 Guaranteed Payments to Partners → guaranteedPayments · 53180 Contractors and Consultants → contractLabor · 53200 Benefits Expense → employeeBenefits · 53300 Retirement Plan Contributions → retirementPlans · 53400 Payroll Taxes → taxesLicenses · 53810 Advertising → advertising · 53910 Rent → rentProperty · 53930 Utilities, Phone, and Internet → utilities · 53950 Repairs and Maintenance → repairs · 54020 Software and Subscriptions → otherExpenses · 54040 Computers and Hardware → supplies · 54820 Business Insurance → insurance · 55020 Legal · 55040 Accounting, Tax, and Audit → legalProfessional · 55390 Gas and Auto → carTruck · 55400 Travel → travel · 55500 Meals → meals · 55600 Entertainment → nonDeductible · 55620 Office Supplies → officeExpense · 55660 Shipping and Postage · 55680 Bank Fees → otherExpenses · 55820 Dues, Licenses, and Registrations → taxesLicenses · 55930 Charitable Contributions → charitable · 56000 Penalties and Settlements → nonDeductible · 56200 Depreciation → depreciation · 59000 Interest Paid → interestOther · 59900 Uncategorized Cash Outflow [uncatOutflow, required] → otherExpenses · 60100 Income Taxes → incomeTaxes.
- `CompanySummary` (and UI `Company`) gain `isDemo: boolean; onboardedAt: string | null`. `listCompanies` order: non-demo working, demo, mirror; then name.
- `completeOnboarding(db, companyId, actor): Promise<void>`: sets `onboarded_at` once; audit `company.onboarded`.
- **Rename** (owner decision): `renameCompany(db, companyId, name: string /* 1–120 chars, trimmed */, actor): Promise<CompanySummary>`; audit `company.rename` with before/after; the mirror refuses (`READ_ONLY_COMPANY`), so it keeps its name. Route `PUT /api/companies/:companyId/name` body `{ name }`.
- **Stable Mercury roles:** schema `companies.mercury_role text null` (`working|mirror`); the migration sets it for companies named "Working books" (kind working) and "Mercury mirror" (kind mirror). The CLI (`books import`, `books tasks`, and Plan 3a's `books changes`) finds its companies by `mercury_role`, falling back to the name only when no row has a role, and new CLI-created companies get the role. Renaming the working books therefore never makes the CLI create a second "Working books". `cli.ts` also changes on the Plan 3a branch; this task starts after Plan 3a is merged.
- Routes: `POST /api/companies` body `{ name: string (1–120); booksStartDate: string }` → 201 `Company` (creates with `chart: 'starter'`); `POST /api/companies/:companyId/onboarding/complete` → 204.

- [ ] **Step 1: Write failing tests:**
  - `starter chart seeds every system purpose once`: a `'starter'` company has exactly one ledger for each of `openingBalances`, `retainedEarnings`, `currentYearEarnings`, `uncatInflow`, `uncatOutflow`, `accountTransfers`, `cardPaymentsInTransit`.
  - `every starter ledger has a tax category`, and `balanceSheet` / `incomeStatement` on a fresh starter company with one posted entry do not throw.
  - `a Mercury import into a starter company adds no duplicate purposes`: working import of the mini fixture into a `'starter'` company → still one ledger per purpose (the importer adopts seeds by purpose, Plan 2 rule).
  - `default createCompany is unchanged`: no `chart` → exactly 2 ledgers (80200, 80300).
  - Server: `POST /api/companies` → 201 with `isDemo false`, `onboardedAt null`; blank name → 400; `GET /api/companies` lists it.
  - `rename keeps the CLI working`: import the mini fixture through the CLI path, rename the working company to "Fictional Studio LLC", run the working import again → no new company is created and the run is the usual no-op; renaming the mirror → `READ_ONLY_COMPANY`; the audit has `company.rename`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Extend the contract test with `Company`.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run lint` pass.
- [ ] **Step 5:** Commit `feat(core): starter chart with tax categories; create a business`.

### Task 2: One app for any number of businesses (and the mirror pair)

**Files:** Modify `packages/books-ui/src/api/provider.tsx`, `components/shell/{AppShell,CompanySwitcher,companySwitch}.tsx|ts`, `screens/settings/SettingsScreen.tsx`, `apps/books-local/src/routes.tsx`, `apps/books-local/e2e/seed.ts` (comment only). Create `components/shell/{CreateBusinessDialog,DemoBanner}.tsx`, `components/shell/demoMode.ts`. Tests: `packages/books-ui/test/{shell,company-switcher}.test.tsx`.

**Interfaces:**
- Remove `DEFAULT_COMPANY_NAME`. `pickCompany(companies, storedId, demoMode)`:
  - demo mode on → stored id if it is a demo, else the first demo;
  - otherwise → stored id if it exists and is not a demo, else the first non-demo `working` company, else the first company;
  - no companies → `null`, and `Root` redirects to `/welcome` (Task 26).
- `useDemoMode(): { on: boolean; enter(companyId: string): void; exit(): void }`, stored in `localStorage` key `maslow-books.demoMode` (try/catch, as for the company id).
- `CompanySwitcher`:
  - a single company and no mirror/demo → the business name as text plus a "Businesses" menu button (no select);
  - options: non-demo businesses by name; the mirror as "<name> (Mercury mirror, read-only)"; demos as "<name> (Demo)"; then actions "Create a business…" and "Open the demo business";
  - in demo mode only demo businesses are listed and the menu offers "Exit demo mode";
  - switching still goes through the leave guard (`useSwitchCompany`).
- `CreateBusinessDialog`: name, books start date (default Jan 1 of the current year, from `localToday`); on success switches to the new business and navigates to `/onboarding`.
- `DemoBanner` text: "Demo business — sample data, not real books", with an "Exit demo mode" button. Shown above the header whenever the selected company `isDemo`. The mirror banner shows only for `kind === 'mirror'` (unchanged constant).
- **Single-company audit** (each item gets a test or a code change):
  - Settings: the close/taxes sections render for any working company; no text mentions "Working books".
  - Settings → Business details gets **Rename business** (a dialog with the name field, prefilled with the legal name when the profile has one; hidden for the mirror). The switcher and page titles update after saving.
  - Home, Transactions, Reports, Chart, Journal, Invoices, Tasks: render for a company with zero entries (empty states, not errors). Invoices shows "No invoices" for non-Mercury companies.
  - Server routes: none look up a company by name (`grep -rn "Working books" apps packages/books-ui` returns only tests and the CLI).
  - The CLI keeps finding its companies by name (`Working books` / `Mercury mirror`), because Mercury users' data uses them.

- [ ] **Step 1: Write failing tests:**
  - `opens on the only business, whatever its name`: companies `[{name:'Acme', kind:'working'}]` → selected Acme; no switcher `<select>`; no mirror banner.
  - `mirror pair still works`: `[working 'Working books', mirror]` → opens on the working one; the mirror option reads "(Mercury mirror, read-only)"; selecting it shows the mirror banner.
  - `demo mode hides real businesses`: `[Acme, Demo (isDemo)]`, enter demo mode → only the demo is listed, the demo banner is visible, and Exit demo mode returns to Acme.
  - `no companies redirects to /welcome`.
  - `every screen renders for an empty business`: mount each screen with stubbed empty responses → its `h1` renders and no error alert.
  - `create a business switches to it`: submit the dialog → POST body `{ name, booksStartDate }`, the switcher shows the new name, location `/onboarding`.
  - `rename business`: the dialog sends `PUT …/name`; the switcher shows the new name; no Rename action for the mirror.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass; the existing e2e (`npm run e2e`) still passes (mirror pair unchanged).
- [ ] **Step 5:** Commit `feat(ui): any number of businesses, create a business, demo mode`.

### Task 3: Source accounts and the Accounts screen

**Files:** Create `packages/books-core/src/accounts/source-accounts.ts`, migration `source_account_kind`, `apps/books-local/server/routes/source-accounts.ts`, `packages/books-ui/src/screens/accounts/{AccountsScreen,AccountForm}.tsx`. Modify schema, `routes.tsx`, `nav.ts` (add "Accounts" after Transactions), contract, UI api files. Tests: `packages/books-core/test/source-accounts.test.ts`, `apps/books-local/server/test/source-accounts.test.ts`, `packages/books-ui/test/accounts.test.tsx`.

**Interfaces:**
- Schema: `source_accounts` gains `kind text` (`checking|savings|creditCard|loan|cash|other`, null for Mercury-imported rows), `institution text null`, `last4 text null` (4 digits, display only), `archived boolean default false`.
- `type SourceAccountKind = 'checking'|'savings'|'creditCard'|'loan'|'cash'|'other'`; `accountClass(kind): 'bank'|'card'|'loan'` (`checking|savings|cash|other` → bank).
- `createSourceAccount(db, companyId, input: { name: string; kind: SourceAccountKind; institution?: string; last4?: string; openingBalance?: { date: string; amountCents: Cents } }, actor): Promise<SourceAccountView>`:
  - creates the account's ledger: bank → asset under 10000, `subType 'currentAssets'`, `financial_account_type 'bankAccount'`, `report_cash_flow true`; card → liability under 21000, `subType 'currentLiabilities'`, `'creditCard'`; loan → liability under 27050, `subType 'nonCurrentLiabilities'`, `'loan'`. The parent is used only when that code exists (Mercury-imported charts may lack 27050). Sort code: next free 4-digit code from 1101 / 2101 / 2701.
  - `origin 'manual'`, `normal_side` debit for bank, credit for card/loan.
  - optional opening balance, `amountCents` in statement terms (bank balance; amount owed): one entry on `date` (bank: Dr account / Cr 80100; card/loan: Cr account / Dr 80100), `is_opening_balance true`; `CLOSED_PERIOD` if `date` ≤ close date; `MISSING_OPENING_LEDGER` if the company has no `openingBalances` ledger.
  - `READ_ONLY_COMPANY` on the mirror; audit `source_account.create`.
- `updateSourceAccount(db, companyId, id, patch: { name?; institution?; last4?; archived?; openingBalance?: { date; amountCents } | null }, actor)`: renames the ledger with the account; replaces the opening entry (refused when it is locked). This resolves the Plan 2 carry-over "editing opening balances" for source accounts; `financialAccountType` follows `kind` and is not edited directly.
- `listSourceAccounts(db, companyId): Promise<SourceAccountView[]>`, `SourceAccountView = { id; name; kind: SourceAccountKind|null; accountClass: 'bank'|'card'|'loan'; origin; institution; last4; ledgerId; ledgerCode; balanceCents: Cents /* statement terms: bank balance, card/loan owed */; lastImport: { batchId; date: string; periodEnd: string|null } | null; archived }`. Mercury-imported accounts derive `accountClass` from `financial_account_type`.
- Routes: `GET /source-accounts`, `POST /source-accounts`, `PUT /source-accounts/:id`.
- `AccountsScreen` (`/accounts`): table Name, Type, Institution, Account (`••1234`), Balance, Last import; "Add account" opens `AccountForm` in a `SidePanel` (kind radio group with plain labels "Checking", "Savings", "Credit card", "Loan", "Cash", "Other"; name; institution; last 4; optional opening balance date and amount). Each row's "Import history" lists that account's batches (Task 23 fills it).

- [ ] **Step 1: Write failing tests:**
  - `a checking account gets a cash ledger under 10000`: code 1101 (starter company), `report_cash_flow true`, balance `0n`.
  - `a card account gets a liability under 21000` with `financial_account_type 'creditCard'`, code 2101; a second card gets 2102.
  - `opening balance posts against 80100`: checking 2026-01-01 `250000n` → balance sheet Checking 2,500.00 and `balanceCents 250000n`; card 2026-01-01 `80000n` owed → Credit Cards Payable child 800.00 (credit) and `balanceCents 80000n`.
  - `opening balance in a closed period is refused` (`CLOSED_PERIOD`); `mirror refuses new accounts` (`READ_ONLY_COMPANY`).
  - `Mercury-imported accounts list with their class`: working import of the mini fixture → "Mercury Credit" has `accountClass 'card'`.
  - UI: the form submits `{ kind: 'creditCard', name, last4: '4242' }`; the table shows `••4242` and "Credit card".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: source accounts with their own ledgers, opening balances and the Accounts screen`.

### Task 4: Staged import batches, the accuracy gate, closed-period hold, post and undo

**Files:** Create `packages/books-core/src/import/{types,gate,stage,review,post,undo,held}.ts`, `src/files/store.ts`, migration `import_batches`. Tests: `packages/books-core/test/import-gate.test.ts`, `test/import-batch.test.ts`, `test/file-store.test.ts`.

**Interfaces:**
- **Types** (`import/types.ts`):
  - `type StatementKind = 'bank'|'card'`.
  - `NormalizedRow = { index: number; date: string; description: string; amountCents: Cents /* + money in to this account's side: deposit, card payment or credit; − money out: withdrawal, card charge */; runningBalanceCents: Cents | null; bankRef: string | null; page: number | null }`.
  - `StatementBalances = { periodStart: string|null; periodEnd: string|null; beginningCents: Cents|null; endingCents: Cents|null; source: 'file'|'user'|null }`, in statement terms (bank balance; card amount owed).
  - `ExtractResult = { kind: 'rows'; rows: NormalizedRow[]; balances: StatementBalances; warnings: string[]; extractor: 'csv'|'pdfLocal'|'ai' } | { kind: 'needsMapping'; csv: CsvPreview } | { kind: 'imageOnly'; pages: number } | { kind: 'unrecognized'; reason: string } | { kind: 'unreadable'; reason: string }`.
- **Gate** (`import/gate.ts`):
  - `tieOut(rows: { amountCents: Cents; runningBalanceCents: Cents|null }[], balances: StatementBalances, kind: StatementKind): TieOut`.
  - `TieOut = { status: 'tiesOut'|'difference'|'needsBalances'|'notVerifiable' /* Mercury sync only, Task 11 */; expectedEndingCents: Cents|null; differenceCents: Cents|null; firstBreak: { index: number; computedCents: Cents; statedCents: Cents } | null }`.
  - Bank: `expectedEnding = beginning + Σ amount`; card: `expectedEnding = beginning − Σ amount`; `difference = ending − expectedEnding`. `firstBreak`: the first row whose stated running balance differs from the computed one.
  - `continuity(db, companyId, sourceAccountId, balances, kind): Promise<{ status: 'connected'|'gap'|'firstImport'; ledgerBalanceCents: Cents }>` (the account ledger's balance in statement terms the day before `periodStart`). Shown, never blocking.
- **File store** (`files/store.ts`): `createFileStore(rootDir: string, db: BooksDb): FileStore` (shipped in Task 4: the store writes the `files` table itself); `FileStore.put(companyId: string, bytes: Uint8Array, meta: { fileName: string; mediaType: string }): Promise<StoredFile>`; `read(companyId, fileId): Promise<{ bytes: Uint8Array; file: StoredFile }>`; `pathFor(companyId, fileId): Promise<string>` (async: it reads the file's hash and name from its row). `defaultFilesDir()` returns `BOOKS_FILES_DIR`, else `<maslow-books>/.data/files`. `StoredFile = { id; sha256; fileName; mediaType; byteSize }`. Path `<root>/<companyId>/<sha[0..2]>/<sha>.<ext>`; table `files` (id, company_id, sha256, file_name, media_type, byte_size, created_at; unique (company_id, sha256)). The same bytes twice return the existing row. `rootDir` must not be inside the repo's git-tracked paths (default `<maslow-books>/.data/files`).
- **Tables** (`0011`):
  - `import_batches`: id, company_id, source_account_id, statement_kind, format (`csv|pdf|mercuryApi`), extractor (`csv|pdfLocal|ai|mercuryApi`), file_id, status (`staged|posted|discarded|undone`), period_start, period_end, beginning_cents, ending_cents, balance_source, csv_mapping jsonb, profile_id, effects jsonb (what posting changed, for undo), created_at, posted_at, undone_at.
  - `import_rows`: id, batch_id, company_id, idx, date, description, amount_cents, running_balance_cents, bank_ref, page, excluded bool, edited bool, added bool, status (`new|duplicate|probableDuplicate|held`), decision (`post|skip|null`), duplicate_of_bank_transaction_id, ledger_id, category_source (`rule|user|transfer|null`), rule_id, transfer jsonb, posted_bank_transaction_id.
  - `bank_transactions` gains `import_batch_id`, `fingerprint`, `fingerprint_occurrence int`; `journal_entries` gains `import_batch_id`.
- **Stage** (`import/stage.ts`):
  - `stageStatement(db, store, companyId, input: { sourceAccountId: string; statementKind: StatementKind; fileName: string; mediaType: string; bytes: Uint8Array }, extract: (bytes, ctx) => Promise<ExtractResult>, actor): Promise<{ batchId: string }>`.
  - Refuses `ACCOUNT_KIND_MISMATCH` (card statement for a bank-class account, or the reverse), `READ_ONLY_COMPANY`, unknown account `NOT_FOUND`.
  - Stores the file, runs `extract`, writes rows, then runs the row analysis: closed-period hold (`date ≤ close date` → `status 'held'`), dedupe (Task 5), transfers (Task 6), rules (Task 7). Each analysis is a function `(tx, batch, rows) => Promise<void>` registered in `ROW_ANALYSES`, so later tasks plug in without changing `stageStatement`.
- **Review** (`import/review.ts`): `getBatchReview(db, companyId, batchId): Promise<BatchReview>`:
  ```
  BatchReview = {
    batch: { id; sourceAccountId; sourceAccountName; statementKind; format; extractor; fileName; status; createdAt; postedAt|null; sameFileBatch: { id; createdAt } | null },
    parse: { ok: true } | { ok: false; reason: 'imageOnly'|'unrecognized'|'unreadable'|'needsMapping'|'aiFailed'; message: string },
    csv: CsvPreview | null,
    balances: StatementBalances, tieOut: TieOut, continuity: { status; ledgerBalanceCents },
    rows: ReviewRow[],
    groups: { payeeKey: string; label: string; count: number; totalCents: Cents; ledgerId: string|null }[],
    counts: { total; toPost; duplicates; probable; held; transfers; undecided },
    canPost: boolean, blockers: ('PARSE_FAILED'|'NEEDS_BALANCES'|'NOT_TIED_OUT'|'UNDECIDED_ROWS')[]
  }
  ReviewRow = { id; index; date; description; amountCents; runningBalanceCents|null; excluded; edited; added;
    status: 'new'|'duplicate'|'probableDuplicate'|'held'; decision: 'post'|'skip'|null;
    duplicateOf: { bankTransactionId; date; description; amountCents; batchId: string|null } | null;
    transfer: TransferProposal | null;   // Task 6
    category: { ledgerId: string|null; ledgerName: string|null; source: 'rule'|'user'|'transfer'|null; ruleId: string|null } }
  ```
  - The tie-out uses **every non-excluded row**, including duplicates and held rows (they are still on the statement).
- **Edits:** `setBalances(db, companyId, batchId, b: { periodStart?; periodEnd?; beginningCents?; endingCents? }, actor)` (source becomes `'user'`); `editRow(db, companyId, batchId, rowId, patch: { date?; description?; amountCents?; excluded?; decision?: 'post'|'skip'; ledgerId?: string|null }, actor)`; `addRow(db, companyId, batchId, row: { date; description; amountCents }, actor)`. Every edit is audited (`import.edit_row`, `import.set_balances`) and re-runs the analyses for that row.
- **Post** (`import/post.ts`): `postBatch(db, companyId, batchId, actor): Promise<{ posted: number; skipped: number; held: number; transfersMatched: number; entriesRepointed: number }>`:
  - throws `ImportGateError` (`code: 'NOT_TIED_OUT'|'UNDECIDED_ROWS'|'NEEDS_BALANCES'|'PARSE_FAILED'|'BATCH_NOT_STAGED'`, `details: { blockers }`) unless `canPost`;
  - one transaction: for each row with decision `post` (default for `new`; `skip` default for `duplicate`; `held` never): a `bank_transactions` row (description, amount, `posted_at` = date at 12:00 UTC, fingerprint) and an entry `creation_source 'transaction'`, `review_status 'unreviewed'`, `import_batch_id`, lines: the account ledger `+amountCents`, the category `−amountCents` (category = row ledger, else uncategorized inflow/outflow by sign);
  - rule-categorized rows add an `autocat_results` row (`source 'rule'`, evidence `{ ruleId, matched }`);
  - writes `effects`, audit `import.post`, then runs `detectInTransaction`.
- **Undo** (`import/undo.ts`): `undoBatch(db, companyId, batchId, actor)`: removes the batch's entries, lines, bank transactions and matches, and reverses repoints from `effects`; `UNDO_LOCKED` if any affected entry is now on or before the close date; status `undone`; audit `import.undo`. `discardBatch` for staged batches.
- **Held rows** (`import/held.ts`): `dismissHeldRow(db, companyId, batchId, rowId, actor)` (decision `skip`, audited) and `postHeldRowAsCorrection(db, companyId, batchId, rowId, input: { ledgerId: string; note: string; date?: string }, actor)`: one entry dated `date` (default the first open day, must be after the close date) with the account line and the chosen ledger, `prior_period_correction true`, `corrects_entry_id null`, description "Correction: <original date> <description>", memo with the original date; audit `import.held_correction`.

- [ ] **Step 1: Write failing tests:**
  - **Gate** (`import-gate.test.ts`): bank 1000.00 + [+250.00, −40.25] = 1209.75 → `tiesOut`; ending 1209.70 → `difference -5n`; card owed 500.00 − [−120.00 charge, +500.00 payment] = 120.00 → `tiesOut`; missing ending → `needsBalances`; running balances `[1250.00, 1209.70]` → `firstBreak.index 1`.
  - **File store:** same bytes twice → one `files` row and one file on disk; path is under the temp root.
  - **Batch** (`import-batch.test.ts`, starter company, a checking account, a hand-made `extract` returning rows):
    - `stage refuses a card statement for a checking account` → `ACCOUNT_KIND_MISMATCH`.
    - `a tied-out batch posts`: 3 rows → `posted 3`; 3 bank-feed entries, unreviewed, on Uncategorized Inflow/Outflow by sign; trial balance balances; audit `import.post`.
    - `an untied batch cannot post` → `NOT_TIED_OUT`, nothing written.
    - `held rows count in the tie-out but never post`: close the books through 2026-01-31; a statement 2026-01-15..2026-02-14 with 2 January rows and 2 February rows → review `counts.held 2`, `tiesOut`, post → `posted 2, held 2`; `postEntry` was never called for the held rows.
    - `taxes-filed floor`: with `taxesFiledThrough` = close date, held rows can't be posted as corrections dated before it (`CLOSED_PERIOD`).
    - `held row becomes a prior-period correction`: dated the first open day, flagged, with the note.
    - `undo restores the books`: post then undo → trial balance equals the pre-post snapshot; status `undone`; `UNDO_LOCKED` after closing past the batch.
    - `excluding a junk row changes the tie-out` and is audited.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): staged import batches with a tie-out gate, closed-period hold, post and undo`.

### Task 5: Dedupe: fingerprints, near-matches, review

**Files:** Create `packages/books-core/src/import/dedupe.ts`; register it in `ROW_ANALYSES`; modify `import/post.ts` (store fingerprints). Tests: `test/dedupe.test.ts`.

**Interfaces:**
- `normalizeDescription(s): string`: uppercase; strip digits runs ≥ 4, card masks, `#`, `*`, punctuation; collapse spaces; drop words `POS`, `DEBIT`, `PURCHASE`, `ACH`, `CARD`.
- `fingerprint(sourceAccountId, date, amountCents, description): string` = sha256 of `sourceAccountId|date|amountCents|normalizeDescription(description)`; occurrence = the row's 1-based count among rows with the same fingerprint in its file.
- `similarity(a, b): number`: token Jaccard of normalized descriptions.
- `dedupeAnalysis`: for each row, against the account's existing bank transactions (posted uploads with fingerprints, and Mercury-export rows by computed fingerprint) and against rows of *other* staged batches of the same account:
  - **exact by banking id:** a row whose `bankRef` equals an existing `ext_bank_id` of the company → `duplicate` (checked first; Mercury sync rows carry the Mercury transaction id);
  - **exact:** same fingerprint and an existing occurrence with the same index → `status 'duplicate'`, `decision 'skip'`, `duplicateOf` set;
  - **probable:** same amount and `|days| ≤ 3` with `similarity ≥ 0.5`, or `|days| ≤ 1` at any similarity → `status 'probableDuplicate'`, `decision null` (blocks posting until decided);
  - each existing transaction is claimed by at most one row (greedy by score).
- `sameFileBatch`: a previous non-discarded batch with the same `file_id` (same SHA-256) → shown in the review header.

- [ ] **Step 1: Write failing tests:**
  - Rows come from a stub `extract` (the parsers arrive in Tasks 15–16).
  - `re-upload flags every row`: post a 10-row file, stage the same bytes again → all rows `duplicate`, `sameFileBatch` set, post → `posted 0, skipped 10`.
  - `identical same-day rows are two rows, and both are caught on re-upload`: the two coffees post as two rows; on re-upload both are `duplicate` (occurrences 1 and 2).
  - `same month, different wording`: post rows, then stage the same transactions with reworded descriptions (as a PDF would print them) → every row is `duplicate` or `probableDuplicate`, none `new`.
  - `banking id beats fingerprints`: a staged row whose `bankRef` equals an existing `ext_bank_id` is `duplicate` even with a different description (Task 11 relies on this).
  - `overlapping statements`: Jan 1–31 posted, then Jan 15–Feb 14 → the Jan 15–31 rows are flagged, the February rows are `new`.
  - `probable duplicates block posting until decided` → `UNDECIDED_ROWS`; decide `post` → posts; decide `skip` → skipped and listed in the batch.
  - `Mercury-export rows are candidates`: working import of the mini fixture; a CSV for "Mercury Checking" containing E8 → E8's row is flagged.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): import dedupe by fingerprint and near-match, never silent`.

### Task 6: Transfers across sources, and the card payments booked to Credit Cards Payable

**Files:** Create `packages/books-core/src/import/transfers.ts`, migration `transfer_matches`. Modify `import/post.ts`, `import/undo.ts`, `cleanup/detectors.ts` (export `CARD_PAYABLE_LEDGER_SQL`, reuse it in `cardPaymentToCardPayable`). Tests: `test/transfers.test.ts`.

**Interfaces:**
- Table `transfer_matches`: id, company_id, kind (`cardPayment|ownTransfer`), from_bank_transaction_id, to_bank_transaction_id, method (`auto|user`), score numeric, created_at, batch_id; unique per bank transaction.
- `findClearingLedger(tx, companyId, kind): Promise<string>`:
  - `cardPayment` → purpose `cardPaymentsInTransit`, else sort code 19300, else the `ownTransfer` ledger;
  - `ownTransfer` → purpose `accountTransfers`, else sort code 19000;
  - none → `MISSING_CLEARING_LEDGER` (the review tells the user to add it from the Chart of accounts).
- `type TransferProposal = { kind: 'cardPayment'|'ownTransfer'; counterpart: { type: 'staged'|'posted'|'existingCardPayable'; id: string; accountName: string; date: string; amountCents: Cents; description: string; locked: boolean }; score: number; existingEntryAction: 'repointToClearing'|'needsCorrection'|null; confirmed: boolean }`.
- `transferAnalysis` (registered after dedupe; skips duplicate/held rows). Candidates for a row of account A, amount `x`:
  - rows staged in other open batches of the company, account ≠ A, amount `−x`;
  - posted bank transactions of other accounts, amount `−x`, whose entry's non-bank line is on a clearing ledger and is not yet in `transfer_matches`;
  - **existing card-payable entries** (only when A is a card and `x > 0`): bank-feed entries of other (non-card) accounts with amount `−x` whose non-bank line matches `CARD_PAYABLE_LEDGER_SQL` (`financial_account_type='creditCard' or sort_code='21000'`), i.e. the `cardPaymentToCardPayable` shape;
  - date difference 0–5 business days (Mon–Fri; `addBusinessDays` in `dates.ts`). Score = 1 − days/10, +0.1 if a description contains "PAYMENT"/"TRANSFER"/"THANK YOU"/the other account's last4. Best candidate wins; a candidate is used once.
- Proposals start `confirmed: true` when there is one candidate with score ≥ 0.7, otherwise `confirmed: false`; the user confirms, changes or removes a proposal with `setTransfer(db, companyId, batchId, rowId, { counterpartId: string|null }, actor)`. The batch review lists every proposal; the existing-entry action is spelled out: "Also move <date> <description> from Credit Cards Payable to Credit Card Payments in Transit".
- Posting (`postBatch`):
  - a row with a confirmed proposal posts its category line to the clearing ledger (`category_source 'transfer'`);
  - `staged` counterpart in the same batch or posted earlier in this call: one `transfer_matches` row;
  - `posted` counterpart: a `transfer_matches` row only (its entry already uses clearing);
  - `existingCardPayable` counterpart, entry unlocked: `existingEntryAction 'repointToClearing'` moves that entry's card-payable line to the clearing ledger (same `recategorizeEntry` validation, audited `entry.recategorize` with `actor` and `detail.reason 'transferMatch'`), records it in `effects` for undo, plus the match;
  - `existingCardPayable` counterpart, entry locked: the row posts to clearing; the match is recorded; the review and the batch's post result list `needsCorrection` entries, each linking to `/cleanup-tasks?correct=<entryId>` (Plan 2's correction dialog, defaulting the ledger to the clearing ledger); nothing in the closed period changes.
  - an unmatched row whose description looks like a transfer is **not** auto-booked to clearing (rules may do that); it stays uncategorized for review.
- After post, `detectInTransaction` auto-resolves the `cardPaymentToCardPayable` task of every repointed entry and the clearing task when clearing returns to zero.

- [ ] **Step 1: Write failing tests** (starter company with checking 1101 and card 2101 unless noted):
  - `checking and card uploaded together match as one transfer`: checking −500.00 on Mar 3 and card +500.00 on Mar 4 in two batches → both proposals confirmed; post both → 19300 balance 0; one `transfer_matches` row; P&L has no 500.00 expense.
  - `late card file pairs with an already-posted checking payment`: checking posted with the payment categorized to 19300 (user choice) → `clearingBalanceNonZero` open; card batch later → proposal `posted`; post → clearing 0, task auto-resolved.
  - `own transfer between checking and savings` → `kind 'ownTransfer'`, clearing 19000.
  - **The 74-task shape** (working import of the mini fixture, whose system chart has 19000 but no 19300, so card payments use the 19000 fallback; plus an open-period copy of E4: a 2026-02-20 Mercury Checking −300.00 bank-feed entry to Credit Cards Payable, posted in the test, which raises `cardPaymentToCardPayable`):
    - `a card payment matches the existing card-payable entry and repoints it`: create a card source account "Summit Card" (ledger 2102 under 21000) and stage a +300.00 payment on 2026-02-21 → proposal `existingCardPayable` with `repointToClearing`; post → the existing entry's line and the card row's line are both on 19000; 19000 = 0; total liabilities fall by 300.00 once, not twice; the task is auto-resolved; the audit has `entry.recategorize` with `reason 'transferMatch'`.
    - `a locked card-payable entry gets a correction link, not an edit`: E4 (2025-08-01, locked) and a card payment +300.00 on 2026-01-02 (the copy above removed) → `needsCorrection` lists E4; E4's lines are unchanged; the row posts to 19000.
    - `undo reverses the repoint`: undo the batch → the existing entry is back on Credit Cards Payable and its task reopens on the next detection.
  - `two candidates leave the proposal unconfirmed` (two checking −500.00 rows on the same day) → `confirmed false`; posting ignores unconfirmed proposals, so the card row's line is on Uncategorized Cash Inflow and no `transfer_matches` row exists.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): match transfers and card payments across sources, including existing card-payable entries`.

### Task 7: Categorization rules (core and routes)

**Files:** Create `packages/books-core/src/rules/{rules,apply,suggest}.ts`, migration `rules`, `apps/books-local/server/routes/rules.ts`. Register `rulesAnalysis`. Tests: `test/rules.test.ts`, `apps/books-local/server/test/rules.test.ts`.

**Interfaces:**
- Table `rules`: id, company_id, name, priority int, enabled bool, match jsonb, ledger_id, hit_count int, last_applied_at, created_at.
- `RuleMatch = { descriptionContains: string[] /* any, case-insensitive, compared after normalizeDescription */; direction?: 'in'|'out'; sourceAccountId?: string; minCents?: Cents; maxCents?: Cents /* absolute amount */ }`.
- `listRules`, `saveRule(db, companyId, input: { id?; name; priority?; enabled?; match: RuleMatch; ledgerId: string }, actor): Promise<RuleView>` (`UNKNOWN_LEDGER`, empty `descriptionContains` → `RULE_EMPTY`; new rules get `max(priority)+10`), `deleteRule`, `reorderRules(ids: string[])`; all audited (`rule.save`, `rule.delete`, `rule.reorder`).
- `firstMatchingRule(rules, row: { description; amountCents; sourceAccountId }): RuleView | null`: enabled rules in `priority` ascending, then `created_at`.
- `rulesAnalysis`: for `new` rows without a transfer proposal or user category → `ledgerId` + `category_source 'rule'` + `rule_id`. Posting increments `hit_count` and records `autocat_results` (`source 'rule'`, `method 'rule'`, confidence 1, evidence `{ ruleId, ruleName, matched: '<term>' }`), so the Transactions badge shows "Rule" (Plan 2 badge rules).
- `previewRule(db, companyId, match): Promise<{ count: number; sample: TransactionRow[] /* 10 */ }>` over **unreviewed, open-period, uncategorized** bank entries; `applyRuleToExisting(db, companyId, ruleId, actor): Promise<{ updated: number }>` recategorizes exactly those (never reviewed, locked or already-categorized entries).
- `ruleFromCategorization(db, companyId, entryId): Promise<{ suggested: { name; match: RuleMatch; ledgerId } }>`: the entry's normalized description's longest distinctive token run (≥ 4 chars, not a stop word), direction from the sign, the entry's category.
- Batch grouping (`groups` in `BatchReview`): uncategorized `new` rows grouped by `payeeKey` = first two tokens of the normalized description, sorted by count desc. `categorizeGroup(db, companyId, batchId, { payeeKey, ledgerId, saveRule: boolean }, actor)` sets the category on every row of the group (`category_source 'user'`) and, with `saveRule`, saves a rule `descriptionContains [payeeKey]`.
- `CategorySuggester = { id: string; suggest(rows: { description; amountCents }[]): Promise<({ ledgerId: string; confidence: number; why: string } | null)[]> }`. `rulesSuggester` implements it; Task 21 adds the AI suggester.
- Routes: `GET /rules`, `POST /rules`, `PUT /rules/:id`, `DELETE /rules/:id`, `POST /rules/reorder`, `POST /rules/preview`, `POST /rules/:id/apply`, `GET /entries/:entryId/rule-suggestion`, `POST /imports/:batchId/groups` (categorizeGroup).

- [ ] **Step 1: Write failing tests:**
  - `priority decides`: rules "NORTHWIND" → Software (priority 10) and "NORTHWIND CLOUD" → Hosting (priority 5) → "NORTHWIND CLOUD 8812" goes to Hosting.
  - `rules apply on import and show as Rule`: stage + post → the entry's badge is `'rule'`, `autocat_results.evidence.ruleId` set, `hit_count 1`.
  - `direction and amount bounds` filter as specified.
  - `apply to existing never touches reviewed or locked entries`: preview count excludes them; apply updates only the counted ones.
  - `rule from a categorization`: E2-like "BLUEBIRD OFFICE SUPPLY #4411" → `descriptionContains ['BLUEBIRD OFFICE SUPPLY']`.
  - `group categorize with save rule`: 12 rows of "CORNER BISTRO …" → one group; categorize to Meals with `saveRule` → 12 rows categorized and one rule saved.
  - Server: CRUD round-trip; unknown ledger → 422 `UNKNOWN_LEDGER`; mirror → 409.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): categorization rules on import, rule suggestions and group categorize`.

### Task 8: `SecretStore` and the Mercury token in Settings

**Files:** Create `packages/books-core/src/secrets/{store,keychain,memory,run-command}.ts`, `src/mercury/token.ts`, migration `mercury_connection`, `apps/books-local/server/routes/mercury.ts` (token routes), `packages/books-ui/src/screens/settings/mercury/{MercurySection,TokenSteps,TokenDialog}.tsx`. Modify `server/app.ts` (secret store from env), `SettingsScreen.tsx`, contract, UI api files. Tests: `packages/books-core/test/{secret-store,keychain,mercury-token}.test.ts`, `apps/books-local/server/test/mercury-token.test.ts`, `packages/books-ui/test/mercury-settings.test.tsx`.

**Interfaces:**
- **Secret store** (`secrets/`):
  - `interface SecretStore { get(account: string): Promise<string | null>; set(account: string, value: string): Promise<void>; delete(account: string): Promise<void> }`; service name `ai.maslow.books`; `LOCAL_OWNER_ID = 'local-owner'` (hosting carry-over: becomes the Clerk user id). Accounts: `mercury-token:<companyId>`, and (Task 17) `ai-key:<providerId>:<ownerId>`.
  - `createMemorySecretStore(): SecretStore` (tests, e2e).
  - `createKeychainSecretStore(opts?: { run?: CommandRunner }): SecretStore`, macOS `security`:
    - read: `security find-generic-password -s ai.maslow.books -a <account> -w` (stdout is the secret; exit 44 → `null`);
    - write: `security -i` with the command on **stdin**: `add-generic-password -U -s "ai.maslow.books" -a "<account>" -w "<value>"` and a newline, so the secret never appears in any process's argv;
    - delete: `security delete-generic-password -s ai.maslow.books -a <account>` (exit 44 → no-op).
    - `value` must match `/^[\x21-\x7E]{8,512}$/` with no `"` or `\` (`INVALID_SECRET`, message without the value); `account` must match `/^[a-z0-9:.-]+$/`.
    - Guard: without an injected `run`, the constructor throws when `process.env.VITEST` is set, so tests never reach the real Keychain.
  - `CommandRunner = (cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; stdin?: string; timeoutMs: number }) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>` (default `execFile`, no shell; Task 18 reuses it).
  - Server: `BOOKS_SECRET_STORE=memory` selects the memory store (e2e); default Keychain on macOS, memory with a startup warning elsewhere.
- **Token** (`mercury/token.ts`, table `mercury_connections`: company_id pk, token_last4, connected_at, org_id, org_name, sync_start date, status, updated_at; never the token):
  - `saveMercuryToken(db, secrets, companyId, token, actor)`: trims; must start with `secret-token:` or be ≥ 20 printable chars (`INVALID_TOKEN`, message without the value); stores it in the `SecretStore`; writes `token_last4`; audit `mercury.token_set` with `last4` only. Working companies only (`READ_ONLY_COMPANY` on the mirror, `NOT_A_WORKING_COMPANY` on a demo).
  - `importTokenFromEnvFile(db, secrets, companyId, envPath: string, actor): Promise<{ last4: string }>`: reads **only** the line `MERCURY_API_TOKEN=…` from `envPath` (quotes stripped), then `saveMercuryToken`. The server passes the fixed path `<maslow-books>/.env.local`; it is never a request parameter. Missing file or key → `ENV_TOKEN_NOT_FOUND`. Tests use a temp file and never the real one.
  - `removeMercuryToken(...)`; `getMercuryConnection(db, companyId): Promise<{ connected: boolean; tokenLast4: string | null; org: { id; name } | null; syncStart: string | null; status: string }>`.
- **Routes:** `GET /mercury/connection`; `PUT /mercury/token` body `{ token }` (body never logged or echoed; a failure returns a fixed message); `POST /mercury/token/import-env`; `DELETE /mercury/token`.
- **UI — Settings → "Mercury connection"** (working companies only):
  - `TokenSteps`, numbered, plain words: 1. In Mercury, open Settings → API Tokens (app.mercury.com/settings/tokens). 2. Choose "Create an API Token". 3. Pick **Read Only** (no IP allowlist needed; Maslow Books never moves money or changes anything in Mercury). 4. Copy the token (it starts with `secret-token:`). 5. Paste it here. A note: "Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use." Sources cited in the spec §8.
  - `TokenDialog`: password field, never prefilled; after saving shows `••••a1b2`.
  - "Import token from .env.local" (shown when the server reports the file exists) → on success: "Token saved to your Mac's Keychain. After the Dec 28 export run, delete `maslow-books/.env.local` (the export script still reads it until then)."
  - Status text: "Connected to <org name> · token ••••a1b2" / "Not connected".

- [ ] **Step 1: Write failing tests:**
  - `secret-store.test.ts`: memory round-trip; `INVALID_SECRET` for a value with `"`, and the message lacks the value.
  - `keychain.test.ts` (injected runner; never the real `security`): `set` passes the value only on stdin (no argv element contains it); `get` maps exit 44 to `null`; `the real keychain store refuses to run under tests`.
  - `mercury-token.test.ts`: save → `token_last4`, audit holds only last4; `import from env file` with a temp `.env` containing other keys reads only `MERCURY_API_TOKEN`; missing key → `ENV_TOKEN_NOT_FOUND`; mirror → `READ_ONLY_COMPANY`.
  - `tokens never leak`: after saving `secret-token:TEST-abcdef123456`, a text dump of every table, all audit rows, captured `console` output and the `PUT` response body contain neither the token nor `abcdef123456` except the last 4 (`3456`).
  - UI: the steps render in order with "Read Only"; saving shows `••••3456`; the import button shows the delete-after-Dec-28 advice.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. **Manual (controller, once, with the owner's consent, not a test):** Keychain set/get/delete of the dummy account `mercury-token:selftest`; record the result.
- [ ] **Step 5:** Commit `feat: Keychain secret store and the Mercury token in Settings`.

### Task 9: Mercury banking API client, test connection and "Fill from Mercury"

**Files:** Create `packages/books-core/src/mercury/{client,org,mock-server}.ts` (`mock-server.ts` lives under `test/support/` and is shared with e2e), `packages/books-ui/src/screens/settings/mercury/FillFromMercuryDialog.tsx`. Extend `routes/mercury.ts`. Tests: `packages/books-core/test/mercury-client.test.ts`, `test/mercury-org.test.ts`, UI `test/fill-from-mercury.test.tsx`.

**Interfaces:**
- `createMercuryClient(opts: { baseUrl: string; token: string; fetch?: typeof fetch; maxRetries?: number; baseDelayMs?: number }): MercuryClient`, ported from `scripts/mercury-books-export/client.ts` (same rules: **GET only**; base URL must be `https://api.mercury.com/api/v1` or `http://127.0.0.1|localhost:<port>/api/v1`; `Authorization: Bearer <token>`; retry 429 and 5xx honouring `Retry-After`, max 6, capped exponential backoff). The script itself is not changed. Errors become `MercuryApiError { status; code: 'UNAUTHORIZED'|'FORBIDDEN'|'NOT_FOUND'|'RATE_LIMITED'|'SERVER'|'NETWORK'; path }` whose message never includes the token or response bodies longer than 200 chars (scrubbed of `secret-token:` strings).
  - `get<T>(path, query): Promise<T>`; `getAllCursor<T>(path, query, itemsKey): Promise<T[]>` (cursor paging: `limit=1000`, follow `page.nextPage` via `start_after`); `getAllBooks<T>(path, query, itemsKey)` (Books `pageToken` paging, as the export script).
  - Base URL from env `BOOKS_MERCURY_BASE_URL` (default `https://api.mercury.com/api/v1`); e2e points it at the mock.
- `testMercuryConnection(db, secrets, companyId, client)`: `GET /organization` → stores `org_id`, `org_name` (`legalBusinessName`); 401 → "Mercury rejected this token. It may have been deleted after 45 days unused; create a new Read Only token."; 403 → "This token can't read the accounts. Ask a Mercury admin for access."
- **Business details from Mercury** (`mercury/org.ts`), only the fields Mercury's API documents (spec §8):
  - `GET /organization` → `legalBusinessName` → profile `legalName` and the suggested company display name; the default DBA (`dbas[].dbaIsDefault`) → `tradeName`; `ein` (nullable) → `ein`.
  - The latest depository statement (`GET /account/{id}/statements?limit=1`) → `companyLegalAddress` (`address1` + `address2` → `addressStreet`, `city`, `region` → `addressState` only when it is a US state code, `postalCode` → `addressZip` only when it matches the profile's ZIP format, `country` must be `US`).
  - Not available from Mercury (the user fills them): legal structure, tax classification, formation state, date formed, NAICS code, registered states.
  - `mercuryProfileSuggestion(client, current: BusinessProfile): Promise<{ fields: { field: ProfileField; current: string | null; mercury: string; masked: boolean /* ein */ }[]; companyName: string }>`; nothing is saved.
  - Route `GET /mercury/profile-suggestion` returns the EIN **masked** (`••-•••1234`) plus an opaque `einToken` (an HMAC of the value held server-side for 10 minutes), so the full EIN never reaches the browser; `POST /mercury/profile-suggestion/apply` body `{ fields: ProfileField[]; renameCompany: boolean; einToken? }` applies the chosen fields through `updateBusinessProfile` (audited, EIN masked) and `renameCompany`.
- `FillFromMercuryDialog` (Settings → Business details and onboarding step 2): a table Field / Current / From Mercury with a checkbox per row (EIN shown masked); "Also rename this business to '<legal name>'"; Save applies only the checked rows. Fields Mercury doesn't provide are listed under "Fill these yourself".

- [ ] **Step 1: Write failing tests** (the mock server; never the real API):
  - Client: `refuses non-allowlisted base URLs`; `sends GET only with the bearer header`; `retries 429 with Retry-After then succeeds`; `follows cursor pages`; `401 maps to UNAUTHORIZED and the message has no token`.
  - `test connection stores the org name`; 401 → the 45-day message.
  - `profile suggestion uses only documented fields`: mock org `{ legalBusinessName: 'Fictional Studio LLC', dbas: [{ dbaName: 'Fictional', dbaIsDefault: true }], ein: '00-0001234' }` and a statement address in `CA` → suggestions for legalName, tradeName, ein (masked), street, city, state, ZIP; a non-US address → no address fields; the response JSON contains no full EIN.
  - `apply saves only the checked fields` and renames the company when asked; audit rows mask the EIN.
  - UI: unchecked rows aren't sent; the EIN cell shows `••-•••1234`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: Mercury banking API client, connection test and Fill from Mercury`.

### Task 10: Mercury account mapping and card sign detection

**Files:** Create `packages/books-core/src/mercury/{accounts,card-sign}.ts`, migration `mercury_accounts`. Extend `routes/mercury.ts`; create `packages/books-ui/src/screens/settings/mercury/AccountMapping.tsx`. Tests: `test/mercury-accounts.test.ts`, `test/mercury-card-sign.test.ts`.

**Interfaces:**
- Table `mercury_accounts`: company_id, mercury_account_id, source `accounts|credit`, name, kind text, last4, status, source_account_id null, mapping `auto|user|null`, card_sign `asIs|flipped|null`, card_sign_evidence jsonb, updated_at; unique (company_id, mercury_account_id).
- `refreshMercuryAccounts(db, client, companyId): Promise<MercuryAccountView[]>`: `GET /accounts` (only `type: 'mercury'`, `status: 'active'`; Treasury is out of scope, spec §9) and `GET /credit`; upserts rows; `last4` from `accountNumber`.
- `proposeMapping(db, client, companyId)` for unmapped accounts, in order:
  1. **By overlapping transactions:** `GET /transactions?accountId[]=<id>&postedStart=<working close date − 60 days>` → the ids found in the company's `bank_transactions.ext_bank_id` (the Books export stores the banking id there, from `externalMetadataId`) → the majority `source_account_id` (≥ 3 matches and ≥ 90% agreement) → `mapping 'auto'`.
  2. Else by name or last 4 among `origin 'mercury'` source accounts → proposal only (`mapping null`, shown as "Suggested").
  3. Else "New account": the user confirms creating one through `createSourceAccount` (Task 3), kind `checking`/`savings` from Mercury's `kind` when it says so, `creditCard` for `/credit` accounts, otherwise asked.
- `confirmMapping(db, companyId, mercuryAccountId, { sourceAccountId } | { create: { name; kind } } | { ignore: true }, actor)`, audited `mercury.map_account`; a source account maps to at most one Mercury account.
- **Card sign** (`card-sign.ts`): `detectCardSign(db, client, companyId, mercuryAccountId): Promise<{ sign: 'asIs'|'flipped'|null; evidence: { method: 'overlap'|'statement'; matches: number; agreeing: number; detail: string }[] }>`:
  - **overlap:** card transactions (the card account's id, or `kind` `creditCard*` mapped to it) whose id equals an existing `ext_bank_id`; compare the banking `amount` with the stored `amount_cents` (which follows Mercury Books' convention, money in positive, card charges negative). All equal → `asIs`; all negated → `flipped`; needs ≥ 3 matches and 100% agreement.
  - **statement:** the latest closed `GET /credit/{id}/statements` (documented: balances are signed account amounts, owed is negative): `startingBalance + Σ amount(statement transaction ids) = endingBalance` → `asIs`; holds only with negated amounts → `flipped`.
  - Both methods that have evidence must agree. No evidence, disagreement, or an inconsistent method → `sign null`.
  - **Depository accounts** get the same overlap check (expected `asIs`); a flip there also stops that account.
  - A `null` sign stops syncing that account with the status "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for <name>." and the evidence; a "Check again" action re-runs detection. There is no manual override in this plan.
- Routes: `GET /mercury/accounts`, `POST /mercury/accounts/refresh`, `PUT /mercury/accounts/:id/mapping`, `POST /mercury/accounts/:id/detect-sign`.
- `AccountMapping` (Settings → Mercury connection): Mercury account, last 4, "Maps to" select (existing source accounts, "Create new", "Don't sync"), status text including the card-sign result ("Amounts confirmed against 12 transactions already in your books").

- [ ] **Step 1: Write failing tests** (mini fixture working import, whose bank transactions carry `ext_bank_id`; the mock serves the same ids):
  - `overlap maps Mercury Checking automatically`: the mock's checking account returns E7–E9's banking ids → `mapping 'auto'` to "Mercury Checking".
  - `an account with no overlap is only suggested by name`.
  - `card sign as-is from overlap` (mock card amounts equal the stored ones) and `flipped from overlap` (negated); `mixed signs stop the card` → `sign null` with the paused message.
  - `statement method confirms the sign for a new user` (no overlap; a credit statement whose transactions tie out as-is).
  - `methods that disagree stop the card`.
  - `a source account can't map twice` → `ALREADY_MAPPED`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. **Manual (controller, on a copy of `.data/books.db`, read-only SQL):** `select count(*), count(ext_bank_id) from bank_transactions where company_id = <working>` → expect 1,299 and 1,299 (every exported transaction carries its banking id). Report any gap; rows without it rely on Task 5's fingerprint and near-match dedupe.
- [ ] **Step 5:** Commit `feat(core): map Mercury accounts to source accounts and confirm card amount signs`.

### Task 11: Mercury transaction sync engine

**Files:** Create `packages/books-core/src/mercury/{sync,snapshots,transitions,statements-check}.ts`, migration `mercury_sync`. Modify `import/types.ts` (`format 'mercuryApi'`, extractor `'mercuryApi'`, `TieOut.status` gains `'notVerifiable'`), `import/post.ts` (auto-post rule), `cleanup/detectors.ts` (two new kinds). Tests: `test/mercury-sync.test.ts`, `test/mercury-transitions.test.ts`.

**Interfaces:**
- Tables:
  - `mercury_transactions`: company_id, mercury_id (unique per company), mercury_account_id, card_id, kind, status, amount_cents (as Mercury sends it), posted_at, created_at_mercury, counterparty_name, bank_description, note, related jsonb, content_hash, state (`pending|staged|posted|duplicate|cancelled|held|reviewNeeded`), bank_transaction_id, first_seen_at, last_seen_at.
  - `mercury_sync_runs`: id, company_id, started_at, finished_at, ok, error_code, error_message (fixed text), counts jsonb.
  - `mercury_sync_state`: company_id pk, sync_start date, last_ok_at, last_posted_date.
- `syncMercury(db, deps: { client: MercuryClient; store: FileStore }, companyId, opts: { today: string }, actor = 'mercury-sync'): Promise<SyncResult>`, single-flight per company (`SYNC_RUNNING` if one is in progress):
  1. `refreshMercuryAccounts`; accounts that are unmapped, ignored, or have `card_sign null` are skipped and reported.
  2. **Window:** `from = max(sync_start, last_posted_date − 30 days)`. Two reads per mapped account, unioned by id: `GET /transactions?accountId[]=<id>&postedStart=<from>&postedEnd=<today>` and `GET /transactions?accountId[]=<id>&status[]=pending`. Card transactions are fetched by the card account id; ones that come back under a depository id with a `creditCard*` kind are routed to the mapped card account, or held as `reviewNeeded` ("Couldn't tell which card account") when there are several.
  3. **Snapshots and transitions** (`transitions.ts`, idempotent; keyed by `mercury_id`, compared by `content_hash`):
     - new `pending` → state `pending`, never posted;
     - `sent` with `postedAt` → a staged row (date = UTC date of `postedAt`, amount × card sign, description `counterpartyName` else `bankDescription`, `bankRef` = mercury id);
     - `cancelled`/`failed`/`blocked` before posting → `cancelled`, never posted;
     - unchanged hash → nothing;
     - **after posting:** amount, date or status changes (including `reversed`) → `reviewNeeded` plus a cleanup task `mercuryChangedAfterPost` ("Mercury changed a transaction you already have: <what changed>"), with actions "Apply Mercury's change" (open period: edits the bank line through an audited service) or, if locked, "Post correcting entry". Never a silent edit.
  4. **Staging:** one batch per account per run (`format 'mercuryApi'`), through the same `ROW_ANALYSES`: closed-period hold (rows on or before the close date or `taxesFiledThrough` are held, never posted), dedupe (an existing `ext_bank_id` equal to the mercury id → `duplicate`, the strongest exact match; then Task 5's fingerprint/near-match against rows without a banking id), transfers (Task 6; Mercury pairs first: `relatedTransactions`, or a counterparty that is another mapped Mercury account, with equal and opposite amounts → confirmed proposals with score 1), rules (Task 7).
  5. **Gate:** for depository accounts with a closed statement covering the batch window, `tieOut` against the statements (beginning = previous statement's ending); otherwise `notVerifiable`. A sync batch **auto-posts** when it has no undecided rows and `tieOut.status` is `tiesOut` or `notVerifiable`; else it stays staged and the status says "N transactions need your review". `notVerifiable` is accepted only for `format 'mercuryApi'`; file imports still require `tiesOut`.
  6. **Statement check** (`statements-check.ts`): after posting, for each closed Mercury statement month of each mapped account, the account ledger's balance at the statement end vs `endingBalance` (credit: owed = −`endingBalance`) → mismatch raises a cleanup task `mercuryStatementMismatch` with both numbers.
  7. Records a `mercury_sync_runs` row and updates `mercury_sync_state`.
  - `SyncResult = { ok: boolean; accounts: { mercuryAccountId; name; status: 'synced'|'needsMapping'|'paused'|'error'; fetched: number; posted: number; pending: number; duplicates: number; held: number; needsReview: number }[]; errorCode: string | null; message: string | null }`.
- **Sync start:** `sync_start` defaults to the day after the Mercury export's end for a company with export history (the owner: 2026-11-22), so exported entries are never re-posted; for a new business, the books start date. Overlap ids are still fetched by the lookback window and dedupe as `duplicate`.
- Errors: 401/403 stop the run with the Task 9 messages; 429 is retried by the client; network errors end the run with `NETWORK` and the next scheduled run retries.

- [ ] **Step 1: Write failing tests** (mock server; working import of the mini fixture; sync start 2026-03-02, after the fixture's last entry):
  - `first sync posts new posted transactions`: mock adds three posted checking transactions on 2026-03-03..05 → `posted 3`; entries are bank-feed, unreviewed, `ext_bank_id` set.
  - `re-running the same sync changes nothing` (idempotent: no new rows, no new audit rows except the run record).
  - `export transactions are never double-booked`: the window also returns E8 and E9's banking ids → `duplicates 2`, no new entries.
  - `pending waits, then posts once`: pending on run 1 (`pending 1`, nothing posted); `sent` with `postedAt` on run 2 → posted once.
  - `cancelled before posting is never posted`.
  - `a change after posting asks, never edits`: run 3 returns the posted transaction with a new amount → `reviewNeeded`, task `mercuryChangedAfterPost`, lines unchanged.
  - `held rows in a closed period`: close through 2026-03-04 → the 03-03/03-04 rows are held, 03-05 posts.
  - `card rows use the confirmed sign; a paused card posts nothing`.
  - `Mercury transfer pairs are booked to clearing`: checking −500 and card +500 linked by `relatedTransactions` → both on clearing, one `transfer_matches` row, clearing 0.
  - `rules apply to synced rows` (badge "Rule").
  - `statement mismatch raises a task` (mock statement ending balance off by 1.00).
  - `401 stops the run with the token message`; no rows written.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): idempotent Mercury transaction sync through the staged-import gate`.

### Task 12: Daily sync, "Sync now" and sync status

**Files:** Create `apps/books-local/server/mercury-scheduler.ts`, `packages/books-ui/src/screens/settings/mercury/SyncStatus.tsx`, `packages/books-ui/src/components/shell/SyncIndicator.tsx`. Extend `routes/mercury.ts`, `server/main.ts`, `HomeScreen.tsx` (Needs attention gets "Mercury sync" lines). Tests: `apps/books-local/server/test/mercury-scheduler.test.ts`, `packages/books-ui/test/sync-status.test.tsx`.

**Interfaces:**
- `startMercuryScheduler(deps: { db; secrets; clientFactory; store; now: () => Date; setTimer?: typeof setTimeout }): { stop(): void; runNow(companyId: string): Promise<SyncResult> }`:
  - on server start (after `listen`), each connected working company syncs once;
  - then an hourly tick runs a company whose last successful sync is ≥ 24 h old (so a Mac that slept catches up the same day), with ±5 min jitter;
  - single-flight per company; a run in progress makes `runNow` return `SYNC_RUNNING` (409);
  - `stop()` on SIGINT/SIGTERM before closing the database.
  - Not started under tests unless injected; never started for the mirror or demo businesses.
- Routes: `POST /mercury/sync` → `SyncResult`; `GET /mercury/sync/status` → `{ lastRun: { startedAt; finishedAt; ok; message } | null; lastOkAt; nextRunAfter; accounts: SyncResult['accounts']; pendingReviewBatches: number }`.
- `SyncStatus` (Settings → Mercury connection): "Last synced today at 9:02 AM · 3 new transactions", per-account lines with text statuses (Synced / Needs mapping / Paused: card sign / Error), the last error in words, and **Sync now** (busy state "Syncing…").
- `SyncIndicator` in the header for connected working companies: "Synced 2 h ago" / "Sync paused — see Settings" (text, links to Settings).
- launchd (sync while the app is closed) is not built: spec §9.

- [ ] **Step 1: Write failing tests:** the scheduler runs once at start; a fake clock advancing 25 h triggers one run, 23 h triggers none; overlapping `runNow` → 409; `stop()` clears timers; the UI shows "Paused: card sign" as text and Sync now posts `/mercury/sync`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. **Manual (controller, with the owner's consent, on a copy of the real data dir, not a test):** import the token from `.env.local` into the Keychain, refresh accounts, review the mapping and card-sign evidence, run Sync now, and report counts (posted, duplicates, held, paused). Nothing is synced into the real `.data/` until the owner has seen that report.
- [ ] **Step 5:** Commit `feat(local): daily Mercury sync with Sync now and status`.

### Task 13: Shadow comparison with Mercury Books

**Files:** Create `packages/books-core/src/mercury/{books-pull,shadow}.ts`, migration `mercury_books_categorizations`, `packages/books-ui/src/screens/transactions/MercuryComparisonScreen.tsx`. Extend `routes/mercury.ts`, `nav.ts` (Transactions → "Mercury comparison", shown only while a connection exists or comparison data exists). Tests: `test/mercury-shadow.test.ts`, `packages/books-ui/test/mercury-comparison.test.tsx`.

**Interfaces:**
- Table `mercury_books_categorizations`: company_id, mercury_txn_id (unique), books_entry_id, lines jsonb `{ ledgerExtId; ledgerId: string | null; ledgerName; amountCents }[]`, method, confidence, review_status, source `booksApi|mirror`, fetched_at. Table `shadow_decisions`: company_id, entry_id, decision `useMercury|keepOurs`, decided_at, actor.
- `pullMercuryBooks(db, client, companyId, { from: string; to: string }): Promise<{ fetched: number; stopped: 'booksEnded' | null }>`: the export script's request (`GET /books/journal-entries` with `expand=lineEntries,lineEntriesTransactions,autocatResult`, Books paging) for the window; for each line with a transaction, `externalMetadataId` is the banking id; Mercury's non-bank lines map to working ledgers by `ext_books_id` (a Mercury ledger the working books lack is kept by name with `ledgerId null`). Runs inside the daily sync while `today ≤ MERCURY_BOOKS_END = '2026-12-31'`; a 403/404 → `stopped 'booksEnded'`, and the comparison is frozen with the date.
- `backfillFromMirror(db, companyId, mirrorCompanyId)`: after the Dec 28 mirror refresh, fills missing rows from the mirror's entries joined by `ext_bank_id` (`source 'mirror'`), so the final reconciliation covers through Dec 28 even if a daily pull was missed.
- `shadowComparison(db, companyId, { from?; to?; filter?: 'all'|'disagree'|'agree'|'mercuryOnly' }): Promise<ShadowReport>`:
  ```
  ShadowReport = { compared: number; agree: number; disagree: number; agreementPct: number | null; frozenOn: string | null;
    byMethod: { mercuryMethod: string; oursSource: 'rule'|'user'|'transfer'|'uncategorized'|'ai'; n: number; agree: number }[];
    rows: { entryId; date; description; amountCents; locked: boolean;
      ours: { ledgers: { ledgerId; name; amountCents }[]; source: 'rule'|'user'|'transfer'|'uncategorized'|'ai'; ruleName: string | null };
      mercury: { ledgers: { ledgerId: string | null; name; amountCents }[]; method: string | null; confidence: number | null };
      agree: boolean; decision: 'useMercury'|'keepOurs'|null }[] }
  ```
  Agreement = the same multiset of non-bank `(ledgerId, amountCents)`; ours uncategorized counts as a disagreement (that's the point). The `ai` source appears once Task 21 records AI suggestions.
- Actions (audited): `useMercuryCategorization(db, companyId, entryId, actor)` → `recategorizeEntry` to Mercury's lines (`CLOSED_PERIOD` for locked entries; the UI offers the correction dialog instead; `MERCURY_LEDGER_MISSING` when Mercury's ledger isn't in the working chart); `keepOurs(…)` records the decision; "Make a rule" opens a small confirm dialog prefilled from `ruleFromCategorization` (name, "description contains", the chosen side's ledger) that saves through `POST /rules` (Task 7); Task 25 later swaps in its full rule form.
- Routes: `GET /mercury/comparison?from&to&filter`, `POST /mercury/comparison/:entryId/use-mercury`, `POST /mercury/comparison/:entryId/keep-ours`, `POST /mercury/books-pull` (manual, while Books exists).
- `MercuryComparisonScreen`: `h1` "Mercury comparison"; headline "We agree with Mercury Books on 84% of 212 transactions" (text); the by-method table; a filterable list (Date, Description, Amount, Ours with source, Mercury's with method/confidence, Agree as text); per-row actions **Use Mercury's**, **Keep ours**, **Make a rule**; the frozen note after Dec 31 ("Mercury Books ended on Dec 31, 2026; this comparison is final.").

- [ ] **Step 1: Write failing tests** (mock Books endpoints; synced rows from Task 11's fixture):
  - `pull maps Mercury's categories by banking id`: 3 synced entries; Books says Meals, Software, Sales → rows with `ledgerId`s.
  - `agreement rate`: ours = Meals (rule), Uncategorized, Sales (user) against Mercury's Meals, Software, Sales → `agree 2`, `disagree 1`, `agreementPct 66.7`; `byMethod` groups by Mercury method and our source.
  - `use Mercury's recategorizes and records the decision`; on a locked entry → `CLOSED_PERIOD`.
  - `keep ours records the decision` and the row stays a disagreement with `decision 'keepOurs'`.
  - `Books ended freezes the comparison`: the mock returns 403 → `stopped 'booksEnded'`, `frozenOn` set; existing rows remain.
  - `mirror backfill fills a missed day` from a mirror import containing the same banking ids.
  - UI: the headline renders as text; the three actions call the right routes; "Make a rule" opens the prefilled dialog and saves via `POST /rules`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: shadow comparison of our categories with Mercury Books`.

### Task 14: Synthetic statement, receipt and image generators

**Files:** Create `packages/books-core/src/synth/{rng,banks,ledger,csv,pdf,receipts,png,font5x7,variants}.ts` and `test/synth.test.ts`. Add `pdf-lib` to books-core dependencies.

**Interfaces:**
- `createRng(seed: number): Rng` (mulberry32; `next()`, `int(lo, hi)`, `pick(list)`).
- `generateActivity(opts: { seed: number; start: string; months: number; accounts: { key: string; kind: 'checking'|'creditCard'; openingCents: Cents }[] }): SynthLedger`: fictional merchants (e.g. "Bluebird Office Supply", "Northwind Cloud", "Corner Bistro"), deposits, payroll-free small-business spend, a monthly card payment from checking to card (same amount on both sides, 1–3 days apart), two identical same-day coffees, a refund. `SynthLedger = { accounts: { key; statements: SynthStatement[] }[] }`, `SynthStatement = { periodStart; periodEnd; beginningCents; endingCents; rows: { date; description; amountCents }[] }`. Truth lives here; every renderer is checked against it.
- Four fictional statement layouts (`banks.ts`), each a `LayoutSpec`:
  1. **Ledgerline Bank — checking:** single signed Amount column, running Balance, `MM/DD/YYYY`, summary box "Beginning Balance / Ending Balance" on page 1.
  2. **Harbor Point Credit Union — checking:** separate Withdrawals / Deposits columns, Balance, 2–3 pages, the column header repeated per page, page header/footer ("Page 2 of 3", account `••1234`), descriptions wrapped onto 2 lines, "continued on next page" rows, dates `MM/DD` without year (year from the statement period, including a Dec→Jan statement).
  3. **Summit Rewards Card — credit card:** sections "Payments and Credits" and "Purchases and Adjustments", all amounts printed positive, "Previous Balance / New Balance", a "Fees Charged / Interest Charged" summary that must not be read as transactions.
  4. **Prairie Savings — savings:** parenthesized negatives `(1,234.56)`, thousands separators, trailing-minus variant, "Opening/Closing Balance".
  5. **Scanned:** layout 1 rendered as a raster image only (no text layer).
- `renderCsv(statement, layout: CsvLayout): Uint8Array`, CSV layouts: `chase-like` (signed Amount), `debit-credit` (two columns), `card-positive` (charges positive), `preamble` (4 junk lines before the header, UTF-8 BOM), `windows-1252` (an "é" merchant), `ddmm` (DD/MM/YYYY with some days > 12), `ambiguous-ddmm` (all days ≤ 12).
- `renderPdf(statement, layout: LayoutSpec): Promise<Uint8Array>` (pdf-lib text drawing at exact x/y; scanned layout embeds a PNG from `png.ts`).
- `renderReceipt(receipt: SynthReceipt, as: 'pdf'|'png'): Promise<Uint8Array>`; `SynthReceipt = { merchant; date; lineItems: { label; amountCents }[]; taxCents; tipCents?: Cents; totalCents }`. PNGs use `font5x7.ts` (a 5×7 bitmap font for A–Z, 0–9 and `$.,:/-`, scaled ×4) and `png.ts` (`encodePng(width, height, gray: Uint8Array)` with `node:zlib` and CRC-32). No image dependency.
- `noisyVariants(seed: number, count: number): { layout: LayoutSpec; statement: SynthStatement }[]`: random month lengths, row counts 5–120, description lengths, page breaks at random rows, ±2 px jitter in x/y.
- `fakeAiResponses(items): Map<string /* sha256 of bytes */, unknown>`: the truth as the AI extractors' JSON (`StatementJson`, `ReceiptJson`), so the fake provider can answer for generated files.

- [ ] **Step 1: Write failing tests** (`synth.test.ts`):
  - `activity ties out`: every `SynthStatement` satisfies its own tie-out (bank and card rules).
  - `card payments appear on both sides`: each month has one checking row −X and one card row +X within 1–3 days.
  - `same seed, same bytes`: `renderCsv` and `renderPdf` are byte-stable for a seed (pdf-lib `creationDate`/`modDate` fixed).
  - `generated PDFs have text, the scanned one has none`: `pdfjs` text items > 0 for layouts 1–4; 0 for layout 5.
  - `PNG is valid`: signature bytes, IHDR width/height as requested; `zlib.inflateSync` of IDAT succeeds.
  - `no real names`: generated text contains none of a deny-list of real bank names (Chase, Wells Fargo, Bank of America, Citi, American Express, Mercury, Capital One, US Bank).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `test(core): synthetic statements, receipts and images for import tests and the demo`.

### Task 15: CSV import with auto-detect, mapping and saved profiles

**Files:** Create `packages/books-core/src/import/csv/{decode,sniff,detect,dates,amounts,parse,profiles}.ts`, migration `import_profiles`. Tests: `test/csv.test.ts`, `test/csv-fixtures.test.ts`.

**Interfaces:**
- `decodeText(bytes: Uint8Array): { text: string; encoding: 'utf-8'|'utf-16le'|'utf-16be'|'windows-1252' }`: BOM first; else strict UTF-8 (`TextDecoder('utf-8', { fatal: true })`), falling back to windows-1252.
- `sniffDelimiter(text): ','|';'|'\t'|'|'` (most consistent field count over the first 20 non-empty lines); `parseRecords(text, delimiter): string[][]` (RFC 4180 quotes, CRLF/LF, embedded newlines).
- `findHeaderRow(records): number`: the first row with ≥ 2 cells matching the header vocabulary (`date`, `posted`, `transaction date`, `description`, `payee`, `memo`, `amount`, `debit`, `credit`, `withdrawal`, `deposit`, `balance`, `reference`, `type`), where the next row parses as data; rows before it are junk.
- `CsvMapping = { headerRow: number; date: number; description: number[] /* joined with ' ' */; amount: { mode: 'signed'; column: number } | { mode: 'debitCredit'; debit: number; credit: number } | { mode: 'amountWithType'; column: number; typeColumn: number; debitWords: string[] }; balance: number | null; reference: number | null; dateFormat: DateFormat; signConvention: 'moneyInPositive'|'moneyOutPositive'; decimal: '.'|',' }`.
- `DateFormat = 'YYYY-MM-DD'|'MM/DD/YYYY'|'DD/MM/YYYY'|'M/D/YY'|'D/M/YY'|'DD-Mon-YYYY'|'Mon DD, YYYY'`. `inferDateFormat(values: string[]): { candidates: DateFormat[]; ambiguous: boolean }`: a format is a candidate when every value parses to a real date; `ambiguous` when both MM/DD and DD/MM remain.
- `parseAmount(raw: string, decimal: '.'|','): Cents | null`: handles `$`, `USD`, spaces, thousands separators, `(1,234.56)`, `-1234.56`, `1234.56-`, `CR`/`DR` suffixes (CR positive, DR negative), and `1.234,56` when `decimal = ','`.
- `guessMapping(records, kind: StatementKind): { mapping: CsvMapping; confidence: 'high'|'low'; reasons: string[] }`:
  - columns by header words, then by content (date-like, money-like);
  - sign convention: if a balance column exists, choose the convention under which `balance[i] = balance[i−1] ± amount` holds for the most rows (in file order or reversed); else card → `moneyOutPositive`, bank → `moneyInPositive`;
  - `confidence 'low'` when the date is ambiguous, no amount column is found, or fewer than 90% of rows parse.
- `parseCsv(bytes, mapping, kind): ExtractResult` → rows (file order kept; `index` = row order), balances from the first/last balance column values (beginning = first balance − first amount, adjusted for order), `warnings` for skipped rows (with line numbers).
- `CsvPreview = { headers: string[]; sample: string[][] /* first 8 data rows */; mapping: CsvMapping; confidence; dateAmbiguous: boolean; profileId: string|null }`.
- **Profiles** (`import_profiles`: id, company_id, source_account_id null, header_signature, mapping jsonb, created_at, last_used_at): `findProfile(db, companyId, { sourceAccountId, headerSignature })` (account match first, then signature); `saveProfile(...)`. `headerSignature` = sha256 of lowercased, trimmed header cells joined with `|`.
- `csvExtractor(db, companyId, sourceAccountId)`: profile found → parse with it; `confidence 'high'` → parse with the guess; otherwise `{ kind: 'needsMapping', csv: preview }`.
- `applyMapping(db, store, companyId, batchId, mapping, { saveProfile: boolean }, actor)`: re-parses the batch's stored file, replaces its rows, re-runs the analyses.

- [ ] **Step 1: Write failing tests** (`csv.test.ts` unit, `csv-fixtures.test.ts` on Task 14 CSV layouts):
  - `decodes BOM, UTF-16LE and Windows-1252` ("Café Rouge" survives each).
  - `skips junk preamble rows` (`preamble` layout → header row 4).
  - `amounts`: `"(1,234.56)"` → `-123456n`; `"1234.56-"` → `-123456n`; `"$1,234.56 CR"` → `123456n`; `"1.234,56"` with `','` → `123456n`; `"abc"` → `null`.
  - `dates`: `["13/02/2026", "01/03/2026"]` → only DD/MM, not ambiguous; `["01/02/2026", "03/04/2026"]` → ambiguous.
  - `card files with positive charges come out negative`: `card-positive` with kind `card` → a $45.00 charge is `-4500n`.
  - `sign is inferred from the running balance` for `chase-like` with the Amount column negated.
  - `ambiguous dates need mapping`: `ambiguous-ddmm` → `needsMapping`, `dateAmbiguous true`.
  - `second upload needs no mapping`: map once with `saveProfile`, stage the same layout again → rows parse with no `needsMapping`.
  - `every canonical CSV layout ties out` against the generator's truth (rows equal, `tiesOut`): **target 100%**.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): CSV statements with auto-detected columns, dates and signs, and saved mappings`.

### Task 16: Local PDF statement extractor (pdf.js layout heuristics)

**Files:** Create `packages/books-core/src/import/pdf/{extract,layout,sections,image-only,registry}.ts`. Add `pdfjs-dist`. Tests: `test/pdf-extract.test.ts`, `test/pdf-accuracy.test.ts`.

**Interfaces:**
- `StatementExtractor = { id: 'pdfLocal'|'ai'; label: string; usesAi: boolean; extract(bytes: Uint8Array, ctx: { kind: StatementKind; fileName: string }): Promise<ExtractResult> }`. `registry.ts` exports `statementExtractors(): StatementExtractor[]` (the local extractor; Task 21 adds the AI extractor, offered on request only).
- `readPdfText(bytes): Promise<{ pages: { number; width; height; items: { str; x; y; w; h }[]; imageOps: number }[] }>` via `getDocument({ data, disableFontFace: true, isEvalSupported: false }).promise`, `getTextContent()` and `getOperatorList()` (counting `paintImageXObject`).
- `isImageOnly(pages): boolean`: fewer than 20 text characters on every page and at least one image op → `{ kind: 'imageOnly', pages }`.
- `toLines(page, yTolerance = 2.5): Line[]`: items grouped by y, sorted by x; `Line = { y; cells: { text; x0; x1 }[] }`.
- Layout heuristics (`layout.ts`), in order:
  1. **Repeated furniture:** a line whose normalized text (digits replaced by `#`) appears on ≥ 50% of pages within ±6 pt of the same y is a page header/footer and is dropped.
  2. **Column header:** the line with ≥ 2 header words (`date`, `description`, `amount`, `withdrawals`, `deposits`, `debits`, `credits`, `balance`); its cells' x ranges define columns. Repeated header lines on later pages are dropped.
  3. **Rows:** a line whose date-column cell matches a date pattern starts a transaction; money cells map by x-overlap to amount/withdrawal/deposit/balance. A following line with no date and no money is appended to the description (wrapped text). Lines matching `/continued/i` are dropped.
  4. **Year inference:** `MM/DD` dates take the year from the statement period; a period crossing Dec→Jan assigns December rows the start year.
  5. **Sections** (`sections.ts`): headings like "Deposits and Additions", "Withdrawals", "Payments and Credits", "Purchases" set the sign of following rows when amounts are unsigned; "Fees Charged", "Interest Charged", "Totals", "Summary" end the transaction region.
  6. **Balances:** label regexes (`Beginning|Opening|Previous Balance`, `Ending|Closing|New Balance`, `Statement Period|Opening/Closing Date`) anywhere in the text → `StatementBalances` with `source 'file'`.
- `localPdfExtractor.extract` returns `unrecognized` (with the reason, e.g. "no column header found") rather than guessing.

- [ ] **Step 1: Write failing tests:**
  - `pdf-extract.test.ts` (canonical layouts 1–4, kinds per layout): rows deep-equal the generator's truth; balances found; tie-out `tiesOut`.
    - `wrapped descriptions are joined` (layout 2), `repeated headers and page footers are dropped`, `continued rows are dropped`, `Dec→Jan years are right`.
    - `card sections set signs; fee summaries are not rows` (layout 3).
    - `parenthesized negatives` (layout 4).
    - `image-only PDF is detected` (layout 5 → `imageOnly`).
    - `CSV and PDF of the same month` (dedupe, Task 5): post the layout-1 CSV, stage the layout-1 PDF of the same statement → every row is `duplicate` or `probableDuplicate`, none `new`.
    - `a PDF with no table is unrecognized`, not an empty `rows` result.
  - `pdf-accuracy.test.ts`: 200 `noisyVariants(seed 42)` → the share that ties out **and** matches the truth row-for-row ≥ **98%**; every variant that doesn't is `difference`/`unrecognized` (never a `tiesOut` with wrong rows). The test prints `PDF accuracy: <passed>/<total>`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): local PDF statement extractor with layout heuristics and scan detection`.

### Task 17: AI provider framework and usage tracking

**Files:** Create `packages/books-core/src/ai/{types,registry,run,usage,prices,schema,fake}.ts`, `src/settings/app-settings.ts`, migration `ai_settings_and_runs`, `apps/books-local/server/routes/ai.ts`. Modify `server/app.ts` (build the registry from env), contract, UI api files. Tests: `packages/books-core/test/ai-framework.test.ts`, `apps/books-local/server/test/ai.test.ts`.

**Interfaces:**
- **Types** (`ai/types.ts`):
  ```ts
  type AiTask = 'statement' | 'receipt' | 'categorySuggestion';
  type ProviderId = 'claude-code' | 'codex' | 'gemini-cli' | 'anthropic' | 'openai' | 'gemini' | 'fake';
  type ProviderCapabilities = { pdf: boolean; image: boolean; structuredJson: boolean; reportsUsage: boolean; reportsCost: boolean };
  type ProviderDescriptor = { id: ProviderId; kind: 'cli' | 'api'; label: string; vendor: 'Anthropic' | 'OpenAI' | 'Google' | 'Test';
    dataNote: string /* "Files are sent to Anthropic" */; signInHint: string; capabilities: ProviderCapabilities;
    models: string[] | null; defaultModel: string | null; personalUseOnly: boolean /* true for CLIs */ };
  type ProviderStatus = { state: 'connected' | 'installedNotSignedIn' | 'notInstalled' | 'keyMissing' | 'keyInvalid' | 'unsupported';
    version: string | null; detail: string; problems: string[] };
  type AiRequest<T> = { task: AiTask; file: { path: string; mediaType: string } | null; prompt: string;
    schema: z.ZodType<T>; schemaName: string; model?: string; timeoutMs?: number };
  type AiUsage = { inputTokens: number | null; outputTokens: number | null; costMicroUsd: bigint | null; costSource: 'provider' | 'estimate' | null };
  type AiErrorCode = 'DISABLED' | 'NO_PROVIDER' | 'UNSUPPORTED_INPUT' | 'NOT_INSTALLED' | 'NOT_SIGNED_IN' | 'KEY_MISSING' | 'AUTH_FAILED'
    | 'RATE_LIMITED' | 'TIMEOUT' | 'REFUSED' | 'NO_STRUCTURED_OUTPUT' | 'INVALID_OUTPUT' | 'PROVIDER_ERROR';
  type AiRunResult<T> = { ok: true; value: T; usage: AiUsage | null; model: string | null }
    | { ok: false; code: AiErrorCode; message: string; usage: AiUsage | null; model: string | null };
  interface AiProvider { readonly descriptor: ProviderDescriptor; status(): Promise<ProviderStatus>; run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> }
  ```
  `message` is fixed text per code plus a short provider phrase; it never contains file content, prompts, keys or raw provider error bodies.
- **Schemas** (`ai/schema.ts`): `toStrictJsonSchema(schema: z.ZodType): object` via `z.toJSONSchema`, then checked: every object has `additionalProperties: false` and every property in `required` (optional fields must be written as `.nullable()`); throws on violation. One schema serves Claude Code `--json-schema`, Codex `--output-schema` and OpenAI strict mode. Adapters always re-validate the provider's JSON with the zod schema (`INVALID_OUTPUT` on failure).
- **Secrets:** consumes Task 8's `SecretStore` (account `ai-key:<providerId>:<ownerId>`) and `CommandRunner`.
- **Settings** (`settings/app-settings.ts`, table `app_settings (key text pk, value jsonb, updated_at)`):
  - `AiSettings = { enabled: ProviderId[] /* turning a provider on is the user's consent */; defaultProvider: ProviderId | null; overrides: Partial<Record<AiTask, ProviderId>>; models: Partial<Record<ProviderId, string>> }`;
  - `getAiSettings(db)`, `updateAiSettings(db, patch, actor)`. `audit_log.company_id` is required, so a change is audited as `settings.ai` (before/after settings, never keys) in every non-mirror company. No separate app-level audit table. With no business yet, AI settings and keys are refused (`NO_BUSINESS`, 409) so no change goes unaudited; onboarding offers AI providers only after step 1.
  - API keys: `setProviderKey(db, secrets, providerId, key, actor)` stores the key in the `SecretStore` and only `{ providerId, last4, updatedAt }` in table `ai_provider_keys`; `removeProviderKey`. Audit rows hold `last4` only.
- **Registry** (`ai/registry.ts`): `createAiRegistry(providers: AiProvider[]): AiRegistry`; `listProviders(): Promise<{ descriptor; status; enabled; hasKey: boolean; keyLast4: string | null; usage: ProviderUsageSummary }[]>`.
- **Run** (`ai/run.ts`): `runAiTask<T>(ctx: { db; registry; companyId: string; fileId: string | null }, req: AiRequest<T>): Promise<AiRunResult<T>>`:
  - provider = `overrides[task]` ?? `defaultProvider`; none → `NO_PROVIDER`; not in `enabled` → `DISABLED`;
  - the file's media type needs `capabilities.pdf` (PDF) or `capabilities.image` (PNG/JPEG/WebP/GIF), else `UNSUPPORTED_INPUT` with "<label> can't read <PDFs|images>. Choose another provider for <task> in Settings → AI providers.";
  - status not `connected` → `NOT_INSTALLED` / `NOT_SIGNED_IN` / `KEY_MISSING`;
  - runs, then inserts one `ai_runs` row: id, company_id, provider_id, task, model, ok, error_code, input_tokens, output_tokens, cost_micro_usd, cost_source, duration_ms, file_id, created_at. **No prompt, output, file name or key.**
- **Usage** (`ai/usage.ts`): `aiUsageSummary(db, { since?: string }): Promise<ProviderUsageSummary[]>`, `ProviderUsageSummary = { providerId; runs: number; failures: number; inputTokens: number; outputTokens: number; knownCostMicroUsd: bigint; runsWithoutCost: number }`.
- **Prices** (`ai/prices.ts`): `estimateCostMicroUsd(providerId, model, usage): bigint | null` from a dated table (`PRICES_AS_OF = '2026-11-22'`; Anthropic `claude-opus-5-5` 4 000 000 / 20 000 000 micro-USD per million input/output tokens; `claude-sonnet-5-5` 2 / 10 USD; `claude-haiku-5-5` 0.10 / 0.50 USD). Unknown model → `null`.
- **Fake** (`ai/fake.ts`): `createFakeAiProvider(opts: { id?: ProviderId /* default 'fake' */; capabilities?: Partial<ProviderCapabilities>; status?: Partial<ProviderStatus>; answers: Map<string /* sha256 of the file */, unknown> | ((req: AiRequest<unknown>) => unknown); usage?: AiUsage }): AiProvider`. An unknown file → `NO_STRUCTURED_OUTPUT`.
- **Server wiring:** `BOOKS_AI_PROVIDERS=fake` plus `BOOKS_AI_FAKE_DIR=<dir>` (JSON answers named `<sha256>.json`) registers only the fake (e2e); otherwise the real adapters (Tasks 18, 19, 21).
- **Routes:** `GET /api/ai/providers` → `listProviders()` + `settings`; `PUT /api/ai/settings` (zod: known provider ids only); `PUT /api/ai/providers/:id/key` body `{ key }` → 204; `DELETE /api/ai/providers/:id/key`; `POST /api/ai/providers/:id/check` → fresh status; `GET /api/ai/usage?since`. The key route's request body is never logged, echoed or included in an error.

- [ ] **Step 1: Write failing tests:**
  - `ai-framework.test.ts`:
    - `override beats default`: default `fake-a`, override `receipt → fake-b` → a receipt run uses `fake-b`.
    - `disabled provider is refused` (`DISABLED`), and the fake's `run` was not called.
    - `unsupported input is refused, not faked`: provider with `pdf: false`, a PDF file → `UNSUPPORTED_INPUT`.
    - `every run is recorded without content`: one `ai_runs` row with tokens and cost; a full-table text dump of `ai_runs` and `audit_log` contains neither the prompt nor the fake's output strings.
    - `usage summary per provider` sums runs, failures, tokens and known cost; runs without cost are counted.
    - `strict schemas`: a zod object with an optional field fails `toStrictJsonSchema`; the statement and receipt schemas pass.
    - `keys never leak`: `setProviderKey('anthropic', 'sk-test-SECRET-123456')` with the memory store → the string appears in no row of any table (dump every table as text), in no audit row, and not in captured `console` output; `ai_provider_keys.last4 = '3456'`.
  - Server: `GET /api/ai/providers` lists the fake as connected and disabled; `PUT` settings enables it; `PUT …/key` then `GET` shows `hasKey true, keyLast4` and no key; a 500 inside the key route returns a body without the key.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): AI provider framework with capabilities, per-task choice and usage tracking`.

### Task 18: Local subscription CLI adapters: Claude Code and Codex (Gemini CLI detected)

**Files:** Create `packages/books-core/src/ai/cli/{run-cli,claude-code,codex,gemini-cli,detect}.ts`, fixtures `packages/books-core/test/fixtures/ai/{claude-code,codex}/*.txt` (recorded-shape stdout samples, hand-written to the documented formats, no real data). Tests: `test/ai-claude-code.test.ts`, `test/ai-codex.test.ts`, `test/ai-cli-detect.test.ts`.

**Interfaces:**
- `runCli(run: CommandRunner, cmd, args, opts: { file: { path; mediaType } | null; timeoutMs; stripEnv: string[] }): Promise<{ result; workDir }>`: copies the file into a fresh `mkdtemp` directory (the only file there), runs with that cwd and `process.env` minus `stripEnv`, and always removes the directory (also on timeout). No shell.
- `detectCli(run, cmd: 'claude' | 'codex' | 'gemini'): Promise<{ installed: boolean; version: string | null }>` via `<cmd> --version`.
- **Claude Code** (`createClaudeCodeProvider({ run? })`), descriptor: label "Claude Code (your Claude subscription)", vendor Anthropic, `dataNote` "Files are sent to Anthropic", `signInHint` "Run `claude` once in Terminal and sign in", capabilities `{ pdf: true, image: true, structuredJson: true, reportsUsage: true, reportsCost: true }`, `personalUseOnly true`.
  - `status()`: `claude --version` (min 2.1.259, which introduced `--permission-prompts`; older → problem "Update Claude Code: claude update"); `claude auth status` (exit 0 = signed in; JSON `authMethod`); `authMethod !== 'claude.ai'` → problem "Claude Code is signed in with an API key; this provider uses your Claude subscription. Use the Anthropic API provider for keys."; `pdftoppm -v` missing → problem "PDFs over 10 pages need poppler (brew install poppler)".
  - `run()`: `claude` with args exactly `['-p', prompt + '\n\nFile: ./' + base, '--output-format', 'json', '--json-schema', JSON.stringify(toStrictJsonSchema(schema)), '--tools', 'Read', '--disallowedTools', 'mcp__*', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--max-turns', '4']`, plus `--model <m>` when set. No `--bare` (bare mode doesn't use subscription login). `stripEnv`: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`. Default timeout 120 000 ms.
  - Parse: stdout JSON; `is_error` → `PROVIDER_ERROR`; no `structured_output` → `NO_STRUCTURED_OUTPUT`; zod failure → `INVALID_OUTPUT`; usage from the JSON's usage fields when present; cost from `total_cost_usd` with `costSource 'estimate'` (the docs call it a client-side estimate; it is not a bill on a subscription).
- **Codex** (`createCodexProvider({ run? })`), descriptor: label "Codex (your ChatGPT plan)", vendor OpenAI, `dataNote` "Files are sent to OpenAI", `signInHint` "Run `codex login` in Terminal", capabilities `{ pdf: false /* no documented PDF input */, image: true, structuredJson: true, reportsUsage: true, reportsCost: false }`, `personalUseOnly true`.
  - `status()`: `codex --version`; `codex login status` (exit 0 = signed in, its first stdout line as `detail`).
  - `run()`: writes the strict schema to `schema.json` in the work dir; args exactly `['exec', '--json', '--output-schema', 'schema.json', '--sandbox', 'read-only', '--ephemeral', '--skip-git-repo-check', '-C', workDir, '--image', base]` (`--image` only for images) plus `['-m', model]` when set, then the prompt as the last argument. `stripEnv`: `CODEX_API_KEY`, `OPENAI_API_KEY`.
  - Parse JSONL: the last `item.completed` agent message's text → `JSON.parse` → zod; `turn.failed` or `error` events → `PROVIDER_ERROR`; usage from `turn.completed.usage` (`input_tokens`, `output_tokens`); cost `null`.
- **Gemini CLI** (`createGeminiCliProvider({ run? })`): detection only (Google's docs say it was replaced by Antigravity CLI on 2026-06-18; the successor is a spec §9 item). Status `unsupported` when installed ("Detected. Gemini CLI can't take files headlessly in a way this app can verify yet."), `notInstalled` otherwise; capabilities all false; `run()` → `UNSUPPORTED_INPUT`. Spec §9 holds the full adapter.

- [ ] **Step 1: Write failing tests** (injected runner replaying the recorded fixtures; the real CLIs are never run):
  - `claude args are exactly the locked-down set`: no `--bare`; `--tools Read`; cwd contains only the copied file; env lacks `ANTHROPIC_API_KEY`; the schema arg is strict.
  - `claude structured output parses` (fixture `ok.json`) with usage and `costSource 'estimate'`; `claude no structured output` (fixture `declined.json`) → `NO_STRUCTURED_OUTPUT`; `claude invalid output` → `INVALID_OUTPUT`; runner `timedOut` → `TIMEOUT` and the work dir is gone.
  - `claude status`: `authMethod 'claude.ai'` + version 2.1.330 → `connected`; `api_key` → the API-key problem; exit 1 → `installedNotSignedIn`; ENOENT → `notInstalled`; version 2.1.200 → the update problem.
  - `codex args`: `--sandbox read-only`, `--ephemeral`, `--output-schema schema.json` (file exists and is strict), `--image <file>` for a PNG; env lacks `CODEX_API_KEY` and `OPENAI_API_KEY`.
  - `codex JSONL parses` (fixture `ok.jsonl`) with tokens from `turn.completed`; `turn.failed` fixture → `PROVIDER_ERROR`.
  - `codex refuses PDFs through runAiTask` → `UNSUPPORTED_INPUT` (framework check), and the runner was not called.
  - `codex status`: `login status` exit 0 → `connected`; non-zero → `installedNotSignedIn`.
  - `gemini CLI is listed, not used`: installed → `unsupported`, with the detail text.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. **Manual (controller, once, with the owner's consent, not a test):** run each installed CLI's `status()` and one `run()` on a generated layout-1 PDF (Claude Code) and a generated receipt PNG (Claude Code and Codex); record versions and outcomes.
- [ ] **Step 5:** Commit `feat(core): Claude Code and Codex CLI providers, read-only and headless; Gemini CLI detected`.

### Task 19: API-key providers: Anthropic and OpenAI

**Files:** Create `packages/books-core/src/ai/api/{anthropic,openai,http-errors}.ts`, fixtures `test/fixtures/ai/{anthropic,openai}/*.json` (recorded-shape HTTP responses, hand-written to the documented shapes). Add `@anthropic-ai/sdk` and `openai` to books-core. Tests: `test/ai-anthropic.test.ts`, `test/ai-openai.test.ts`.

**Interfaces:**
- Both take `{ secrets: SecretStore; fetch?: typeof fetch /* test seam: replays fixtures */ }`; the key is read from the `SecretStore` per run (never cached on the instance, never logged). Without an injected `fetch`, construction under Vitest throws.
- **Anthropic** (`createAnthropicProvider`), descriptor: label "Anthropic API (your key)", vendor Anthropic, `dataNote` "Files are sent to Anthropic", `signInHint` "Create a key at console.anthropic.com → API keys, then paste it here", capabilities `{ pdf: true, image: true, structuredJson: true, reportsUsage: true, reportsCost: true }`, `models` `['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']`, `defaultModel 'claude-opus-5-5'`, `personalUseOnly false`.
  - Client `new Anthropic({ apiKey, fetch, maxRetries: 2, timeout: req.timeoutMs ?? 120_000 })`.
  - Request: `client.messages.parse({ model, max_tokens: 16000, messages: [{ role: 'user', content: [fileBlock, { type: 'text', text: prompt }] }], output_config: { format: zodOutputFormat(schema) } })`; PDF → `{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }`, image → `{ type: 'image', source: { type: 'base64', media_type, data } }`. Thinking omitted (adaptive by default on this model); effort left at the model default.
  - Refusal: `stop_reason === 'refusal'` → `REFUSED`. **Server-side refusal fallback** is enabled (`betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`) on the beta messages endpoint when the installed SDK's parse helper is available there; otherwise the request goes without it and a refusal returns `REFUSED`. Record which in the task report.
  - `parsed_output` null → `NO_STRUCTURED_OUTPUT`; zod re-validation failure → `INVALID_OUTPUT`.
  - Usage: `usage.input_tokens` / `output_tokens`; cost `estimateCostMicroUsd` (`'estimate'`).
  - Errors by SDK class (`AuthenticationError` → `AUTH_FAILED`, `RateLimitError` → `RATE_LIMITED`, `APIConnectionTimeoutError` → `TIMEOUT`, other `APIError` → `PROVIDER_ERROR`), message from a fixed table; the SDK's message is not passed through.
  - `status()`: no key → `keyMissing`; else `client.models.retrieve(model)` → `connected`, 401 → `keyInvalid`.
- **OpenAI** (`createOpenAiProvider`), descriptor: label "OpenAI API (your key)", vendor OpenAI, `dataNote` "Files are sent to OpenAI", `signInHint` "Create a key at platform.openai.com → API keys, then paste it here", capabilities `{ pdf: true, image: true, structuredJson: true, reportsUsage: true, reportsCost: false }`, `models` from `client.models.list()` filtered to the Responses-capable ids the user picks, `defaultModel` = the model the OpenAI PDF guide's examples use on the implementation date (`gpt-6.2-astra` on 2026-11-22; record the date in `prices.ts`' header comment), `personalUseOnly false`.
  - Request: `client.responses.parse({ model, input: [{ role: 'user', content: [fileItem, { type: 'input_text', text: prompt }] }], text: { format: zodTextFormat(schema, schemaName) } })`; PDF → `{ type: 'input_file', filename: base, file_data: 'data:application/pdf;base64,…' }`; image → `{ type: 'input_image', image_url: 'data:<type>;base64,…', detail: 'auto' }`.
  - `status === 'incomplete'` → `NO_STRUCTURED_OUTPUT`; a `refusal` content part → `REFUSED`; `output_parsed` re-validated with zod.
  - Usage: `usage.input_tokens` / `usage.output_tokens` when present (read through a zod-optional parse, so a renamed field yields `null`, not a crash); cost `null`.
  - Errors mapped by SDK error class as for Anthropic.
  - `status()`: no key → `keyMissing`; `client.models.list()` 200 → `connected`; 401 → `keyInvalid`.

- [ ] **Step 1: Write failing tests** (fixture-replaying `fetch`; no network):
  - **Anthropic contract:** the request body for a PDF has a `document` block with `media_type 'application/pdf'` before the text, `model 'claude-opus-5-5'` by default and the user's model when set, and an `output_config.format` JSON schema; an image request has an `image` block; `x-api-key` header equals the memory store's key and nothing else in the request carries it.
  - `anthropic parses a statement` (fixture `statement-ok.json`) with usage and an estimated cost of `input × 4 + output × 20` micro-USD per token-million.
  - `anthropic refusal` → `REFUSED`; `401` → `AUTH_FAILED` with no key text in `message`; `429` → `RATE_LIMITED`; malformed JSON text → `INVALID_OUTPUT`.
  - **OpenAI contract:** a PDF request has `input_file` with a `data:application/pdf;base64,` `file_data`; an image request has `input_image`; `text.format.type === 'json_schema'` with `strict: true`; `Authorization: Bearer <key>`.
  - `openai parses a receipt` (fixture `receipt-ok.json`) with usage; `incomplete` → `NO_STRUCTURED_OUTPUT`; `refusal` part → `REFUSED`; `401` → `AUTH_FAILED`.
  - `status`: no key → `keyMissing`; models 401 → `keyInvalid`.
  - `api providers refuse to construct under tests without an injected fetch`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. **Manual (controller, only with the owner's key and consent, not a test):** one statement and one receipt run per provider; record model, tokens and cost.
- [ ] **Step 5:** Commit `feat(core): Anthropic and OpenAI API providers with keys from the Keychain`.

### Task 20: Settings → AI providers

**Files:** Create `packages/books-ui/src/screens/settings/ai/{AiProvidersSection,ProviderRow,KeyDialog,TaskChoices,UsageSummary}.tsx`. Modify `SettingsScreen.tsx`, UI api files (`useAiProviders`, `useUpdateAiSettings`, `useSetProviderKey`, `useCheckProvider`, `useAiUsage`). Tests: `packages/books-ui/test/ai-providers.test.tsx`.

**Interfaces:**
- Section heading "AI providers"; intro: "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on."
- Two groups: **"On this Mac (your subscription)"** (Claude Code, Codex, Gemini CLI) with the note "For your personal use on this Mac."; **"API keys"** (Anthropic, OpenAI, Gemini when present).
- `ProviderRow`: label; status as text ("Connected", "Installed — not signed in", "Not installed", "Key needed", "Key rejected", "Detected — not supported yet"); version; the sign-in hint when not connected; capabilities as text ("Reads PDFs · Reads images · Reports usage"); the data note ("Files are sent to Anthropic"); an on/off switch (disabled unless connected); "Check again"; for API providers "Add key"/"Replace key"/"Remove key" (`KeyDialog`: password input, never pre-filled; shows `••••3456` after saving) and a model select.
- `TaskChoices`: default provider select (enabled providers only) and three overrides — "Reading statements", "Reading receipts", "Suggesting categories" — each "Use default" or a provider; a provider lacking a capability the task needs is listed but disabled with the reason ("can't read PDFs").
- `UsageSummary`: per provider, last 30 days: runs, failures, tokens in/out, cost ("$0.42", "$0.42 est.", or "not reported"); subscription CLIs say "included in your subscription" next to estimates.

- [ ] **Step 1: Write failing tests** (stubbed API): statuses render as text; the switch is disabled for a not-installed CLI; turning Anthropic on sends `PUT /api/ai/settings` with `enabled` including `'anthropic'`; `KeyDialog` sends `PUT …/anthropic/key` and the key text appears nowhere in the DOM afterwards (only `••••3456`); a statement override to Codex is disabled with "can't read PDFs"; usage shows "not reported" for OpenAI cost.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): Settings → AI providers with status, keys, task choices and usage`.

### Task 21: "Read with AI" for statements, and AI category suggestions

**Files:** Create `packages/books-core/src/import/ai/statement.ts`. Modify `import/pdf/registry.ts`, `import/stage.ts` (re-extract), `import/review.ts`. Tests: `test/ai-statement.test.ts`.

**Interfaces:**
- `StatementJson` (zod, strict style): `{ periodStart: string | null; periodEnd: string | null; beginningBalance: string | null; endingBalance: string | null; transactions: { date: string /* YYYY-MM-DD */; description: string; amount: string /* as printed, e.g. "-1,234.56" or "(12.00)" */; section: string | null; runningBalance: string | null }[] }`; `parseStatementJson(v: StatementJson, kind): { rows: NormalizedRow[]; balances: StatementBalances }` (amounts through `parseAmount`; card sections → sign as in Task 16; invalid dates → `INVALID_OUTPUT`).
- Prompt (fixed text in the file): extract every transaction exactly as printed, in order; no summaries or totals as transactions; balances as printed; dates as ISO; do not invent rows; answer only with the JSON.
- `aiStatementExtractor(ctx): StatementExtractor` (`id 'ai'`, `usesAi true`) calls `runAiTask(ctx, { task: 'statement', file, … })`.
- `reextractWithAi(db, store, registry, companyId, batchId, actor): Promise<BatchReview>`: a staged PDF batch only; replaces rows and balances (`extractor 'ai'`, provider id recorded on the batch), re-runs the analyses; audit `import.reextract` with the provider id (no content). A failed run leaves the rows unchanged and sets `parse = { ok: false, reason: 'aiFailed', message }` (message from the run's code). The gate is unchanged.
- **AI category suggestions:** `aiSuggester` calls `runAiTask` with task `categorySuggestion` (no file; the prompt lists the uncategorized groups' payee keys and amounts and the company's income/expense ledger names; schema `{ suggestions: { payeeKey: string; ledgerName: string | null; why: string }[] }`). It runs **only** when the user clicks "Suggest categories" in the import review; suggestions prefill the group pickers and are never applied without the user's click; balance-sheet ledgers are never suggested (base spec §10.5). Task 13's comparison shows a recorded suggestion as source `ai`.
- Review offers **"Read with <provider label>"** when `parse.ok === false` (imageOnly/unrecognized) or `tieOut.status === 'difference'`, and a statement provider is enabled and can read PDFs; otherwise "Turn on an AI provider in Settings → AI providers to read this file."

- [ ] **Step 1: Write failing tests** (fake provider answering from `fakeAiResponses`):
  - `scanned statement reads with AI and ties out`: stage layout 5 → `imageOnly`; `reextractWithAi` → rows equal the truth, `tiesOut`, `extractor 'ai'`; post succeeds; one `ai_runs` row.
  - `ai rows that do not tie out cannot post`: the fake drops one row → `difference`; `postBatch` → `NOT_TIED_OUT`.
  - `invalid ai output is reported, not posted`: the fake returns `{ transactions: "x" }` → `parse.reason 'aiFailed'`, message "The AI couldn't read this file (invalid output)"; rows unchanged.
  - `no statement provider refuses re-extract` → `NO_PROVIDER`, and nothing ran.
  - `ai suggestions prefill, never apply` (fake provider): "Suggest categories" returns a ledger per group; no row's category changes until `categorizeGroup`; a suggested balance-sheet ledger is dropped.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): read a statement with the chosen AI provider, through the same tie-out gate`.

### Task 22: Import API routes

**Files:** Create `apps/books-local/server/routes/{imports,files}.ts`, `server/upload.ts`. Modify `server/app.ts` (file store and AI provider from env: `BOOKS_FILES_DIR`, default `<maslow-books>/.data/files`), `server/errors.ts`, `server/schemas.ts`, contract, UI api files. Tests: `apps/books-local/server/test/imports.test.ts`.

**Interfaces:**
- `upload.ts`: `rawUpload(maxBytes = 20 * 1024 * 1024)` = `express.raw({ type: ['text/csv','text/plain','application/pdf','application/vnd.ms-excel','application/octet-stream','image/png','image/jpeg','image/webp','image/gif'], limit })`; the file name comes from header `X-File-Name` (URI-encoded, ≤ 200 chars, path separators stripped); the media type is sniffed from bytes (`%PDF-`, PNG/JPEG/GIF/WebP signatures, else text) and must agree with the route.
- Routes under `/api/companies/:companyId`:

| Method & path | Service |
|---|---|
| `POST /imports?sourceAccountId&kind=bank|card` (raw body) | `stageStatement` with the CSV or local PDF extractor → 201 `{ batchId }` |
| `GET /imports?sourceAccountId&status` | history: `{ id; fileName; sourceAccountName; statementKind; status; periodStart; periodEnd; posted; createdAt; postedAt }[]` |
| `GET /imports/:batchId` | `getBatchReview` |
| `PUT /imports/:batchId/mapping` `{ mapping, saveProfile }` | `applyMapping` |
| `PUT /imports/:batchId/balances` | `setBalances` |
| `PATCH /imports/:batchId/rows/:rowId` · `POST /imports/:batchId/rows` | `editRow` · `addRow` |
| `PUT /imports/:batchId/rows/:rowId/transfer` `{ counterpartId }` | `setTransfer` |
| `POST /imports/:batchId/read-with-ai` | `reextractWithAi` |
| `POST /imports/:batchId/suggest-categories` | `aiSuggester` over the batch's groups |
| `POST /imports/:batchId/post` · `/discard` · `/undo` | `postBatch` · `discardBatch` · `undoBatch` |
| `POST /imports/:batchId/held/:rowId/dismiss` · `/correction` `{ ledgerId, note, date? }` | held rows |
| `GET /files/:fileId` | the stored bytes with their media type, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, company-scoped |

- Errors: `ImportGateError` → 409 with `details.blockers`; `ACCOUNT_KIND_MISMATCH`, `UNDO_LOCKED`, `MISSING_CLEARING_LEDGER` and the AI codes `DISABLED`, `NO_PROVIDER`, `UNSUPPORTED_INPUT`, `NOT_INSTALLED`, `NOT_SIGNED_IN`, `KEY_MISSING` → 409; `AUTH_FAILED`, `RATE_LIMITED`, `TIMEOUT`, `REFUSED`, `PROVIDER_ERROR` → 502 `AI_FAILED` with `details.code`; upload too large → 413 `FILE_TOO_LARGE`; unsupported type → 415 `UNSUPPORTED_FILE`.
- JSON: `BatchReview` cents as strings; the contract test covers `BatchReview`, `ImportHistoryRow`, `SourceAccountView`, `RuleView`, the AI provider list and usage summary.

- [ ] **Step 1: Write failing tests:**
  - upload a generated CSV → 201; `GET` review has string cents and `canPost true`; post → 200; history lists it `posted`.
  - a 21 MB body → 413; a PNG to `/imports` → 415; `X-File-Name: ../../etc/passwd` is stored as `passwd`.
  - an untied batch post → 409 `NOT_TIED_OUT` with `details.blockers`.
  - `GET /files/:id` of another company's file → 404.
  - mirror upload → 409 `READ_ONLY_COMPANY`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Routes stay thin.
- [ ] **Step 4:** `npm test`, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(local): import upload, review, post and undo routes`.

### Task 23: Import UI: chooser, mapping, review, history

**Files:** Create `packages/books-ui/src/screens/imports/{ImportChooser,UploadStep,MappingStep,ReviewScreen,TieOutPanel,RowsTable,GroupsPanel,HeldRows,ImportHistory}.tsx` and `useUpload.ts`. Modify `routes.tsx` (`/import`, `/import/:batchId`), `nav.ts` ("Import" after Accounts), `screens/accounts/AccountsScreen.tsx` (history). Tests: `packages/books-ui/test/imports.test.tsx`.

**Interfaces:**
- `/import`: **"What are you bringing in?"** three large choices, each with one line of explanation:
  - "Bank account statement — checking, savings or cash (CSV or PDF)";
  - "Credit card statement (CSV or PDF)";
  - "Receipts (photos or PDFs)" → `/receipts/upload` (Task 24).
  Then an account picker filtered to that class, with "Add an account" inline (`AccountForm`), then a file drop zone (keyboard: a real `<input type=file>` with a visible label; accepts `.csv,.pdf`; several files → one batch each, uploaded in sequence).
- `MappingStep` (when `parse.reason === 'needsMapping'` or the user clicks "Change columns"): the first 8 rows as a table; a select above each column (Date, Description, Amount, Money out, Money in, Balance, Reference, Ignore); date format select with an example rendered from row 1, and when `dateAmbiguous`, the plain question "Is 03/04/2026 March 4 or April 3?"; sign radio "Money out is negative / Money out is positive"; "Remember for this account" (default on).
- `ReviewScreen` (`/import/:batchId`), top to bottom:
  1. **Tie-out panel:** "Beginning 1,000.00 + transactions 209.75 = 1,209.75 · Statement ending 1,209.75 · ✓ Ties out", or "✗ Off by 5.00 — first difference at row 12 (02/14/2026)" with editable balances. Card wording uses "owed". Continuity line ("Connects to your last statement" / "Your books show 950.00 on Jan 31; this statement starts at 1,000.00").
  2. **Can't read it:** for `imageOnly`/`unrecognized`: the reason, and "Read with <provider label>" (or the Settings hint).
  3. **Needs your decision:** probable duplicates (side by side with the existing transaction: Post anyway / Skip), unconfirmed transfer proposals (Confirm / Not a transfer), existing-entry repoints spelled out.
  4. **Categorize:** `GroupsPanel` (payee, count, total, `LedgerPicker`, "Save as a rule" checkbox), and "Suggest categories" when a category-suggestion provider is on (suggestions prefill the pickers, marked "Suggested by <provider>").
  5. **Rows:** `DataGrid` with Date, Description, Amount, Status text ("New", "Duplicate — skipped", "Possible duplicate", "Transfer ↔ Summit card", "Held: closed period"), Category; row actions Edit, Exclude, Post/Skip.
  6. **Held: closed period:** each row with Dismiss / "Post as correction" (dialog: ledger, note, date).
  7. Footer: counts and **Post N transactions** (disabled with the blocker text when `canPost` is false), Discard.
- After posting: a summary ("Posted 42 · skipped 3 duplicates · 2 transfers matched · 1 earlier payment moved to Credit Card Payments in Transit") with links to Transactions filtered by batch (`?batch=<id>`; add `batchId` to `TransactionFilter`) and, when any, "Post correcting entries (2)".
- `ImportHistory` on each Accounts row: file, period, status, posted count, Undo (confirm dialog; shows `UNDO_LOCKED` text).

- [ ] **Step 1: Write failing tests** (stubbed API):
  - the chooser shows the three choices; picking "Credit card statement" lists only card accounts.
  - `MappingStep` posts the chosen mapping; the ambiguous-date question renders both readings.
  - tie-out ✓ renders "Ties out" as text; a difference disables Post and shows "Off by 5.00".
  - a probable duplicate requires a choice before Post enables.
  - the transfer row reads "Transfer ↔ <account>"; the repoint line is spelled out.
  - group categorize with "Save as a rule" sends `{ payeeKey, ledgerId, saveRule: true }`.
  - held rows show "Held: closed period" and no Post action.
  - Undo asks for confirmation and shows the locked message on 409.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. Manual: `npm run dev` with a temp data dir; import a generated CSV and PDF end to end.
- [ ] **Step 5:** Commit `feat(ui): import chooser, column mapping and statement review`.

### Task 24: Receipts: extract, match, attach, inbox

**Files:** Create `packages/books-core/src/receipts/{receipts,extract,match}.ts`, migration `receipts`, `apps/books-local/server/routes/receipts.ts`, `packages/books-ui/src/screens/receipts/{ReceiptsScreen,ReceiptUpload,ReceiptCard,MatchPicker}.tsx`. Modify `EntryPanel.tsx` (Receipts section), `queries/entry.ts` (attachments in `EntryDetail`), `routes.tsx`, `nav.ts` ("Receipts" after Import, with the inbox count). Tests: `packages/books-core/test/receipts.test.ts`, `apps/books-local/server/test/receipts.test.ts`, `packages/books-ui/test/receipts.test.tsx`.

**Interfaces:**
- Tables: `receipts` (id, company_id, file_id, status `extracting|needsReview|matched|dismissed`, merchant, receipt_date, total_cents, tax_cents, currency, line_items jsonb, suggested_ledger_id, extraction jsonb `{ by: 'ai'|'user'; providerId: ProviderId | null; at }`, matched_entry_id, match_score, created_at); `entry_attachments` (entry_id, file_id, company_id, receipt_id, created_at; pk entry_id+file_id).
- `ReceiptJson` (zod, strict style) → `{ merchant: string; date: string /* YYYY-MM-DD */; total: string; tax: string | null; currency: string; lineItems: { description: string; amount: string }[]; suggestedCategory: string | null /* one of the provided ledger names */ }`; the prompt lists the company's expense ledger names.
- `uploadReceipt(db, store, registry, companyId, { fileName; mediaType; bytes }, actor): Promise<ReceiptView>`: stores the file (same bytes → the existing receipt, `duplicate: true`); a receipt provider resolves → `runAiTask({ task: 'receipt', … })`, then `matchReceipt`; no provider, or a failed run → `needsReview` with empty fields and the run's message. The provider's values are validated (date real, total > 0, tax ≤ total) before they are stored.
- `updateReceipt(db, companyId, id, fields: { merchant?; date?; totalCents?; taxCents? }, actor)` (manual entry), then re-match.
- `matchReceipt(db, companyId, receiptId): Promise<ReceiptMatch[]>`, scoring money-out bank entries of any account:
  - amount: exact → 1.0; within 1% and ≤ 100 cents → 0.8; entry exceeds the total by ≤ 25% and merchant similarity ≥ 0.6 (tip) → 0.6; else excluded;
  - date: entry date 0–5 days after the receipt date → 1 − d/10; 1 day before → 0.7; else excluded;
  - merchant: `similarity(normalizeDescription(merchant), normalizeDescription(entry description + counterparty))`, floor 0.3;
  - `score = amount × date × (0.5 + 0.5 × merchant)`; entries already holding a receipt are excluded.
  - Auto-attach when best ≥ 0.75 and best − second ≥ 0.15 → `matched`; otherwise `needsReview` with the top 5 as `ReceiptMatch = { entryId; date; description; amountCents; accountName; score }`.
- `attachReceipt(db, companyId, receiptId, entryId, actor)` / `detachReceipt`: writes `entry_attachments`, audit `receipt.attach`/`receipt.detach`; allowed on locked entries (the books don't change). `applySuggestedCategory(db, companyId, receiptId, actor)`: `recategorizeEntry` of the matched entry to `suggested_ledger_id` when unlocked and not split; never automatic.
- `ReceiptView = { id; fileId; fileName; mediaType; status; merchant; date; totalCents; taxCents; lineItems; suggestedLedger: { id; name } | null; matchedEntry: { id; date; description; amountCents } | null; candidates: ReceiptMatch[]; extractedBy: 'ai'|'user'|null; providerLabel: string | null }`.
- `EntryDetail.attachments: { fileId; fileName; mediaType; receiptId: string|null }[]`.
- Routes: `POST /receipts` (raw, one file), `GET /receipts?status`, `GET /receipts/:id`, `PUT /receipts/:id`, `POST /receipts/:id/extract`, `POST /receipts/:id/attach` `{ entryId }`, `POST /receipts/:id/detach`, `POST /receipts/:id/apply-category`, `POST /receipts/:id/dismiss`.
- UI:
  - `/receipts/upload`: multi-file input (PNG, JPEG, WebP, GIF, PDF); per-file progress list with text status ("Reading…", "Matched to Corner Bistro · Mar 3 · 42.18", "Needs a match"); a note when no receipt provider is on: "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)."
  - `/receipts` (inbox): tabs Needs a match / Matched / Dismissed; each card shows the image (or PDF first page via `<object>`), the extracted fields (editable), candidates with "Attach", "Find a transaction" (search by amount/date), "Dismiss".
  - Entry panel: "Receipts" section with thumbnails linking to `/api/…/files/:id`, Attach from inbox, Detach, and "Use suggested category: Meals" when a suggestion exists.

- [ ] **Step 1: Write failing tests** (fake AI from `fakeAiResponses`; synthetic receipts and a posted synthetic statement):
  - `a receipt auto-attaches to its transaction`: Corner Bistro 42.18 on Mar 3; card charge −42.18 on Mar 4 → `matched`, attachment exists, entry lines unchanged.
  - `tips still match`: receipt 40.00, charge −48.00, merchant matches → candidate; auto-attached only if it leads by 0.15.
  - `ambiguous receipts wait in the inbox`: two −42.18 charges two days apart → `needsReview` with 2 candidates.
  - `AI off: manual fields then match`: no extract call; `updateReceipt` with total/date → matched.
  - `the same receipt twice is one receipt`.
  - `suggested category is applied only on request`, and is refused for a locked entry (`CLOSED_PERIOD`).
  - Server: `GET /files/:id` serves the PNG with `image/png`.
  - UI: uploading two files lists both with text statuses; the inbox Attach sends `{ entryId }`; the entry panel lists the attachment.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: receipts read by the chosen AI provider, matched and attached, with an inbox`.

### Task 25: Rules screen and "Create a rule" from the Transactions grid

**Files:** Create `packages/books-ui/src/screens/rules/{RulesScreen,RuleForm}.tsx`. Modify `screens/transactions/{TransactionsScreen,EntryPanel}.tsx`, `routes.tsx`, `nav.ts` ("Rules" after Chart of accounts), UI api files. Tests: `packages/books-ui/test/rules.test.tsx`.

**Interfaces:**
- `RulesScreen` (`/rules`): rows in priority order (Move up / Move down buttons, keyboard-operable), Name, "If description contains …", Direction, Account, Amount range, "Then category", Hits, Last applied, Enabled switch; "New rule".
- `RuleForm` (side panel): fields for `RuleMatch` and the category (`LedgerPicker`); a live preview ("Matches 14 unreviewed, uncategorized transactions") from `POST /rules/preview`; "Save" and "Save and apply to those 14".
- Transactions: after a manual categorization is saved (inline or in the panel), a toast offers "Create a rule for 'BLUEBIRD OFFICE SUPPLY' → Office Supplies", which opens `RuleForm` prefilled from `GET /entries/:entryId/rule-suggestion`. The entry panel's Why tab shows "Rule: <name> (matched 'BLUEBIRD')" for rule-categorized entries.

- [ ] **Step 1: Write failing tests:** saving a categorization shows the toast with the payee text; clicking it opens a prefilled form; "Save and apply" calls POST then `/apply`; Move up sends the new order; the preview count renders as text.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): rules screen and create-a-rule from a categorization`.

### Task 26: Onboarding wizard

**Files:** Create `packages/books-ui/src/screens/onboarding/{WelcomeScreen,OnboardingFlow,StepBusiness,StepDetails,StepAccounts,StepBringData,StepDone,GettingStartedCard}.tsx`. Modify `apps/books-local/src/routes.tsx` (`/welcome`, `/onboarding`, `/onboarding/:step`), `screens/home/HomeScreen.tsx` (card), `components/shell/AppShell.tsx` (the wizard renders without the left nav). Tests: `packages/books-ui/test/onboarding.test.tsx`.

**Interfaces:**
- `/welcome` (no businesses): `h1` "Welcome to Maslow Books"; two actions: **Set up your business** (primary) and **Explore the demo business** (Task 27).
- `/onboarding/:step`, steps with a visible "Step n of 4" text and a progress list:
  1. `business`: name, books start date (default Jan 1 this year; help text "The first day you want these books to cover"), tax classification (the profile's options, "Not sure yet" allowed) → `POST /api/companies` (or update when already created) and `PUT /business-profile { legalName, taxClassification }`.
  2. `details`: `BusinessProfileForm` (existing), "Skip for now", and **Fill from Mercury** (Task 9) once a token is saved.
  3. `accounts`: "Which accounts does the business use?" kind cards (Checking, Savings, Credit card, Loan, Cash) → `AccountForm`; the list of added accounts; Continue needs ≥ 1 account (or "Skip — I'll add them later").
  4. `data`: "Bring in your transactions" with cards: **Upload bank statements**, **Upload card statements**, **Add receipts** (→ the Task 23/24 flows with the account preselected and a "Back to setup" link), and **Connect Mercury** ("If you bank with Mercury, connect it to bring transactions in every day"; opens Task 8's token steps, then Task 10's account mapping, then a first sync; offered, never assumed). "Finish setup" is always enabled.
  5. `done`: `POST …/onboarding/complete`; navigates Home.
- Resuming: the step is derived (no business → 1; no accounts → 3; else 4); the URL step wins when given.
- `GettingStartedCard` on Home until dismissed (per company, localStorage): checklist with text states — Business details (from the profile), Accounts added, First statement imported, Transactions reviewed, Rules created.
- Polish requirements: every step has one `h1`, a Back button (except step 1), Enter submits, errors appear inline next to fields, focus moves to the step heading on step change.

- [ ] **Step 1: Write failing tests:** with no companies, `/` → `/welcome`; the full flow with stubbed API posts the business, profile, one card account, and completion, in that order; the Connect Mercury card opens the token steps; focus lands on each step's heading; resuming with a business and no accounts opens step 3.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass. Manual: click through on `npm run dev` with an empty temp data dir; take screenshots of each step for the task report.
- [ ] **Step 5:** Commit `feat(ui): onboarding from a blank slate`.

### Task 27: One-click Demo business

**Files:** Create `packages/books-core/src/demo/seed.ts`, `apps/books-local/server/routes/companies.ts` (demo route), `packages/books-ui/src/components/shell/OpenDemoAction.tsx`. Tests: `packages/books-core/test/demo.test.ts`, `apps/books-local/server/test/demo.test.ts`.

**Interfaces:**
- `createDemoBusiness(db, store, opts: { today: string; seed?: number }, actor): Promise<{ companyId: string }>`:
  - `createCompany({ name: 'Riverbend Studio (Demo)', booksStartDate: <first day of the month 4 months before today>, chart: 'starter', isDemo: true })`, profile (fictional legal name, `corporation`, `s_corp_1120s` to match the owner and Plan 4's first form, EIN `00-0000000`, a fictional address), `onboarded_at` set;
  - accounts: "Everyday Checking" (Ledgerline Bank, ••1111) and "Summit Rewards Card" (••2222) with opening balances;
  - activity: `generateActivity` for the last 4 full months, rendered with layout 1 (checking CSV) and layout 3 (card PDF) and run through `stageStatement` → transfer confirmation → `postBatch` (the real pipeline, so the demo shows matched card payments);
  - rules: Northwind Cloud → Software and Subscriptions, Corner Bistro → Meals, Bluebird Office Supply → Office Supplies, applied on import; the last month's rows left unreviewed so the review flow has work;
  - receipts: 6 generated (4 PNG, 2 PDF) stored with fields filled as `extractedBy 'user'` (no AI needed); 4 attached via `matchReceipt`, 2 left in the inbox;
  - every write audited with `actor`; nothing reads any other company.
- A second click opens the existing demo (`DEMO_EXISTS` returns its id) unless "Reset demo" is chosen (deletes the demo company's rows, refused for non-demo companies with `NOT_A_DEMO`).
- Route: `POST /api/companies/demo` body `{ reset?: boolean }` → `Company`. `OpenDemoAction` (switcher, welcome screen): calls it, enters demo mode, switches, navigates Home.

- [ ] **Step 1: Write failing tests:**
  - `demo business is complete and balanced`: 2 accounts, ≥ 4 months of entries, trial balance balances, 19300 clearing = 0, 3 rules with hits > 0, 4 attached and 2 inbox receipts, `isDemo true`, some unreviewed entries.
  - `demo never touches other companies`: with the mini fixture's working company present, its `booksSnapshot` and audit count are unchanged.
  - `the demo is deterministic for a given today`.
  - `reset is refused for real businesses` (`NOT_A_DEMO`).
  - Server: `POST /api/companies/demo` twice → same id.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: one-click demo business with synthetic accounts, statements and receipts`.

### Task 28: End-to-end flows, accuracy report and run instructions

**Files:** Create `apps/books-local/e2e/{onboarding,receipts,demo}.spec.ts`, `e2e/synth-files.ts` (writes generated files and fake-AI answers into the test's temp dir). Create also `e2e/ai-providers.spec.ts` and `e2e/mercury.spec.ts`. Modify `playwright.config.ts` (env `BOOKS_FILES_DIR`, `BOOKS_AI_PROVIDERS=fake`, `BOOKS_AI_FAKE_DIR`, `BOOKS_SECRET_STORE=memory`), `e2e/fixtures.ts` (an empty data dir option), `README.md`.

**Interfaces:**
- Each spec seeds its own temp data and files dirs (empty for onboarding/demo; the existing mini-fixture seed stays for `workflows.spec.ts`).
- The fake provider is used for every AI step; no spec runs a real CLI, calls a real API or touches the Keychain. Mercury is a local mock (`e2e/mock-mercury.ts`, reusing Task 9's mock server) at `BOOKS_MERCURY_BASE_URL`.

- [ ] **Step 1: Write the e2e specs:**
  1. **Onboarding to reports** (empty data dir): `/` → Welcome → Set up "Acme Design LLC" → details (EIN typed, shown masked afterwards) → add "Everyday Checking" and "Summit Card" → Upload bank statement: the generated checking CSV (layout `chase-like`) → review shows "Ties out" → Post. Upload card statement: the generated card PDF (layout 3) → review shows "Transfer ↔ Everyday Checking" for the payment → Post.
     - Transactions: the checking payment and the card payment both show category "Credit Card Payments in Transit"; the Balance sheet shows Credit Card Payments in Transit 0.00.
  2. **Dedupe:** upload the same checking CSV again → "You uploaded this file on …", every row "Duplicate — skipped", Post posts 0.
  3. **Rule:** categorize one "CORNER BISTRO" row as Meals → toast → create the rule → Save and apply → the other Corner Bistro rows show Meals with the Rule badge; P&L Meals equals the generator's Corner Bistro total.
  4. **Scanned statement with AI:** Settings → AI providers: the test provider shows "Connected" → turn it on → make it the default → upload the scanned PDF → "This PDF is a scan" → "Read with Test provider" → "Ties out" → Post. Settings → AI providers usage now shows 1 run for the test provider.
  5. **Receipts:** upload 2 receipts (one PNG, one PDF) → one "Matched to …", one "Needs a match" → Attach from candidates → the entry panel shows both receipts.
  6. **Demo:** Welcome → Explore the demo business → demo banner visible; the switcher lists only the demo; Home shows activity; Exit demo mode → back to Welcome (no real businesses) or the previous business.
  7. **Mercury users unchanged:** the existing `workflows.spec.ts` passes as is.
  8. **Mercury daily sync** (mini-fixture working import, mock Mercury): Settings → Mercury connection → paste a fake token → "Connected to Fictional Studio LLC" → accounts auto-map (overlap) with "Amounts confirmed" → Sync now → "3 new transactions"; the export's overlapping transactions show as duplicates, not new rows; Sync now again → 0 new. Fill from Mercury fills the legal name with the EIN masked. Mercury comparison shows the agreement headline, and "Use Mercury's" recategorizes one row.
  9. **Card sign stop:** the mock flips a card's amounts against the overlap → the account shows "Paused: card sign" and nothing posts for it.
- [ ] **Step 2:** `npm run e2e` → all pass (Chromium).
- [ ] **Step 3:** README: "Start from scratch" (onboarding), "Import statements" (supported formats, the tie-out rule, dedupe, held rows), "Receipts", "AI providers" (Claude Code / Codex need the CLI installed and signed in and are for personal use on this Mac; API keys are stored in the macOS Keychain; per-task choice; usage; tests never call any provider; `brew install poppler` for Claude Code on PDFs over 10 pages), "Demo business", data locations (`.data/books.db`, `.data/files`), and the measured accuracy: run `npm test -w packages/books-core -- pdf-accuracy` and paste its "PDF accuracy" line.
- [ ] **Step 4:** Full suite green: `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`.
- [ ] **Step 5:** Commit `test(local): onboarding, import, receipts and demo end to end; document them`.

### Task 29 (stretch): Gemini API provider

Do this task only if Tasks 1–28 are done and green. If the current Google SDK's structured-output path for PDFs and images can't be verified against Google's official docs on the day, stop, leave Gemini API as "Detected — not supported yet", and record it under spec §9.

**Files:** Create `packages/books-core/src/ai/api/gemini.ts`, fixtures `test/fixtures/ai/gemini/*.json`. Add Google's official JS SDK. Test: `test/ai-gemini.test.ts`.

**Interfaces:**
- `createGeminiProvider({ secrets, fetch? })`, descriptor: label "Gemini API (your key)", vendor Google, `dataNote` "Files are sent to Google", `signInHint` "Create a key in Google AI Studio, then paste it here", capabilities from the verified docs (PDF: documented as of 2026-11-22 through the Interactions API `document` block, ≤ 50 MB, ≤ 1,000 pages), `personalUseOnly false`.
- Request and response shapes, structured output, usage fields and error classes exactly as the docs show on the implementation date; cite the URLs and date in the file header and the task report.

- [ ] **Step 1: Write failing tests:** request carries the PDF/image as documented; a statement fixture parses; 401 → `AUTH_FAILED` without key text; `keyMissing` without a key.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass; Settings lists Gemini API as an API provider.
- [ ] **Step 5:** Commit `feat(core): Gemini API provider`.

---

## Done when
- `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e` pass (Tasks 1–28; Task 29 is a stretch).
- No test ran a real CLI, called a real API or touched the Keychain (the constructor guards would have thrown).
- **Mercury milestone (Tasks 1–13):** on a copy of the real data dir the controller shows the owner a dry-run sync (counts posted / duplicates / held / paused, card-sign evidence, zero double-booked export transactions); after the owner's go-ahead the daily sync runs on the real books, and the Mercury comparison shows an agreement rate. Then the Dec 28 mirror refresh and `backfillFromMirror` serve as the final reconciliation.
- CSV canonical layouts: 100% tie out; PDF noisy variants: ≥ 98% tie out and match truth, 0 wrong rows tied out; scans detected 100%.
- The controller clicks through onboarding, a CSV and a PDF import, receipts and the Demo business on `npm start` against a **temp** data dir, with screenshots of each screen. The owner's real books open unchanged (on a copy of `.data/books.db`).
