# Plan 4: Tax-ready books

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At year end the owner (or a demo audience, or their CPA) sees the books by tax-form line for the business's classification, knows what's left to finish, knows who needs a 1099 by Jan 31, and downloads one CPA package.

**Architecture:**
- **books-core** gains `tax/`: a versioned line catalog (form × tax year), ledger → line mappings suggested from Plan 3's `tax_category`, the tax summary, payees and 1099 totals, the year-end checklist, estimated-tax dates, the prior-period corrections report and the CPA package (zip).
- **apps/books-local/server** adds thin routes; the package streams as `application/zip`.
- **books-ui** adds a "Taxes" nav group (Tax summary, Tax mapping, 1099 contractors, Year end), an estimated-tax card on Home and a Prior-period corrections report.

**Form priority (owner decision O1):** the owner files **Form 1120-S**. Build, test and polish the 1120-S catalog, suggestions and summary first (Tasks 1–3 lead with it, and the e2e runs on it); Schedule C, 1065 and 1120 follow in the same tasks with the same structure but lighter test coverage.

**Tech Stack:** as Plan 3, plus `fflate` (zip writing, pinned exactly, at least two weeks old).

**Spec:** `docs/superpowers/specs/2026-11-22-onboarding-import-and-tax-ready-design.md` (binding: §7.11, §8 IRS facts, decisions 16–18) and the base spec `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md` (§13 prior-period corrections report). Plan 3 must be done first (`tax_category`, payees from bank data, receipts, the Demo business).

**Out of scope:** computing tax; filing returns or 1099s (no e-file); state forms; Schedule C Part III/IV detail, Schedule K-1s, Schedule L/M-2; depreciation schedules; payroll forms.

**Disclaimer text** (used verbatim wherever tax lines appear): "Suggested mapping, not tax advice. Review it with your tax professional."

## Global Constraints

- **Runtime and types:** Node ≥ 24.2. Strict TypeScript, no `any`. Functions of about 50 lines or fewer. Biome lint and format pass.
- **Money:** bigint cents in TypeScript. JSON cents are integer strings in fields ending `Cents`.
- **Dates:** ISO date strings, handled with string date math. Never `new Date("YYYY-MM-DD")`. Use the one local-calendar "today" helper (`localToday`).
- **Locking:** the mirror stays read-only (`READ_ONLY_COMPANY`). Locked periods (`CLOSED_PERIOD`) and the `TAXES_FILED` floor are never bypassed by import. (Tax mappings and payee settings are not journal data, so they stay editable in closed years; editing them is audited.)
- **Writes:** every write is atomic and audited.
- **Module boundaries:** books-ui never imports books-core at runtime. The type-only contract test in `apps/books-local` must be extended for every new JSON shape.
- **Server:** loopback-only, with the existing Host/Origin guard.
- **UI:** Maslow design tokens and the app density layer (Plan 2 Global Constraints). Status is always shown as text. Every control is keyboard-operable and labelled. Dialogs and panels trap focus, close on Esc, and return focus. One `h1` per screen.
- **Data safety:** tests never touch `.data/`, and no real financial data is ever committed. TINs and EINs in tests are fictional (`00-0000000`, `000-00-0000` patterns).
- **Commits:** Conventional Commits, each ending with `Authored-By: Rakesh David <rakesh@maslow.ai>`. Stage only `maslow-books/` paths, by explicit path.
- **Tax IDs:** a payee TIN is stored in full only in its own column and leaves the server only through the explicit reveal route; everywhere else (lists, audit rows, logs, errors, and **always** in exports and the CPA package, owner decision O2) it is masked like the EIN (`•••-••-1234` / `••-•••1234`).
- **IRS facts are data with a source:** every catalog line, threshold and due date carries its tax year and source URL. Nothing is typed from memory.

## Review Focus

1. **A tax year whose form isn't in the catalog yet** (1065/1120-S/1120 for 2026, any form for 2027). The summary must use the latest earlier year and say "Based on the 2025 form", never silently show 2026 line numbers that don't exist.
   *Pinned in:* Task 1 `a missing year falls back with a visible label`.
2. **Schedule C line 16 changed between 2025 and 2026** (16b Other → 16c Other; 16b is now Vehicle loan). A mapping saved for 2025 must not carry "16b" into 2026.
   *Pinned in:* Task 1 `interest moves from 16b (2025) to 16c (2026)`.
3. **A contractor paid partly by card.** Card and payment-app payments are excluded from the 1099 total and shown separately with the reason, so the list isn't inflated.
   *Pinned in:* Task 4 `card payments are excluded with a reason`.
4. **The threshold year boundary.** $1,500 paid in 2025 is reportable ($600); the same in 2026 is not ($2,000).
   *Pinned in:* Task 4 `threshold follows the payment year`.
5. **A TIN or EIN leaking through the CPA package or an error.** The package always masks both (owner decision); there is no option to include them.
   *Pinned in:* Task 7 `tax ids are always masked`.

---

## File Structure

```
packages/books-core/src/tax/
├─ catalog/{types,schedule-c-2025,schedule-c-2026,f1065-2025,f1120s-2025,f1120-2025,index}.ts   line catalog with sources
├─ mapping.ts            ledger → line mappings, suggestions, edits
├─ summary.ts            taxSummary
├─ payees.ts, tin.ts     payees, aliases, TIN storage/masking
├─ contractors.ts        1099 totals, thresholds, exclusions
├─ thresholds.ts         1099 thresholds by year (sourced)
├─ year-end.ts           yearEndChecklist
├─ estimated.ts          estimated-tax due dates (sourced)
├─ corrections-report.ts listPriorPeriodCorrections
├─ csv.ts                report → CSV (server-side twin of books-ui's csv.ts)
└─ package.ts            buildCpaPackage (zip)
apps/books-local/server/routes/{tax,payees,cpa-package}.ts
packages/books-ui/src/screens/taxes/{TaxSummaryScreen,TaxMappingScreen,ContractorsScreen,PayeePanel,YearEndScreen,PackageDialog}.tsx
packages/books-ui/src/screens/home/EstimatedTaxCard.tsx, screens/reports/PriorPeriodCorrectionsScreen.tsx
apps/books-local/e2e/taxes.spec.ts
```

---

### Task 1: Tax-line catalog and ledger mappings

**Files:** Create `packages/books-core/src/tax/catalog/*.ts`, `src/tax/mapping.ts`, migration (drizzle-kit numbering) `ledger_tax_lines`. Create `apps/books-local/server/routes/tax.ts` (mapping routes). Tests: `packages/books-core/test/tax-catalog.test.ts`, `test/tax-mapping.test.ts`, `apps/books-local/server/test/tax.test.ts`.

**Interfaces:**
- ```ts
  type TaxForm = 'schedule_c' | 'partnership_1065' | 's_corp_1120s' | 'c_corp_1120';   // = the profile's TaxClassification minus 'unknown'
  type LineSection = 'income' | 'cogs' | 'deductions' | 'scheduleK' | 'scheduleM1' | 'notOnForm';
  interface TaxLine { key: string /* stable, e.g. 'sc.24b' */; line: string | null /* '24b'; null for notOnForm */; label: string; section: LineSection;
    deductiblePct: number | null /* 50 for meals */; rule: { text: string; source: string } | null; note: string | null }
  interface FormCatalog { form: TaxForm; taxYear: number; formName: string; source: string /* form PDF URL */; instructions: string; lines: TaxLine[];
    suggest: Partial<Record<TaxCategory, string /* line key */>> }
  catalogFor(form: TaxForm, taxYear: number): { catalog: FormCatalog; basedOnYear: number; exact: boolean }
  ```
  `catalogFor` returns the exact year when present, else the latest earlier year with `exact: false`; before the earliest year → `TAX_YEAR_UNSUPPORTED`.
- **Catalogs to ship** (labels as printed on the form; sources fetched 2026-11-22). **Build Form 1120-S first** (owner decision O1); it is listed third only to keep the forms in IRS order:
  - **Schedule C 2025** (source `irs.gov/pub/irs-prior/f1040sc--2025.pdf`, instructions `irs.gov/instructions/i1040sc`): 1 Gross receipts or sales · 2 Returns and allowances · 4 Cost of goods sold · 6 Other income · 8 Advertising · 9 Car and truck expenses · 10 Commissions and fees · 11 Contract labor · 12 Depletion · 13 Depreciation and section 179 expense deduction · 14 Employee benefit programs · 15 Insurance (other than health) · 16a Interest: Mortgage (paid to banks, etc.) · 16b Interest: Other · 17 Legal and professional services · 18 Office expense · 19 Pension and profit-sharing plans · 20a Rent or lease: Vehicles, machinery, and equipment · 20b Rent or lease: Other business property · 21 Repairs and maintenance · 22 Supplies · 23 Taxes and licenses · 24a Travel · 24b Deductible meals (`deductiblePct 50`, rule "Generally only 50% of business meal expenses is deductible", source the 2025 Schedule C instructions, line 24b) · 25 Utilities · 26 Wages · 27a Energy efficient commercial bldgs deduction · 27b Other expenses (from line 48) · 30 Expenses for business use of your home.
  - **Schedule C 2026** (source `irs.gov/pub/irs-pdf/f1040sc.pdf`, final form created 5/15/26): as 2025 except **16a Mortgage (paid to banks, etc.) · 16b Vehicle loan · 16c Other** and 27a "Energy efficient commercial buildings deduction". Meals rule source: the 2025 instructions until the 2026 instructions publish (note says so).
  - **Form 1065 2025** (source `irs.gov/pub/irs-pdf/f1065.pdf`, instructions `irs.gov/instructions/i1065`): 1a Gross receipts or sales · 1b Returns and allowances · 2 Cost of goods sold · 7 Other income (loss) · 9 Salaries and wages (other than to partners) · 10 Guaranteed payments to partners · 11 Repairs and maintenance · 12 Bad debts · 13 Rent · 14 Taxes and licenses · 15 Interest · 16a Depreciation · 17 Depletion · 18 Retirement plans, etc. · 19 Employee benefit programs · 20 Energy efficient commercial buildings deduction · 21 Other deductions; Schedule K: 5 Interest income · 13a Cash contributions · 18c Nondeductible expenses · 19a Distributions of cash and marketable securities.
  - **Form 1120-S 2025** (source `irs.gov/pub/irs-pdf/f1120s.pdf`, instructions `irs.gov/instructions/i1120s`): 1a Gross receipts or sales · 1b Returns and allowances · 2 Cost of goods sold · 5 Other income (loss) · 7 Compensation of officers · 8 Salaries and wages · 9 Repairs and maintenance · 10 Bad debts · 11 Rents · 12 Taxes and licenses · 13 Interest · 14 Depreciation · 15 Depletion · 16 Advertising · 17 Pension, profit-sharing, etc., plans · 18 Employee benefit programs · 19 Energy efficient commercial buildings deduction · 20 Other deductions; Schedule K: 4 Interest income · 12a Cash contributions · 16c Nondeductible expenses · 16d Distributions.
  - **Form 1120 2025** (source `irs.gov/pub/irs-pdf/f1120.pdf`, instructions `irs.gov/instructions/i1120`): 1a Gross receipts or sales · 1b Returns and allowances · 2 Cost of goods sold · 5 Interest · 10 Other income · 12 Compensation of officers · 13 Salaries and wages · 14 Repairs and maintenance · 15 Bad debts · 16 Rents · 17 Taxes and licenses · 18 Interest · 19 Charitable contributions · 20 Depreciation · 21 Depletion · 22 Advertising · 23 Pension, profit-sharing, etc., plans · 24 Employee benefit programs · 25 Energy efficient commercial buildings deduction · 26 Other deductions; Schedule M-1: 2 Federal income tax per books · 5c Travel and entertainment (expenses on books not deducted).
  - Every form also has `notOnForm` lines: `balanceSheet` ("Balance sheet — not on the income statement"), `ownerEquity` ("Owner contributions and draws — not a deduction"), `nonDeductible` ("Not deductible"), `review` ("Not mapped — review").
- **Suggestions** (`suggest`, by Plan 3 `TaxCategory`), per form:
  - Schedule C: grossReceipts→1, returnsAllowances→2, costOfGoods→4, otherIncome→6, interestIncome→6 (note "Interest on business accounts may belong on Schedule B; ask your tax professional"), advertising→8, carTruck→9, commissions→10, contractLabor→11, depreciation→13, employeeBenefits→14, insurance→15, interestMortgage→16a, interestOther→16b (2025) / 16c (2026), legalProfessional→17, officeExpense→18, retirementPlans→19, rentEquipment→20a, rentProperty→20b, repairs→21, supplies→22, taxesLicenses→23, travel→24a, meals→24b, utilities→25, wages→26, otherExpenses→27b, badDebts→27b, officerCompensation→ownerEquity, guaranteedPayments→ownerEquity, charitable→notOnForm (note "Not a Schedule C deduction; ask your tax professional"), nonDeductible→nonDeductible, incomeTaxes→nonDeductible, ownerEquity→ownerEquity, balanceSheet→balanceSheet.
  - 1065: income lines as printed; wages→9; guaranteedPayments→10; repairs→11; badDebts→12; rentEquipment/rentProperty→13; taxesLicenses→14; interestMortgage/interestOther→15; depreciation→16a; retirementPlans→18; employeeBenefits→19; interestIncome→K5; charitable→K13a; ownerEquity→K19a; nonDeductible→K18c; meals→21 with `deductiblePct 50` and the non-deductible half to K18c; every other expense category→21.
  - 1120-S: officerCompensation→7; wages→8; repairs→9; badDebts→10; rent→11; taxesLicenses→12; interest→13; depreciation→14; advertising→16; retirementPlans→17; employeeBenefits→18; interestIncome→K4; charitable→K12a; ownerEquity→K16d; nonDeductible→K16c; meals→20 (50%, non-deductible half to K16c); others→20.
  - 1120: interestIncome→5; officerCompensation→12; wages→13; repairs→14; badDebts→15; rent→16; taxesLicenses→17; interest→18; charitable→19; depreciation→20; advertising→22; retirementPlans→23; employeeBenefits→24; incomeTaxes→M-1 2; meals→26 (50%, non-deductible half to M-1 5c); nonDeductible→M-1 5c; others→26.
  - For entity forms the meals 50% rule's source is the form's own instructions (verify the "Travel, meals, and entertainment" passage of i1065/i1120s/i1120 (2025) during implementation and cite the section heading); until verified, the rule cites Pub 463 (2025) `irs.gov/publications/p463`.
- **Mappings** (table `ledger_tax_lines`: company_id, ledger_id, form, tax_year null = every year, line_key, source `suggested|user`, updated_at; pk company+ledger+form+coalesce(tax_year,0)):
  - `effectiveLine(db, companyId, ledgerId, form, taxYear): Promise<{ line: TaxLine; source: 'user'|'suggested'|'default' }>`: a user row for that year, else a user row for every year **whose line key exists in that year's catalog**, else the suggestion from `tax_category`, else `review`. A line key missing from the year's catalog (e.g. `sc.16b` meaning "Other" carried into 2026) is never used; suggestions are keyed by category, so they move to 16c.
  - `setLedgerTaxLine(db, companyId, input: { ledgerId; form; taxYear: number | null; lineKey: string | null /* null = back to suggestion */ }, actor)`: `UNKNOWN_TAX_LINE` when the key isn't in that year's catalog (or, for `null` year, in the latest); audit `tax.map`.
  - `listTaxMapping(db, companyId, { form, taxYear }): Promise<{ basedOnYear; exact; disclaimer; ledgers: { ledgerId; code; name; type; taxCategory; line: TaxLine; source; activityCents: Cents /* in the year */ }[] }>` (P&L ledgers, plus equity/balance-sheet ledgers with activity).
- Routes: `GET /tax/catalog?form&year`, `GET /tax/mapping?form&year`, `PUT /tax/mapping` body `{ ledgerId, form, taxYear, lineKey }`.

- [ ] **Step 1: Write failing tests:**
  - `catalogs carry sources and unique keys` (every line has a key; every catalog a form and instructions URL).
  - `interest moves from 16b (2025) to 16c (2026)`: a ledger with `interestOther` → 2025 `16b Interest: Other`, 2026 `16c Other`; a user mapping to `sc.16b` saved for every year → 2025 uses it, 2026 ignores it and shows the suggestion 16c.
  - `a missing year falls back with a visible label`: 1120-S 2026 → `basedOnYear 2025, exact false`; 1065 2019 → `TAX_YEAR_UNSUPPORTED`.
  - `starter chart maps with no reviews needed` for Schedule C 2026 except ledgers with activity in `notOnForm`/`review` (the uncategorized ledgers map to `review`).
  - `user mapping wins and is audited`; unknown key → `UNKNOWN_TAX_LINE`.
  - **1120-S first:** `starter chart maps cleanly to 1120-S 2026 (based on 2025)`: Officers' Salaries → 7, Salaries and Wages → 8, Rent → 11, Payroll Taxes → 12, Interest Paid → 13, Depreciation → 14, Advertising → 16, Retirement → 17, Benefits → 18, Meals → 20 at 50% with the non-deductible half on K16c, Charitable → K12a, Interest Income → K4, Owner Draws/Distributions → K16d, every other expense → 20; nothing with activity maps to `review` except the uncategorized ledgers.
  - Server: `GET /tax/mapping` returns the disclaimer text verbatim; mirror `PUT` → 409.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): IRS form-line catalog by tax year and editable ledger mappings`.

### Task 2: Tax summary report

**Files:** Create `packages/books-core/src/tax/{summary,csv}.ts`; extend `routes/tax.ts`. Tests: `test/tax-summary.test.ts`.

**Interfaces:**
- `taxSummary(db, companyId, { taxYear: number; form?: TaxForm }): Promise<TaxSummary>`: `form` defaults to the business profile's `taxClassification`; `unknown`/missing → `NO_TAX_CLASSIFICATION` (409; the UI links to Settings).
  ```
  TaxSummary = { form; formName; taxYear; basedOnYear; exact; disclaimer; period: { from: 'YYYY-01-01'; to: 'YYYY-12-31' };
    sections: { section: LineSection; lines: { key; line; label; amountCents; deductibleCents: Cents | null; deductiblePct: number | null;
      rule: { text; source } | null; note: string | null; ledgers: { ledgerId; code; name; amountCents }[] }[] }[];
    totals: { incomeCents; deductionsCents; deductibleDeductionsCents };
    unmapped: { ledgerId; name; amountCents }[]; uncategorizedCents: Cents }
  ```
  - Amounts are natural-side activity for the calendar year (`ledgerActivity`), cash basis, the same numbers as the P&L; contra-revenue reduces income; `deductibleCents = amount × pct / 100` (bigint, truncated toward zero, the remainder shown on the non-deductible line for entity forms).
  - Drill-down reuses `listLineEntries` with the line's ledger ids (route `GET /tax/summary/lines?form&year&key` → the ledger ids; the UI calls `/line-entries` per ledger).
- `taxSummaryCsv(summary): string`: columns `Form,Tax year,Line,Label,Amount,Deductible amount,Deductible %,Rule,Rule source,Ledgers`, decimals as `1234.50`, a first row with the disclaimer and a "Based on the <year> form" row when not exact.
- Route `GET /tax/summary?year&form` (JSON) and `GET /tax/summary.csv?year&form` (`text/csv`, `Content-Disposition` filename `tax-summary-<form>-<year>.csv`).

- [ ] **Step 1: Write failing tests** (a starter company with posted 2026 entries: Sales 10,000.00; Meals 400.00; Contractors 2,500.00; Software 300.00; one uncategorized 50.00):
  - **1120-S 2026 (based on 2025), the primary case:** 1a = 10,000.00; 20 Other deductions = 200.00 (meals, deductible) + 2,500.00 (contractors) + 300.00 (software) with each ledger listed; K16c Nondeductible expenses = 200.00 (meals) with the rule; `exact false` and "Based on the 2025 form"; officer compensation on 7 and distributions on K16d when posted; `totals` exclude K items from deductions.
  - Schedule C 2026: line 1 = 10,000.00; 24b amount 400.00, deductible 200.00, `deductiblePct 50`, the rule source URL; 11 = 2,500.00; 27b = 300.00 (+ 50.00 under `review`, and `uncategorizedCents 5000n`).
  - 1065 2026 (based on 2025): meals on 21 deductible 200.00 and K18c non-deductible 200.00; `exact false`.
  - `totals.incomeCents − totals.deductionsCents` equals the P&L net income for 2026.
  - `NO_TAX_CLASSIFICATION` without a classification.
  - CSV: header row, disclaimer row, the 24b row `24b,Deductible meals,400.00,200.00,50,...`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): tax summary by form line with deductible amounts and CSV`.

### Task 3: Taxes screens: Tax summary and Tax mapping

**Files:** Create `packages/books-ui/src/screens/taxes/{TaxSummaryScreen,TaxMappingScreen,TaxYearPicker,Disclaimer}.tsx`. Modify `nav.ts` (group "Taxes": Tax summary `/taxes/summary`, Tax mapping `/taxes/mapping`, 1099 contractors `/taxes/1099`, Year end `/taxes/year-end`), `routes.tsx`, UI api files, contract. Tests: `packages/books-ui/test/taxes.test.tsx`.

**Interfaces:**
- `TaxYearPicker`: years from books start to the current year; default = last year until April 15 of the current year, then the current year (string math on `localToday`).
- `TaxSummaryScreen`: `h1` "Tax summary"; form name and year ("Schedule C (Form 1040), 2026"); the `Disclaimer` banner (role `note`); "Based on the 2025 form" when not exact; sections as tables (Line, Label, Amount, Deductible, Rule); a meals row shows "400.00 · deductible 200.00 (50%)" with the rule text and a link to the IRS source; clicking an amount opens `DrillDrawer` (Plan 2) over the line's ledgers; "Export CSV" downloads `/tax/summary.csv`; an "Unmapped" table with links to Tax mapping; "No tax classification" empty state linking to Settings → Business details.
- `TaxMappingScreen`: table of ledgers (Code, Name, Activity this year, Tax line select grouped by section, Source text "Suggested"/"You chose"); a "This year only / Every year" choice per change; the disclaimer.

- [ ] **Step 1: Write failing tests** (stubbed API): the disclaimer renders verbatim on both screens; "Based on the 2025 form" appears when `exact false`; the meals row shows full and deductible amounts and the rule link; clicking an amount requests `/line-entries` for that line's ledger; changing a mapping sends `{ ledgerId, form, taxYear, lineKey }` with `taxYear null` for "Every year"; the picker defaults to the previous year on 2027-03-01 and the current year on 2027-04-16.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): tax summary and tax mapping screens`.

### Task 4: Payees and 1099 contractor tracking

**Files:** Create `packages/books-core/src/tax/{payees,tin,contractors,thresholds}.ts`, migration `payees`, `apps/books-local/server/routes/payees.ts`. Tests: `test/payees.test.ts`, `test/contractors.test.ts`, `apps/books-local/server/test/payees.test.ts`.

**Interfaces:**
- Tables: `payees` (id, company_id, name, is_1099 bool, entity_type `individual|soleProprietor|partnership|llc|corporation|sCorporation|other|null`, legal_services bool, tin_type `ssn|ein|null`, tin text null /* full, `NNN-NN-NNNN` or `NN-NNNNNNN` */, w9_received_on date null, address_* fields, email, archived, created_at); `payee_aliases` (company_id, payee_id, alias_key unique per company).
- `payeeKey(text: string): string` = the first three tokens of `normalizeDescription` (Plan 3).
- `listPayeeCandidates(db, companyId, { taxYear }): Promise<{ aliasKey; sampleDescription; payments: number; totalCents }[]>`: money-out bank entries in the year grouped by `payeeKey(counterparty ?? description)`, not yet aliased, sorted by total desc (so the owner can spot contractors).
- `savePayee(db, companyId, input: { id?; name; is1099; entityType; legalServices; tinType; tin?: string | null; w9ReceivedOn?; address…; aliasKeys: string[] }, actor): Promise<PayeeView>`: TIN normalized (`/^\d{3}-?\d{2}-?\d{4}$/` for SSN, `/^\d{2}-?\d{7}$/` for EIN; `INVALID_TIN` names the format, never echoes the input); `tin` undefined leaves it, `null` clears it; audit `payee.save` with `tin` masked (`maskTin`); a failed insert is rethrown without parameters (same pattern as `saveRow` in `business-profile.ts`).
- `maskTin(tin, type): string` (`•••-••-1234` / `••-•••1234`). `PayeeView` carries `tinMasked`, never `tin`. `revealTin(db, companyId, payeeId, actor): Promise<{ tin: string }>` (route `POST /payees/:id/reveal-tin`), audited `payee.reveal_tin` without the value.
- **Thresholds** (`thresholds.ts`): `necThresholdCents(taxYear): { cents: Cents; source: string; note: string | null }`: ≤ 2025 → `60000n` ("$600 for payments made before 2026"); 2026 → `200000n` ("$2,000 for payments made after Dec 31, 2025", source `irs.gov/instructions/i1099mec` Rev. 12/2026 and the IRS Form 1099-NEC FAQ); ≥ 2027 → `200000n` with note "May be adjusted for inflation from 2027; check the IRS instructions for <year>".
- **Totals** (`contractors.ts`): `contractorSummary(db, companyId, { taxYear }): Promise<ContractorSummary>`:
  ```
  ContractorSummary = { taxYear; thresholdCents; thresholdNote; dueDate: '<taxYear+1>-01-31'; dueSource; rows: {
      payeeId; name; entityType; tinMasked: string | null; w9ReceivedOn: string | null;
      reportableCents: Cents; excludedCents: Cents; exclusions: { reason: 'cardPayment'|'paymentApp'|'transfer'|'refund'; cents: Cents }[];
      needs1099: boolean; missing: ('tin'|'w9'|'address'|'entityType')[]; exemptReason: 'corporation'|null }[] }
  ```
  - Payments = money-out bank lines of entries whose bank transaction's alias key maps to the payee, dated in the tax year, whose category is an expense or COGS ledger.
  - **Excluded:** payments from a card-class source account, or whose Mercury `method_kind` is a card kind (`debitCard*`, `creditCard*`) → `cardPayment`; descriptions matching the payment-network list `PAYPAL`, `VENMO`, `CASH APP`, `STRIPE` → `paymentApp` (Zelle is deliberately not on the list: it is a bank transfer, not a card or third-party network settlement) (rule: "Payments made with a credit card or payment card and certain other types of payments, including third party network transactions … are not subject to reporting on Form 1099-NEC/MISC", source `irs.gov/instructions/i1099mec`); clearing/transfer lines → `transfer`; money-in from the payee nets as `refund`.
  - `needs1099 = is1099 && reportable ≥ threshold && exemptReason === null`; corporations (`corporation`, `sCorporation`) are exempt unless `legalServices` (attorneys' fees stay reportable).
  - `missing` lists what blocks filing: TIN, W-9 date, address, entity type.
- Routes: `GET /payees`, `POST /payees`, `PUT /payees/:id`, `POST /payees/:id/reveal-tin`, `GET /payees/candidates?year`, `GET /contractors?year`.

- [ ] **Step 1: Write failing tests:**
  - `threshold follows the payment year`: a contractor paid $1,500.00 by ACH in 2025 → `needs1099 true`; $1,500.00 in 2026 → false; $2,000.00 in 2026 → true.
  - `card payments are excluded with a reason`: $2,500.00 to "Ada Contracting" from checking + $800.00 from a card account → reportable 2,500.00, excluded 800.00 `cardPayment`; a PayPal payment → `paymentApp`.
  - `corporations are exempt unless legal services`: `corporation` → `exemptReason 'corporation'`; with `legalServices` → reportable.
  - `missing items are listed`: no TIN, no W-9 → `missing ['tin','w9']`.
  - `tins never leak`: save TIN `000-00-1234` → `PayeeView.tinMasked '•••-••-1234'`; the audit row, a dump of `audit_log`, and an `INVALID_TIN` error message contain no full TIN; `revealTin` returns it and audits without it.
  - `candidates group by payee key and drop aliased ones`.
  - Server: `GET /contractors?year=2026` returns `dueDate '2027-01-31'`; `GET /payees` has no `tin` field.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(core): payees and 1099 contractor totals with year thresholds and card exclusions`.

### Task 5: 1099 contractors screen

**Files:** Create `packages/books-ui/src/screens/taxes/{ContractorsScreen,PayeePanel,PayeeCandidates,MaskedTin}.tsx`. Modify routes, UI api files, contract. Tests: `packages/books-ui/test/contractors.test.tsx`.

**Interfaces:**
- `h1` "1099 contractors"; year picker; a header line "File Form 1099-NEC and send copies by Jan 31, 2027 for payments of $2,000 or more in 2026" built from `dueDate` and `thresholdCents` with the source link; table Name, Entity type, TIN (masked), W-9, Reportable, Excluded (with reasons as text), Status ("Needs a 1099", "Below threshold", "Exempt: corporation", "Missing: TIN, W-9").
- "Find contractors" opens `PayeeCandidates` (payee keys with totals) → "Mark as contractor" creates a payee with that alias.
- `PayeePanel` (side panel): fields from `savePayee`; the TIN input is a password-style field that is empty when editing ("Leave blank to keep ••-•••1234"); "Show TIN" calls the reveal route and hides again on close; aliases list.

- [ ] **Step 1: Write failing tests:** the header sentence renders from stubbed data; statuses are text; "Show TIN" calls reveal and the full TIN disappears from the DOM when the panel closes; saving with a blank TIN omits `tin` from the body; marking a candidate posts `{ name, is1099: true, aliasKeys: [key] }`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat(ui): 1099 contractors screen with masked TINs`.

### Task 6: Year-end checklist

**Files:** Create `packages/books-core/src/tax/year-end.ts`, `packages/books-ui/src/screens/taxes/YearEndScreen.tsx`; extend `routes/tax.ts`. Tests: `test/year-end.test.ts`, `packages/books-ui/test/year-end.test.tsx`.

**Interfaces:**
- `yearEndChecklist(db, companyId, { taxYear }): Promise<{ taxYear; ready: boolean; items: YearEndItem[] }>`, `YearEndItem = { key; label; ok: boolean; count: number | null; amountCents: Cents | null; detail: string; link: string /* app route */ }`, items in order:
  1. `reviewed` "All transactions reviewed": unreviewed bank-feed entries dated in the year (link `/transactions?review=unreviewed&from&to`).
  2. `uncategorized` "No uncategorized balance": uncategorized ledgers' activity in the year ≠ 0.
  3. `clearing` "Transfers clear to zero": clearing ledgers' balance at Dec 31 (same SQL as `CLEARING_LEDGER_SQL`).
  4. `contractors` "1099 contractors complete": rows with `needs1099` and non-empty `missing`, plus unaliased candidates above the threshold (as a count, not a blocker).
  5. `business` "Business details complete": legal name, tax classification (not `unknown`), EIN (required unless `schedule_c`), address street/city/state/ZIP.
  6. `closed` "Books closed through Dec 31": `closeDate ≥ <year>-12-31`.
  7. `mapped` "Every account with activity has a tax line": no `review` mappings with activity.
  `ready` = every item `ok`. The close checklist (Plan 2) is reused for items 1–3 where it already computes them.
- `YearEndScreen`: `h1` "Year end <year>"; items with ✓/✗ text, counts/amounts, and links; when `ready`, "Download CPA package" (Task 7) is the primary action; otherwise the package is still downloadable, labelled "Download anyway (not ready)".

- [ ] **Step 1: Write failing tests:** on a starter company with 2026 activity: unreviewed rows → item 1 ✗ with the count; review them → ✓; close through 2026-12-31 → item 6 ✓; a schedule_c profile without EIN passes item 5, an `s_corp_1120s` one fails it; UI renders ✗ with link targets and the "not ready" label.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: year-end checklist`.

### Task 7: Prior-period corrections report and the CPA package

**Files:** Create `packages/books-core/src/tax/{corrections-report,package}.ts`, `apps/books-local/server/routes/cpa-package.ts`, `packages/books-ui/src/screens/reports/PriorPeriodCorrectionsScreen.tsx`, `screens/taxes/PackageDialog.tsx`. Modify `nav.ts` (Reports → "Prior-period corrections"). Add `fflate`. Tests: `test/corrections-report.test.ts`, `test/cpa-package.test.ts`, `apps/books-local/server/test/cpa-package.test.ts`, `packages/books-ui/test/package-dialog.test.tsx`.

**Interfaces:**
- `listPriorPeriodCorrections(db, companyId, { from?: string; to?: string }): Promise<{ entryId; date; originalEntryId: string | null; originalDate: string | null; originalDescription: string | null; note: string; lines: { ledgerName; amountCents }[]; heldImportRow: boolean }[]>` (base spec §13; includes Plan 3's held-row corrections, which have no original entry). Screen: table with links to both entries; CSV export.
- `buildCpaPackage(db, files: FileStore, companyId, opts: { taxYear: number; includeReceipts: boolean }, actor): Promise<{ fileName: string; bytes: Uint8Array }>`, zip (`fflate.zipSync`, fixed mtimes so the bytes are stable for a given input) named `<business-slug>-<year>-cpa-package.zip`, containing:
  - `README.txt`: business name, form, tax year, generated date (`localToday`), the disclaimer, the year-end checklist with ✓/✗, the list of files and what each is, "Amounts are cash basis, in US dollars", and whether tax IDs are masked;
  - `business-details.txt` (EIN always masked);
  - `reports/profit-and-loss-<year>.csv`, `reports/balance-sheet-<year>-12-31.csv`, `reports/trial-balance-<year>-12-31.csv` (monthly columns for P&L; `tax/csv.ts` writers matching books-ui's CSV format: decimals `-1234.50`);
  - `tax/tax-summary-<form>-<year>.csv` (Task 2);
  - `ledger/general-ledger-<year>.csv` (every line in the year: date, entry id, description, account code, account, debit, credit, memo, counterparty);
  - `1099/contractors-<year>.csv` (name, entity type, TIN always masked, W-9 date, address, reportable, excluded, status);
  - `corrections/prior-period-corrections.csv`;
  - with `includeReceipts`: `receipts/<YYYY-MM-DD>_<merchant-slug>_<amount>.<ext>` for every receipt attached to an entry dated in the year, plus `receipts/index.csv` (file, entry date, description, amount, account).
  - Audit `cpa_package.download` with `{ taxYear, includeReceipts, fileCount }` (never a value).
- Route `GET /cpa-package?year&includeReceipts` (an `includeTaxIds` parameter is rejected with 400) → `application/zip` with `Content-Disposition: attachment`. Works for the mirror (read-only data) and the Demo business.
- `PackageDialog` (from Year end and Tax summary): the checkbox "Include receipts" (default on), the line "Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.", then Download.

- [ ] **Step 1: Write failing tests:**
  - `corrections report lists corrections with their originals` (a Plan 2-style correction and a Plan 3 held-row correction).
  - `package contains the promised files` (unzip with `fflate.unzipSync`): exact file list for a Demo business for its last full year; README mentions the disclaimer and the checklist; P&L CSV net income equals `incomeStatement`.
  - `tax ids are always masked`: with a payee TIN `000-00-1234` and EIN `00-0000123`, no file in the zip contains either full value (the masked `•••-••-1234` and `••-•••0123` appear); `?includeTaxIds=true` → 400; the audit row holds no value.
  - `receipts are included on request`, named by date/merchant/amount; excluded when off.
  - `package bytes are stable` for the same data and day.
  - Server: content type `application/zip`; the filename slug; mirror allowed.
  - UI: the masked-tax-ID line is shown; there is no tax-ID option; Download requests `?year&includeReceipts`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: prior-period corrections report and the CPA package`.

### Task 8: Estimated tax dates on Home

**Files:** Create `packages/books-core/src/tax/estimated.ts`, `packages/books-ui/src/screens/home/EstimatedTaxCard.tsx`; extend `routes/tax.ts`; modify `HomeScreen.tsx`. Tests: `test/estimated.test.ts`, `packages/books-ui/test/estimated-card.test.tsx`.

**Interfaces:**
- `estimatedTaxDates(classification: TaxClassification, taxYear: number): { who: 'owners'|'corporation'; dates: { period: string; due: string; status: 'published'|'computed' }[]; source: string; note: string }`:
  - `schedule_c`, `partnership_1065`, `s_corp_1120s` → `who 'owners'` (the owners pay personally with Form 1040-ES): **2026 published** (`irs.gov/pub/irs-pdf/f1040es.pdf`, 2026 Form 1040-ES): Apr 15, 2026 (Jan 1–Mar 31); Jun 15, 2026 (Apr 1–May 31); Sep 15, 2026 (Jun 1–Aug 31); Jan 15, 2027 (Sep 1–Dec 31). Note for partnerships and S corporations: "The business itself usually doesn't pay estimated income tax; its owners do, on their own returns."
  - `c_corp_1120` → `who 'corporation'`: the 15th of the 4th, 6th, 9th and 12th months (source `irs.gov/instructions/i1120` (2025), "Estimated Tax Payments"); for 2026: Apr 15, Jun 15, Sep 15, Dec 15, 2026.
  - Other years: computed from the same rule and moved to the next business day past Saturdays, Sundays and the legal holidays that can land on these dates (Martin Luther King Jr. Day, the third Monday of January; DC Emancipation Day, April 16, observed on the Friday before when it falls on a Saturday and the Monday after when it falls on a Sunday), `status 'computed'`, note "Computed from the IRS rule; check irs.gov for <year>." (IRS rule for the weekend/holiday move: `irs.gov/businesses/small-businesses-self-employed/estimated-taxes`.)
  - `unknown` → `who 'owners'` with the 1040-ES dates and the note "Set your tax classification in Settings for dates that fit your business."
- `EstimatedTaxCard` (Home): title "Estimated tax dates"; the four dates with the next upcoming one emphasised as text ("Next: Jan 15, 2027"); the note; "These are IRS due dates only. Maslow Books doesn't calculate tax." and the source link. Route `GET /tax/estimated?year`.

- [ ] **Step 1: Write failing tests:** 2026 schedule_c → the four published dates; 2026 c_corp_1120 → Dec 15, 2026 as the fourth; 2027 schedule_c → computed dates with `status 'computed'` (Jan 15, 2028 is a Saturday and Monday Jan 17, 2028 is Martin Luther King Jr. Day → Jan 18, 2028); the card marks the next date after a fixed `today` and always shows the "doesn't calculate tax" text.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, typecheck and lint pass.
- [ ] **Step 5:** Commit `feat: estimated tax due dates on Home`.

### Task 9: End-to-end: tax-ready year

**Files:** Create `apps/books-local/e2e/taxes.spec.ts`. Modify `README.md`.

- [ ] **Step 1: Write the e2e spec** (empty data dir → Demo business, whose profile is `s_corp_1120s`, matching the owner):
  1. Taxes → Tax summary for the demo's last full year shows "Form 1120-S" and "Based on the 2025 form"; the disclaimer is visible; the Meals entry under line 20 shows the full and deductible amounts with the IRS link and K16c shows the non-deductible half; clicking line 20 opens the drill drawer.
  2. Tax mapping: move "Software and Subscriptions" to line 9 "Repairs and maintenance" for this year only (a mechanics check, not advice) → line 9 grows and line 20 shrinks by that amount.
  3. 1099 contractors: Find contractors → mark "Ada Contracting" → the row says "Missing: TIN, W-9"; add a TIN and W-9 date → "Needs a 1099"; the TIN shows masked; Show TIN reveals it.
  4. Year end: items show ✗ where expected; Download CPA package with defaults → the downloaded zip (Playwright `download`) contains `README.txt` and `tax/tax-summary-s_corp_1120s-<year>.csv`, and no file contains the full TIN.
  5. Home shows "Estimated tax dates" with "Maslow Books doesn't calculate tax".
- [ ] **Step 2:** `npm run e2e` → all pass.
- [ ] **Step 3:** README "Tax-ready books": the disclaimer, how mappings are suggested and edited, 1099 rules and sources, the CPA package contents (tax IDs always masked), and that 2026 entity-form lines are based on 2025 forms until the IRS publishes 2026 (re-verify then).
- [ ] **Step 4:** Full suite green: `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`.
- [ ] **Step 5:** Commit `test(local): tax-ready year end to end; document it`.

---

## Done when
- `npm test`, `npm run typecheck`, `npm run lint` and `npm run e2e` pass.
- The controller opens the Tax summary for 2026 on a **copy** of the owner's data with the owner's classification set, and spot-checks three lines against the P&L.
- When the IRS publishes final 2026 Forms 1065, 1120-S and 1120 (and the 2026 Schedule C instructions), a follow-up adds those catalogs; until then the app labels them "Based on the 2025 form".
