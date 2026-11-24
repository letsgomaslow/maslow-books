/**
 * Schedule C (Form 1040), tax year 2025.
 *
 * Sources fetched 2026-11-23:
 * - Form: https://www.irs.gov/pub/irs-prior/f1040sc--2025.pdf — footer "Schedule C (Form 1040) 2025 Created 4/3/25".
 * - Instructions: https://www.irs.gov/pub/irs-pdf/i1040sc.pdf — PDF title "2025 Instructions for Schedule C (Form 1040)"
 *   (created 2026-01-02).
 * - Pub. 334: https://www.irs.gov/pub/irs-pdf/p334.pdf — PDF title "2025 Publication 334" (charitable contributions).
 */
import type { TaxCategory } from "../../chart/tax-categories.ts";
import {
  type FormCatalog,
  line,
  NON_DEDUCTIBLE_KEY,
  NOT_ON_FORM_LINES,
  OWNER_EQUITY_KEY,
  type Suggestion,
  suggestions,
  type TaxLine,
  type TaxRule,
  to,
} from "./types.ts";

export const SC_INSTRUCTIONS_2025 = "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf";
const PUB_334 = "https://www.irs.gov/pub/irs-pdf/p334.pdf";

export const SC_MEALS_RULE: TaxRule = {
  text: "In most cases, you can deduct only 50% of your business meal expenses, including meals incurred while away from home on business.",
  source: SC_INSTRUCTIONS_2025,
  section: "Line 24b — Amount of deduction",
};

const OWNER_PAY_RULE: TaxRule = {
  text: "Do not include salaries and wages deducted elsewhere on your return or amounts paid to yourself.",
  source: SC_INSTRUCTIONS_2025,
  section: "Line 26",
};

const INCOME_TAX_RULE: TaxRule = {
  text: "Do not deduct the following. Federal income taxes, including your self-employment tax.",
  source: SC_INSTRUCTIONS_2025,
  section: "Line 23",
};

const OTHER_INCOME_RULE: TaxRule = {
  text: "Report on line 6 business income not reported elsewhere in Part I. … Interest (such as on notes and accounts receivable).",
  source: SC_INSTRUCTIONS_2025,
  section: "Line 6",
};

const CHARITABLE_RULE: TaxRule = {
  text: "You usually can’t deduct the following as business expenses. … Charitable contributions.",
  source: PUB_334,
  section: "Chapter 8. Business Expenses — Expenses You Cannot Deduct",
};

/** What differs between the Schedule C years: the form PDF, line 16's interest lines and the 27a label. */
export interface ScheduleCYear {
  taxYear: number;
  source: string;
  interestLines: TaxLine[];
  energyLabel: string;
  mealsNote: string | null;
}

function scheduleCLines(y: ScheduleCYear): TaxLine[] {
  const l = (key: string, printed: string, label: string, section: "income" | "cogs" | "deductions" = "deductions") =>
    line(y.source, key, printed, label, section);
  return [
    l("sc.grossReceipts", "1", "Gross receipts or sales", "income"),
    l("sc.returnsAllowances", "2", "Returns and allowances", "income"),
    l("sc.costOfGoods", "4", "Cost of goods sold", "cogs"),
    l("sc.otherIncome", "6", "Other income", "income"),
    l("sc.advertising", "8", "Advertising"),
    l("sc.carTruck", "9", "Car and truck expenses"),
    l("sc.commissions", "10", "Commissions and fees"),
    l("sc.contractLabor", "11", "Contract labor"),
    l("sc.depletion", "12", "Depletion"),
    l("sc.depreciation", "13", "Depreciation and section 179 expense deduction"),
    l("sc.employeeBenefits", "14", "Employee benefit programs"),
    l("sc.insurance", "15", "Insurance (other than health)"),
    ...y.interestLines,
    l("sc.legalProfessional", "17", "Legal and professional services"),
    l("sc.officeExpense", "18", "Office expense"),
    l("sc.retirementPlans", "19", "Pension and profit-sharing plans"),
    l("sc.rentEquipment", "20a", "Rent or lease: Vehicles, machinery, and equipment"),
    l("sc.rentProperty", "20b", "Rent or lease: Other business property"),
    l("sc.repairs", "21", "Repairs and maintenance"),
    l("sc.supplies", "22", "Supplies"),
    l("sc.taxesLicenses", "23", "Taxes and licenses"),
    l("sc.travel", "24a", "Travel"),
    line(y.source, "sc.meals", "24b", "Deductible meals", "deductions", {
      deductiblePct: 50,
      rule: SC_MEALS_RULE,
      note: y.mealsNote,
    }),
    l("sc.utilities", "25", "Utilities"),
    l("sc.wages", "26", "Wages"),
    l("sc.energyEfficientBuildings", "27a", y.energyLabel),
    l("sc.otherExpenses", "27b", "Other expenses (from line 48)"),
    l("sc.businessUseOfHome", "30", "Expenses for business use of your home"),
    ...NOT_ON_FORM_LINES,
  ];
}

function scheduleCSuggestions(): Record<TaxCategory, Suggestion> {
  return suggestions(
    {
      grossReceipts: to("sc.grossReceipts"),
      returnsAllowances: to("sc.returnsAllowances"),
      costOfGoods: to("sc.costOfGoods"),
      otherIncome: to("sc.otherIncome"),
      interestIncome: to(
        "sc.otherIncome",
        "Interest on business accounts may belong on Schedule B; ask your tax professional.",
        OTHER_INCOME_RULE,
      ),
      advertising: to("sc.advertising"),
      carTruck: to("sc.carTruck"),
      commissions: to("sc.commissions"),
      contractLabor: to("sc.contractLabor"),
      depreciation: to("sc.depreciation"),
      employeeBenefits: to("sc.employeeBenefits"),
      insurance: to("sc.insurance"),
      interestMortgage: to("sc.interestMortgage"),
      interestOther: to("sc.interestOther"),
      legalProfessional: to("sc.legalProfessional"),
      officeExpense: to("sc.officeExpense"),
      retirementPlans: to("sc.retirementPlans"),
      rentEquipment: to("sc.rentEquipment"),
      rentProperty: to("sc.rentProperty"),
      repairs: to("sc.repairs"),
      supplies: to("sc.supplies"),
      taxesLicenses: to("sc.taxesLicenses"),
      travel: to("sc.travel"),
      meals: to("sc.meals", null, SC_MEALS_RULE),
      utilities: to("sc.utilities"),
      wages: to("sc.wages"),
      badDebts: to("sc.otherExpenses"),
      officerCompensation: to(OWNER_EQUITY_KEY, null, OWNER_PAY_RULE),
      guaranteedPayments: to(OWNER_EQUITY_KEY, null, OWNER_PAY_RULE),
      charitable: to(NON_DEDUCTIBLE_KEY, "Not a Schedule C deduction; ask your tax professional.", CHARITABLE_RULE),
      nonDeductible: to(NON_DEDUCTIBLE_KEY),
      incomeTaxes: to(NON_DEDUCTIBLE_KEY, null, INCOME_TAX_RULE),
      ownerEquity: to(OWNER_EQUITY_KEY),
      balanceSheet: to("balanceSheet"),
    },
    "sc.otherExpenses",
  );
}

/** A Schedule C catalog for one year. */
export function scheduleC(y: ScheduleCYear): FormCatalog {
  return {
    form: "schedule_c",
    taxYear: y.taxYear,
    formName: "Schedule C (Form 1040)",
    source: y.source,
    instructions: SC_INSTRUCTIONS_2025,
    lines: scheduleCLines(y),
    suggest: scheduleCSuggestions(),
  };
}

const SOURCE_2025 = "https://www.irs.gov/pub/irs-prior/f1040sc--2025.pdf";

export const SCHEDULE_C_2025: FormCatalog = scheduleC({
  taxYear: 2025,
  source: SOURCE_2025,
  interestLines: [
    line(SOURCE_2025, "sc.interestMortgage", "16a", "Interest: Mortgage (paid to banks, etc.)", "deductions"),
    line(SOURCE_2025, "sc.interestOther", "16b", "Interest: Other", "deductions"),
  ],
  energyLabel: "Energy efficient commercial bldgs deduction",
  mealsNote: null,
});
