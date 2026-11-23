# Plan 4 addendum: Tax money and year-end owner-pay facts (Coach items 1 and 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. This addendum amends Plan 4. Read it alongside that plan, whose Global Constraints bind every step here.

**Goal:** Home shows the tax professional's amount for each estimated-tax date and, for the next date, plain arithmetic against what sits in the owner's chosen tax account. Year end shows officer salary and distributions so far, from the owner's own books, as facts plus questions for the tax professional.

**Why:** the owner chose Coach ("CFO habits, without the CFO"). Its S-corp build order (`design-lab/research/ai-cfo/06-concept-set-v2.md`, "Build order for the S-corp") puts two pieces into Plan 4: #1 "Tax money" (extends Task 8) and #6 "Year-end facts for the CPA" (extends Tasks 6–7). Items 2–5 are not in Plan 4. Guardrails come from `05-critique.md`: X4 (never "covered", never "your rate" unless someone set it), M5/M6 (no salary or distribution judgement), M11 (labels say "you entered it <date>"), and the 1065 guard.

**Amends:** Task 8 (replaced by "Task 8 (amended)" below); Tasks 6 and 7 (additions below). Spec: Plan 4's spec plus 06. `design-lab/directions/project/V2-TaxMoney.dc.html` is copy reference only (ruling E-5): no restyle, existing tokens and the Home `mb-home-card`.

**Fixed decisions:**
- **No tax-professional name.** Neither the business profile nor settings stores one, and none is added. Copy says "your tax professional", matching the Plan 4 disclaimer.
- **Set aside so far = the tax account's balance.** This is `SourceAccountView.balanceCents`, the S-corp copy in V2-TaxMoney.
- **Progress shows on the next due date only.** Paying is personal, and Maslow can't see it.
- **The 25–30% general guide stays deferred** (06). With no rate set, there is no rate line.
- **Nothing here posts entries or moves money.** The settings are not journal data: they stay editable in closed periods and are audited.

## Review Focus (added)
6. **Jan 1–15.** The next date is the prior tax year's 4th installment. Home must show 2026's Jan 15, 2027 row on 2027-01-05, not 2027's April date. *Pinned in:* Task 8 `Jan 1–15 belongs to the prior year's last installment`.
7. **An amount but no account, or an account but no amount.** Show what exists and never invent a number. *Pinned in:* Task 8 `no amount, no account, no number`.
8. **The tax account is archived after being chosen.** Progress stops, with a reason, not "$0.00". *Pinned in:* Task 8 `an archived tax account stops progress with a reason`.
9. **Contributions and distributions are both `ownerEquity`.** Money the owner put in must not reduce distributions. *Pinned in:* Task 6 `owner pay facts come from the books`.
10. **Advice wording.** No surface says "covered", "your rate" (when no rate is set), "you owe", "reasonable" or "should", and none gives a salary-to-distribution ratio. *Pinned in:* Task 8 `no advice words on the card`, Task 6 `no advice words in the facts`.

---

### Task 8 (amended): Estimated tax dates and tax money on Home

Everything in Plan 4 Task 8 stands (`estimatedTaxDates`, `GET /tax/estimated`, its tests), with one exception: the card footer changes as stated below.

**Files:** Create `packages/books-core/src/tax/tax-money.ts`, `packages/books-ui/src/screens/settings/TaxMoneySection.tsx`, and a migration `tax_money` with the next drizzle-kit number after Plan 4's own migrations (all after 0024). Modify `packages/books-core/src/demo/reset.ts` (both new tables in `DEMO_COMPANY_TABLES`, before `"source_accounts"` because of the FK; ruling G-1), `src/index.ts`, `apps/books-local/server/routes/tax.ts`, `server/schemas.ts`, `server/errors.ts` (`TaxMoneyFieldError` beside `ProfileFieldError` → 400 `VALIDATION_ERROR`), `apps/books-local/contract/api-contract.ts`, `EstimatedTaxCard.tsx`, `SettingsScreen.tsx`, `packages/books-ui/src/api/{types,hooks}.ts`.

Tests: `packages/books-core/test/tax-money.test.ts`, `apps/books-local/server/test/tax.test.ts`, `packages/books-ui/test/{estimated-card,tax-money-settings}.test.tsx`, plus the existing `demo.test.ts` › `demo reset coverage` › `the reset list names every table with a company_id column`.

**Interfaces:**
- Tables `tax_money_settings` (company_id pk, tax_account_id → `source_accounts.id` null, rate_basis_points int null, rate_entered_on date null, updated_at) and `estimated_tax_amounts` (company_id, tax_year int, installment int 1–4, amount_cents, entered_on date; pk company + tax_year + installment). Amounts are keyed by installment, not date, because computed dates can move.
- ```ts
  type Installment = 1 | 2 | 3 | 4;
  interface TaxMoneySettings { taxYear: number; taxAccountId: string | null; rate: { basisPoints: number; enteredOn: string } | null;
    amounts: { installment: Installment; amountCents: Cents; enteredOn: string }[] }
  interface TaxMoneyInput { taxYear: number; taxAccountId?: string | null; rateBasisPoints?: number | null;
    amounts?: { installment: Installment; amountCents: Cents | null /* null clears */ }[] }
  getTaxMoneySettings(db: DbOrTx, companyId: string, taxYear: number): Promise<TaxMoneySettings>
  updateTaxMoneySettings(db: DbOrTx, companyId: string, input: TaxMoneyInput, actor: string): Promise<TaxMoneySettings>
  homeTaxYear(today: string, classification: TaxClassification): number
  taxMoney(db: BooksDb, companyId: string, opts: { taxYear: number; today: string }): Promise<TaxMoney>
  TaxMoney = { taxYear; who; source; note; tracked: boolean; personalNote: string | null;
    account: { sourceAccountId; name; last4: string | null; balanceCents: Cents; dataThrough: string | null; archived: boolean } | null;
    dates: { installment: Installment; period; due; status; amountCents: Cents | null; enteredOn: string | null; next: boolean;
      progress: { setAsideCents: Cents; toGoCents: Cents; overCents: Cents } | null }[];
    rate: { basisPoints; enteredOn; from: string; to: string; incomeCents: Cents; shareCents: Cents } | null }
  ```
- `updateTaxMoneySettings`: `loadWritableCompany` (mirror → `READ_ONLY_COMPANY`), no close or `TAXES_FILED` check; one transaction, one audit row `tax_money.update` (entityType `company`) with only the changed fields, and a no-op writes nothing; `enteredOn = localToday()` for each changed value. `TaxMoneyFieldError` (`field`): `taxAccountId` not this company's, not bank-class (`classOf`) or archived; `rateBasisPoints` not an integer 1–10000; `amounts` ≤ 0 or a duplicate installment.
- `homeTaxYear`: with `Y` = today's year and `last(y) = estimatedTaxDates(classification, y).dates[3].due`, `Y − 1` when `today ≤ last(Y − 1)`, else `Y` when `today ≤ last(Y)`, else `Y + 1` (c_corp_1120 after Dec 15).
- `taxMoney`: `next` = the first date with `due ≥ today`. `progress` only on `next`, and only with an amount and a non-archived account: `setAsideCents` = the balance, `toGoCents = max(0, amount − balance)`, `overCents = max(0, balance − amount)`. `dataThrough` = the latest `entry_date` on the account's ledger. `rate` (rate set and `next` exists): `incomeCents` = natural-side activity of `revenue` ledgers except `requiredPurpose 'uncatInflow'`, from the day after the previous due date (Jan 1 of `taxYear` for installment 1) through `today`; `shareCents = incomeCents × bp / 10000` truncated toward zero, `0n` when income ≤ 0. `tracked` is false for `partnership_1065` (05's guard), with account, amounts and rate empty. `personalNote` only for `s_corp_1120s` and `partnership_1065`.
- Routes: `GET /tax/money?year` (default `homeTaxYear(localToday(), classification)`), `GET /tax/money/settings?year`, `PUT /tax/money/settings` body `{ taxYear, taxAccountId?, rateBasisPoints?, amounts?: { installment, amountCents: string | null }[] }` (`taxMoneySettingsBody`).
- **Copy** (fixed; money is `$` + `formatCents`, dates are `formatDate(…, "long")`):
  - **Date row:** "$4,200.00 from your tax professional (you entered it Feb 12, 2026)", or "No amount entered" linking to Settings → Tax money.
  - **Next date, with progress:** "$3,100.00 put aside in Mercury Savings ••4410, toward $4,200.00." then one of "Moving $1,100.00 more would match the Jan 15 amount." / "That's $100.00 more than the Jan 15 amount." / "That matches the Jan 15 amount.", then "You move money in your own bank; we'll notice it when it lands." and "Using your books through Nov 23, 2026."
  - **Archived account:** "Your tax account, Mercury Savings, is archived. Choose another in Settings → Tax money."
  - **Rate line:** "Income since Sep 16, 2026: $11,000.00. At the 25% you entered from your tax professional (Feb 12, 2026), that's $2,750.00 to put aside." The percentage shows `bp / 100` with no trailing zeros, e.g. "27.5%".
  - **Personal note:** "These Form 1040-ES dates are for your own estimated tax, not the business's. Paying it from the business is a question for your tax professional."
  - **Not tracked:** "With more than one owner, each owner keeps their own tax money, so Maslow Books doesn't track it here."
  - **Footer:** "Maslow Books doesn't calculate tax and never moves money. Amounts come from you or your tax professional; we do the arithmetic." This replaces "These are IRS due dates only…" and keeps the substring checked by Task 8 and Task 9 step 5.
- **`TaxMoneySection`** (Settings, `Section title="Tax money"`): year picker; tax account select (non-archived bank-class accounts, plus "None"); "Set-aside rate from your tax professional (%)" (blank = none); four amount fields labelled by due date and period ("Jan 15, 2027 (Sep 1–Dec 31)"), each with "(you entered it …)" once set; on the mirror the controls are disabled and it reads "The Mercury mirror is read-only." The card title stays "Estimated tax dates".

- [ ] **Step 1: Write the failing tests**. Each is an s_corp_1120s starter company with a "Mercury Savings" savings account, last4 4410, unless stated otherwise.
  - `settings save, audit once and stamp the day`: on 2026-02-12 set the account, `rateBasisPoints 2500` and 2026 installment 4 = `420000n` → `rate.enteredOn '2026-02-12'`, one `tax_money.update` row with only those fields; the same input again adds no row.
  - `the tax account must be a live bank account`: a card or an archived savings account → `field 'taxAccountId'`; rate 0, 10001 or 2500.5 → `field 'rateBasisPoints'`; amount `0n` → `field 'amounts'`.
  - `mirror is read-only; closed years stay editable`: mirror → `READ_ONLY_COMPANY`; closed through 2026-12-31, a 2026 amount still saves and is audited.
  - `progress is the tax account's balance against the next amount` (balance 3,100.00, today 2026-11-23): `dates[3].next true`, `progress { setAsideCents 310000n, toGoCents 110000n, overCents 0n }`; other rows `progress null`; `dataThrough` = the last savings entry's date.
  - `Jan 1–15 belongs to the prior year's last installment`: `homeTaxYear('2027-01-05','s_corp_1120s') === 2026`; `('2027-01-16','s_corp_1120s') === 2027`; `('2027-01-05','c_corp_1120') === 2027`; `('2026-12-20','c_corp_1120') === 2027`.
  - `no amount, no account, no number`: an account but no amount → `progress null`; an amount but no account → `amountCents 420000n`, `progress null`.
  - `an archived tax account stops progress with a reason` → `account.archived true`, `progress null`.
  - `rate arithmetic truncates and skips uncategorized income` (today 2026-11-23): Services Revenue 11,000.00 on 2026-10-01 plus 500.00 on Uncategorized Cash Inflow, 2500 bp → `from '2026-09-16'`, `incomeCents 1100000n`, `shareCents 275000n`; 100.01 at 3333 bp → `shareCents 3333n`.
  - `partnerships aren't tracked`: partnership_1065 → `tracked false`, `account null`, `rate null`.
  - `the personal note fits owner forms only`: s_corp_1120s → the note verbatim; c_corp_1120 → `null`.
  - Server: mirror `PUT /tax/money/settings` → 409; `GET /tax/money` sends `amountCents` as integer strings; the contract covers `taxMoney`, `getTaxMoneySettings`, `updateTaxMoneySettings` and `Same<z.input<typeof taxMoneySettingsBody>, TaxMoneySettingsBody>`.
  - UI: the stubbed progress fixture renders the three progress sentences and the source label verbatim; `no advice words on the card`: across the progress, over, no-amount, archived and untracked stubs the text never matches `/covered|your rate|you owe|should/i` and always contains "doesn't calculate tax"; the settings form sends `rateBasisPoints 2750` for "27.5", `null` for blank, `amountCents "420000"` for "4,200".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, typecheck and lint: they pass, including the demo reset coverage test.
- [ ] **Step 5:** Commit `feat: estimated tax dates and tax money on Home`.

### Tasks 6–7 additions: Year-end facts for your tax professional

**Files:** Modify `packages/books-core/src/tax/{year-end,package}.ts`, `routes/tax.ts`, `YearEndScreen.tsx`, `apps/books-local/contract/api-contract.ts`, and the UI api types. Tests: `test/year-end.test.ts`, `test/cpa-package.test.ts`, `packages/books-ui/test/year-end.test.tsx`.

**Interfaces:**
- ```ts
  interface OwnerPayFacts { taxYear: number; from: string; through: string; officerSalaryCents: Cents; distributionsCents: Cents;
    ledgers: { ledgerId: string; name: string; kind: 'salary' | 'distribution'; amountCents: Cents }[];
    uncategorizedOutCents: Cents; uncounted: { ledgerId: string; name: string }[]; title: string; lines: string[]; questions: string[] }
  ownerPayFacts(db: BooksDb, companyId: string, opts: { taxYear: number; today: string }): Promise<OwnerPayFacts | null>
  ```
  `yearEndChecklist`'s opts gain `today?: string` (default `localToday()`), and its result gains `ownerPay: OwnerPayFacts | null`. It is not a `YearEndItem` and never changes `ready`.
- **Rules:** `null` unless the profile's `taxClassification` is `s_corp_1120s`. `from = '<taxYear>-01-01'`; `through` = the earlier of `today` and `'<taxYear>-12-31'`. **Salary** = natural-side activity of `taxCategory 'officerCompensation'` ledgers (starter 53100 Officers' Salaries). **Distributions** = activity of `taxCategory 'ownerEquity'` ledgers with `normalSide 'debit'` (starter 32300 Owner, Partner, or Member Draws; 37000 Dividends and Distributions Paid); credit-side `ownerEquity` (32200 Contributions) is never netted in. **Uncategorized out** = activity on the `uncatOutflow` ledger. **Uncounted** = expense or equity ledgers with activity in the window and `taxCategory` null (user-created and mirror ledgers get none today). Reads only: works on the mirror and in closed years.
- **Copy** (built in core so the screen and README match; "so far" / "this year" become "in <year>" when `through` is Dec 31). Title "Year-end questions for your tax professional". Lines: "From your books, Jan 1 – Nov 23, 2026."; "Salary and distributions so far: $54,000.00 / $30,000.00."; when `uncategorizedOutCents > 0`, "$500.00 of money out this year isn't categorized yet. If any of it is owner pay, these totals will change."; when `uncounted` is non-empty, "1 account with activity in 2026 has no tax category, so it isn't counted: Owner Pay." (plural "<n> accounts … have … they aren't"). Questions: "Is there anything you need from me about salary and distributions for 2026?"; "What retirement contributions make sense for 2026?" (05, Lens 3 row 2).
- **YearEndScreen:** below the checklist, an `h2` with the title, then the lines, a ledger table (Ledger, Amount) and the questions as a list. The section is omitted when `ownerPay` is null.
- **Task 7 `README.txt`:** gains a "Year-end facts" section with the same title, lines, ledgers and questions when the facts aren't null. The package's file list is unchanged.

- [ ] **Step 1: Write the failing tests**. Each is an s_corp_1120s starter company with 2026 entries: Officers' Salaries 54,000.00; Dividends and Distributions Paid 20,000.00; Owner, Partner, or Member Draws 10,000.00; Owner, Partner, or Member Contributions 5,000.00.
  - `owner pay facts come from the books` (today 2026-11-23): `officerSalaryCents 5400000n`, `distributionsCents 3000000n` (contributions not netted), three `ledgers` rows (one salary, two distribution), `through '2026-11-23'`, `lines[1]` the salary line verbatim.
  - `a past year runs to Dec 31`: `taxYear 2025`, today 2026-11-23 → `through '2025-12-31'`, line "Salary and distributions in 2025: …".
  - `uncategorized money out is named with its if`: 500.00 uncategorized out → the line verbatim; with none, there is no such line.
  - `ledgers without a tax category are named, not counted`: a user-created expense ledger "Owner Pay" (null `taxCategory`) with 1,000.00 → `officerSalaryCents` unchanged, `uncounted [{ name: 'Owner Pay' }]`, the line verbatim.
  - `facts only for S corporations`: schedule_c and c_corp_1120 → `null`.
  - `no advice words in the facts`: title, lines and questions never match `/reasonable|should|too (low|high)|%|ratio/i`.
  - `facts never change ready`: `ready` and `items` are equal with and without the owner-pay entries.
  - `package README carries the facts`: the README contains the title, the salary line and both questions; the Task 7 exact file list still passes.
  - UI: the title renders as an `h2` with lines and questions verbatim; no section when `ownerPay` is `null`. Contract: `yearEndChecklist` with `ownerPay`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `ownerPayFacts` in `year-end.ts`, then the README section in `package.ts`.
- [ ] **Step 4:** Run tests, typecheck and lint: they pass.
- [ ] **Step 5:** After Task 7, commit `feat: year-end owner-pay facts for your tax professional`.
