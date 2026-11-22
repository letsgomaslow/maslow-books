import type { TaxCategory } from "./tax-categories.ts";

type LedgerType = "asset" | "liability" | "equity" | "revenue" | "expense";

/** One ledger of the starter chart a new business gets (codes and names from Mercury Books' template). */
export interface StarterLedger {
  sortCode: string;
  name: string;
  type: LedgerType;
  /** The report section: balance-sheet and P&L sections group by it. */
  subType: string;
  normalSide: "debit" | "credit";
  parentCode?: string;
  requiredPurpose?: string;
  isRequired?: boolean;
  reportCashFlow?: boolean;
  taxCategory: TaxCategory;
}

type Row = [sortCode: string, name: string, taxCategory: TaxCategory, extra?: Partial<StarterLedger>];

const NATURAL_SIDE: Record<LedgerType, "debit" | "credit"> = {
  asset: "debit",
  expense: "debit",
  liability: "credit",
  equity: "credit",
  revenue: "credit",
};

/** Rows of one report section; `extra` overrides (the contra side, a system purpose). */
function section(type: LedgerType, subType: string, rows: Row[]): StarterLedger[] {
  return rows.map(([sortCode, name, taxCategory, extra]) => ({
    sortCode,
    name,
    type,
    subType,
    normalSide: NATURAL_SIDE[type],
    taxCategory,
    ...extra,
  }));
}

const DEBIT = { normalSide: "debit" } as const;
const CREDIT = { normalSide: "credit" } as const;
const system = (requiredPurpose: string): Partial<StarterLedger> => ({ requiredPurpose, isRequired: true });

/**
 * The starter chart of accounts (61 ledgers), including the system ledgers every company needs: opening balances,
 * retained and current-year earnings, uncategorized in/out, and the two transfer clearing ledgers. Bank and card
 * ledgers are not here: each source account adds its own (4-digit codes under 10000 / 21000 / 27050).
 */
export const STARTER_CHART: readonly StarterLedger[] = [
  ...section("asset", "currentAssets", [
    ["10000", "Cash and Cash Equivalents", "balanceSheet", { reportCashFlow: true }],
    ["13000", "Prepaid Expenses", "balanceSheet"],
    ["15000", "Other Current Assets", "balanceSheet"],
  ]),
  ...section("asset", "nonCurrentAssets", [
    ["16630", "Fixed Assets", "balanceSheet"],
    ["16645", "Accumulated Depreciation", "balanceSheet", CREDIT],
    ["16900", "Security Deposits", "balanceSheet"],
  ]),
  ...section("asset", "transfersBetweenAccounts", [
    ["19000", "Transfers Between Accounts", "balanceSheet", system("accountTransfers")],
    ["19300", "Credit Card Payments in Transit", "balanceSheet", system("cardPaymentsInTransit")],
  ]),
  ...section("liability", "currentLiabilities", [
    ["21000", "Credit Cards Payable", "balanceSheet"],
    ["24200", "Sales Taxes Payable", "balanceSheet"],
    ["24500", "Short Term Debt", "balanceSheet"],
    ["24900", "Other Current Liabilities", "balanceSheet"],
  ]),
  ...section("liability", "nonCurrentLiabilities", [
    ["27000", "Loans From Shareholders", "balanceSheet"],
    ["27050", "Long Term Debt", "balanceSheet"],
  ]),
  ...section("equity", "equity", [
    ["32200", "Owner, Partner, or Member Contributions", "ownerEquity"],
    ["32300", "Owner, Partner, or Member Draws", "ownerEquity", DEBIT],
    ["37000", "Dividends and Distributions Paid", "ownerEquity", DEBIT],
  ]),
  ...section("equity", "retainedEarnings", [
    ["80100", "Opening Balance Retained Earnings", "balanceSheet", system("openingBalances")],
    ["80200", "Retained Earnings", "balanceSheet", system("retainedEarnings")],
    ["80300", "Current Year Earnings", "balanceSheet", system("currentYearEarnings")],
  ]),
  ...section("revenue", "operatingRevenues", [
    ["41000", "Sales Revenue", "grossReceipts"],
    ["41200", "Services Revenue", "grossReceipts"],
    ["41250", "Services Revenue: Refunds", "returnsAllowances", DEBIT],
    ["41300", "Product Revenue", "grossReceipts"],
    ["41900", "Other Revenue", "otherIncome"],
  ]),
  ...section("revenue", "otherIncome", [
    ["43100", "Interest Income", "interestIncome"],
    ["43500", "Other Income", "otherIncome"],
    ["43520", "Credit Card Rewards and Cashback", "otherIncome"],
    ["43600", "Uncategorized Cash Inflow", "otherIncome", system("uncatInflow")],
  ]),
  ...section("expense", "costOfGoodsSold", [
    ["51000", "Cost of Revenue", "costOfGoods"],
    ["51400", "Payment Processing Fees", "costOfGoods"],
  ]),
  ...section("expense", "operatingExpenses", [
    ["53010", "Salaries and Wages", "wages"],
    ["53100", "Officers' Salaries", "officerCompensation"],
    ["53150", "Guaranteed Payments to Partners", "guaranteedPayments"],
    ["53180", "Contractors and Consultants", "contractLabor"],
    ["53200", "Benefits Expense", "employeeBenefits"],
    ["53300", "Retirement Plan Contributions", "retirementPlans"],
    ["53400", "Payroll Taxes", "taxesLicenses"],
    ["53810", "Advertising", "advertising"],
    ["53910", "Rent", "rentProperty"],
    ["53930", "Utilities, Phone, and Internet", "utilities"],
    ["53950", "Repairs and Maintenance", "repairs"],
    ["54020", "Software and Subscriptions", "otherExpenses"],
    ["54040", "Computers and Hardware", "supplies"],
    ["54820", "Business Insurance", "insurance"],
    ["55020", "Legal", "legalProfessional"],
    ["55040", "Accounting, Tax, and Audit", "legalProfessional"],
    ["55390", "Gas and Auto", "carTruck"],
    ["55400", "Travel", "travel"],
    ["55500", "Meals", "meals"],
    ["55600", "Entertainment", "nonDeductible"],
    ["55620", "Office Supplies", "officeExpense"],
    ["55660", "Shipping and Postage", "otherExpenses"],
    ["55680", "Bank Fees", "otherExpenses"],
    ["55820", "Dues, Licenses, and Registrations", "taxesLicenses"],
    ["55930", "Charitable Contributions", "charitable"],
    ["56000", "Penalties and Settlements", "nonDeductible"],
    ["56200", "Depreciation", "depreciation"],
  ]),
  ...section("expense", "otherExpenses", [
    ["59000", "Interest Paid", "interestOther"],
    ["59900", "Uncategorized Cash Outflow", "otherExpenses", system("uncatOutflow")],
    ["60100", "Income Taxes", "incomeTaxes"],
  ]),
];
