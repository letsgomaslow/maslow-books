/* Starter chart of accounts (~60 ledgers) with tax categories and Form 1120-S lines.
   Codes follow the product's conventions: 10000 Cash, 19000/19300 clearing, 21000 cards,
   27050 long-term debt, 43600/59900 uncategorized, 80100 opening balance equity. */
(() => {
  "use strict";
  const MB = window.MB;

  // [code, name, type, subtype, taxCategory, f1120s line, system?]
  const STARTER = [
    ["10000", "Cash", "asset", "bank-parent", "cash", null, true],
    ["12000", "Accounts Receivable", "asset", "receivable", "receivables", "L-2a", true],
    ["13000", "Prepaid Expenses", "asset", "current", "other-current-assets", "L-6"],
    ["15000", "Computer Equipment", "asset", "fixed", "fixed-assets", "L-10a"],
    ["15900", "Accumulated Depreciation", "asset", "contra", "accumulated-depreciation", "L-10b"],
    ["19000", "Transfers Between Accounts", "asset", "clearing", "clearing", null, true],
    ["19300", "Credit Card Payments in Transit", "asset", "clearing", "clearing", null, true],
    ["20000", "Accounts Payable", "liability", "payable", "payables", "L-16"],
    ["21000", "Credit Cards Payable", "liability", "card-parent", "credit-cards", "L-18", true],
    ["23000", "Payroll Liabilities", "liability", "current", "payroll-liabilities", "L-18"],
    ["24000", "Sales Tax Payable", "liability", "current", "sales-tax", "L-18"],
    ["27050", "Long Term Debt", "liability", "loan-parent", "long-term-debt", "L-20", true],
    ["30000", "Owner's Equity", "equity", "equity", "equity", null],
    ["31000", "Capital Stock", "equity", "equity", "capital-stock", "L-22"],
    ["32000", "Shareholder Contributions", "equity", "equity", "contributions", "L-23"],
    ["33000", "Shareholder Distributions", "equity", "distributions", "distributions", "K-16d"],
    ["39000", "Retained Earnings", "equity", "retained", "retained-earnings", "L-24", true],
    ["40000", "Client Revenue", "income", "operating", "gross-receipts", "1a"],
    ["40100", "Product Sales", "income", "operating", "gross-receipts", "1a"],
    ["40200", "Workshop Revenue", "income", "operating", "gross-receipts", "1a"],
    ["40900", "Refunds and Allowances", "income", "contra", "returns-allowances", "1b"],
    ["42000", "Interest Income", "income", "other", "interest-income", "K-4"],
    ["42500", "Other Income", "income", "other", "other-income", "5"],
    ["43600", "Uncategorized Cash Inflow", "income", "uncategorized", "uncategorized", null, true],
    ["50000", "Cost of Goods Sold", "expense", "cogs", "cogs", "2"],
    ["50100", "Subcontractors (COGS)", "expense", "cogs", "cogs", "2"],
    ["60000", "Advertising and Marketing", "expense", "operating", "advertising", "16"],
    ["60100", "Bank Fees", "expense", "operating", "bank-fees", "19"],
    ["60200", "Contractors", "expense", "operating", "contract-labor", "19"],
    ["60300", "Dues and Subscriptions", "expense", "operating", "dues", "19"],
    ["60400", "Software and Subscriptions", "expense", "operating", "software", "19"],
    ["60500", "Hosting and Cloud", "expense", "operating", "software", "19"],
    ["60600", "Insurance", "expense", "operating", "insurance", "19"],
    ["60700", "Legal and Professional Fees", "expense", "operating", "professional-fees", "19"],
    ["60800", "Meals", "expense", "operating", "meals-50", "19"],
    ["60900", "Office Supplies", "expense", "operating", "office-expense", "19"],
    ["61000", "Rent and Coworking", "expense", "operating", "rent", "11"],
    ["61100", "Repairs and Maintenance", "expense", "operating", "repairs", "9"],
    ["61200", "Taxes and Licenses", "expense", "operating", "taxes-licenses", "12"],
    ["61300", "Travel", "expense", "operating", "travel", "19"],
    ["61400", "Utilities and Internet", "expense", "operating", "utilities", "19"],
    ["61500", "Education and Training", "expense", "operating", "education", "19"],
    ["61600", "Postage and Shipping", "expense", "operating", "postage", "19"],
    ["61700", "Equipment (under $2,500)", "expense", "operating", "small-equipment", "19"],
    ["61800", "Depreciation", "expense", "operating", "depreciation", "14"],
    ["61900", "Charitable Contributions", "expense", "operating", "charitable", "K-12a"],
    ["62000", "Officer Compensation", "expense", "payroll", "officer-comp", "7"],
    ["62100", "Salaries and Wages", "expense", "payroll", "wages", "8"],
    ["62200", "Payroll Taxes", "expense", "payroll", "payroll-taxes", "12"],
    ["62300", "Employee Benefits", "expense", "payroll", "benefits", "18"],
    ["62400", "Retirement Plan", "expense", "payroll", "retirement", "17"],
    ["62500", "Payroll Processing Fees", "expense", "operating", "professional-fees", "19"],
    ["63000", "Interest Expense", "expense", "other", "interest-expense", "13"],
    ["63100", "Penalties (non-deductible)", "expense", "other", "penalties", "K-16c"],
    ["59900", "Uncategorized Cash Outflow", "expense", "uncategorized", "uncategorized", null, true],
    ["80100", "Opening Balance Retained Earnings", "equity", "opening", "opening-balance", null, true],
  ];

  /** Form 1120-S line labels used by Tax summary / Tax mapping. */
  const F1120S = {
    "1a": "Gross receipts or sales", "1b": "Returns and allowances", "2": "Cost of goods sold", "5": "Other income",
    "7": "Compensation of officers", "8": "Salaries and wages", "9": "Repairs and maintenance", "11": "Rents",
    "12": "Taxes and licenses", "13": "Interest", "14": "Depreciation", "16": "Advertising", "17": "Pension, profit-sharing plans",
    "18": "Employee benefit programs", "19": "Other deductions (attach statement)",
    "K-4": "Schedule K line 4 · Interest income", "K-12a": "Schedule K line 12a · Charitable contributions",
    "K-16c": "Schedule K line 16c · Nondeductible expenses", "K-16d": "Schedule K line 16d · Distributions",
    "L-2a": "Schedule L · Trade notes and accounts receivable", "L-6": "Schedule L · Other current assets",
    "L-10a": "Schedule L · Buildings and other depreciable assets", "L-10b": "Schedule L · Less accumulated depreciation",
    "L-16": "Schedule L · Accounts payable", "L-18": "Schedule L · Other current liabilities", "L-20": "Schedule L · Loans from shareholders / long-term debt",
    "L-22": "Schedule L · Capital stock", "L-23": "Schedule L · Additional paid-in capital", "L-24": "Schedule L · Retained earnings",
  };
  const TAX_SECTIONS = [
    ["Income", ["1a", "1b", "2", "5"]],
    ["Deductions", ["7", "8", "9", "11", "12", "13", "14", "16", "17", "18", "19"]],
    ["Schedule K", ["K-4", "K-12a", "K-16c", "K-16d"]],
    ["Balance sheet (Schedule L)", ["L-2a", "L-6", "L-10a", "L-10b", "L-16", "L-18", "L-20", "L-22", "L-23", "L-24"]],
  ];
  const DISCLAIMER = "Suggested mapping, not tax advice. Review it with your tax professional.";

  const LEGAL_STRUCTURES = [
    ["sole_proprietorship", "Sole proprietorship"], ["llc_single_member", "LLC, single member"], ["llc_multi_member", "LLC, multi-member"],
    ["corporation", "Corporation"], ["partnership", "Partnership"], ["other", "Other"],
  ];
  const TAX_CLASSES = [
    ["s_corp_1120s", "S corporation (Form 1120-S)"], ["schedule_c", "Sole proprietor / single-member LLC (Schedule C)"],
    ["partnership_1065", "Partnership (Form 1065)"], ["c_corp_1120", "C corporation (Form 1120)"], ["unknown", "Not sure yet"],
  ];

  MB.chart = { STARTER, F1120S, TAX_SECTIONS, DISCLAIMER, LEGAL_STRUCTURES, TAX_CLASSES };
})();
