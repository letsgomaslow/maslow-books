# Mercury Books report shapes (observed in the real export; labels/structure only, no amounts)

All three reports share `columns: [{ label, startDate, endDate, isPartial }]` — monthly labels look like `"2026-01"`;
the current month is the last column with `isPartial: true` and `endDate` = the export date (e.g. `2026-11-21`).
Amounts are JSON numbers in dollars (≤ 2 decimals), arrays aligned with `columns`.

## Row object (balance sheet and P&L)
`{ name, type?, subType?, sortCode?, ledgerId?, debitCredit, rowKind: 'summary'|'ledger'|'computed', amounts: number[], totalAmounts: number[], children?: Row[] }`
- `ledger` rows carry `ledgerId`, `sortCode`, `subType`; `amounts` = that ledger's own figure, `totalAmounts` = own + all descendant ledgers.
- `summary` rows group by type/subType; their `amounts` and `totalAmounts` (both present).
- `computed` rows have no `type` (Gross Profit, Total Operating Profit, Net Profit).
- Ledger rows can nest: a ledger row with `children` (e.g. "Fixed Assets" → "Fixed Assets: Computers and Equipment", …;
  "Technology" → "Software and Subscriptions"). Nesting follows ledger parentId.
- Values are on the row's natural side (`debitCredit`).

## Balance sheet top-level rows, in order
1. `Asset` (type asset, debit, summary) → children summaries: `Current Assets`, `Non-Current Assets`, `Transfers Between Accounts`
2. `Liability` (type liability, credit, summary) → `Current Liabilities`, `Non-Current Liabilities`
3. `Equity` (type equity, credit, summary) → `Equity`, `Retained Earnings`
Summaries under each type correspond to the ledger subType (currentAssets → "Current Assets", nonCurrentAssets → "Non-Current Assets",
transfersBetweenAccounts → "Transfers Between Accounts", currentLiabilities → "Current Liabilities", nonCurrentLiabilities → "Non-Current Liabilities",
equity → "Equity", retainedEarnings → "Retained Earnings"). Ledger rows sit under those summaries.
Extra top-level key: `retainedEarnings: { calculatedRetainedEarnings: number[], calculatedCurrentYearEarnings: number[] }`.
Balances are cumulative as of each column's endDate.

## Profit & Loss top-level rows, in order
1. `Operating Revenues` (summary, revenue, credit) — ledgers with subType operatingRevenues
2. `Cost Of Goods Sold` (summary, expense, debit) — subType costOfGoodsSold
3. `Gross Profit` (computed, credit)
4. `Operating Expenses` (summary, expense, debit) — subType operatingExpenses
5. `Total Operating Profit` (computed, credit)
6. `Other Expenses` (summary, expense, debit) — subType otherExpenses
7. `Other Income` (summary, revenue, credit) — subType otherIncome
8. `Net Profit` (computed, credit)
Note: "Other Expenses" comes BEFORE "Other Income". Contra-revenue ledgers (e.g. Chargebacks, Refunds) are revenue-type ledgers with debitCredit 'debit'
listed inside Operating Revenues; their amounts are on their own natural (debit) side.
Activity amounts are per column period (not cumulative).

## Cash flow analysis
Top-level keys: `columns`, `ledgers`, `startingBalances`, `endingBalances`, `startingCashBalances`, `endingCashBalances`.
- `ledgers: [{ ledgerId, name, netCashFlows: number[], totalNetCashFlows: number[], children }]` — one per counter-ledger with cash movement (17 in the real 2026 file).
- `startingBalances` / `endingBalances: [{ ledgerId, name, sortCode, balances: number[], totalBalances: number[], children }]` — one per cash ledger (21 in the real file, incl. parents like Cash and Cash Equivalents and Payment Processor Balances, each bank account).
- `startingCashBalances` / `endingCashBalances` arrays were empty in the real file.

## Learned in Task 6 (real parity, 0 mismatches / 22,593 cells)
- Summary rows: Mercury leaves their own `amounts` at ZERO and puts the group total only in `totalAmounts`.
- Cash flow: opening-balance entries are excluded from flows (still counted in balances).
- Cash flow `ledgers[]`: a counter-ledger with no own flow is dropped and its children take its place.
- Real payment applications: invoice side has no `id`; line side names it `paymentApplicationId`.
