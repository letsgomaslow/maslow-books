/**
 * Form 1120-S, tax year 2025 (owner decision O1: built first and most polished).
 *
 * Sources fetched 2026-11-23:
 * - Form: https://www.irs.gov/pub/irs-pdf/f1120s.pdf — PDF title "2025 Form 1120-S", footer "Form 1120-S (2025)
 *   Created 4/7/25". Page 1 lines 1a–20 and Schedule K lines 4, 12a, 16c, 16d read from it.
 * - Instructions: https://www.irs.gov/pub/irs-pdf/i1120s.pdf — PDF title "2025 Instructions for Form 1120-S"
 *   (created 2026-01-15).
 * - Tax year 2026 (corroboration only, not shipped as a catalog): the draft form
 *   https://www.irs.gov/pub/irs-dft/f1120s--dft.pdf — "2026 Form 1120-S", "DRAFT — DO NOT FILE", "Created 6/22/26" —
 *   prints the same numbers and labels for every line used here. No 2026 instructions exist yet, not even in draft
 *   (https://www.irs.gov/pub/irs-dft/i1120s--dft.pdf is titled "2025 Instructions for Form 1120-S"), so 2026 falls
 *   back to this catalog, "based on the 2025 form; confirm against the final".
 */
import { type FormCatalog, line, NOT_ON_FORM_LINES, suggestions, type TaxRule, to } from "./types.ts";

const FORM = "https://www.irs.gov/pub/irs-pdf/f1120s.pdf";
const INSTRUCTIONS = "https://www.irs.gov/pub/irs-pdf/i1120s.pdf";

const MEALS_RULE: TaxRule = {
  text: "Generally, the corporation can deduct only 50% of the amount otherwise allowable for meal expenses paid or incurred in its trade or business.",
  source: INSTRUCTIONS,
  section: "Line 20. Other Deductions — Special Rules — Travel, meals, and entertainment — Meals",
};

const NONDEDUCTIBLE_RULE: TaxRule = {
  text: "Enter on line 16c nondeductible expenses paid or incurred by the corporation.",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 16c. Nondeductible Expenses",
};

const INTEREST_INCOME_RULE: TaxRule = {
  text: "Enter only taxable portfolio interest on this line.",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 4. Interest Income",
};

const DISTRIBUTIONS_RULE: TaxRule = {
  text: "Enter the total distributions (including cash) made to each shareholder other than dividends reported on Schedule K, line 17c.",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 16d. Distributions",
};

const NO_LINE = "No Form 1120-S line is cited for this category; ask your tax professional.";

const l = (key: string, printed: string, label: string, section: "income" | "cogs" | "deductions" | "scheduleK") =>
  line(FORM, key, printed, label, section);

export const F1120S_2025: FormCatalog = {
  form: "s_corp_1120s",
  taxYear: 2025,
  formName: "Form 1120-S",
  source: FORM,
  instructions: INSTRUCTIONS,
  lines: [
    l("s.grossReceipts", "1a", "Gross receipts or sales", "income"),
    l("s.returnsAllowances", "1b", "Returns and allowances", "income"),
    l("s.costOfGoods", "2", "Cost of goods sold", "cogs"),
    l("s.otherIncome", "5", "Other income (loss)", "income"),
    l("s.officerCompensation", "7", "Compensation of officers", "deductions"),
    l("s.wages", "8", "Salaries and wages", "deductions"),
    l("s.repairs", "9", "Repairs and maintenance", "deductions"),
    l("s.badDebts", "10", "Bad debts", "deductions"),
    l("s.rents", "11", "Rents", "deductions"),
    l("s.taxesLicenses", "12", "Taxes and licenses", "deductions"),
    l("s.interest", "13", "Interest", "deductions"),
    l("s.depreciation", "14", "Depreciation", "deductions"),
    l("s.depletion", "15", "Depletion", "deductions"),
    l("s.advertising", "16", "Advertising", "deductions"),
    l("s.retirementPlans", "17", "Pension, profit-sharing, etc., plans", "deductions"),
    l("s.employeeBenefits", "18", "Employee benefit programs", "deductions"),
    l("s.energyEfficientBuildings", "19", "Energy efficient commercial buildings deduction", "deductions"),
    l("s.otherDeductions", "20", "Other deductions", "deductions"),
    line(FORM, "s.otherDeductionsMeals", "20", "Other deductions — meals", "deductions", {
      deductiblePct: 50,
      remainderLineKey: "s.nondeductibleExpenses",
      rule: MEALS_RULE,
    }),
    line(FORM, "s.interestIncome", "K4", "Interest income", "scheduleK", { rule: INTEREST_INCOME_RULE }),
    l("s.charitableCash", "K12a", "Cash contributions", "scheduleK"),
    line(FORM, "s.nondeductibleExpenses", "K16c", "Nondeductible expenses", "scheduleK", { rule: NONDEDUCTIBLE_RULE }),
    line(FORM, "s.distributions", "K16d", "Distributions", "scheduleK", { rule: DISTRIBUTIONS_RULE }),
    ...NOT_ON_FORM_LINES,
  ],
  suggest: suggestions(
    {
      grossReceipts: to("s.grossReceipts"),
      returnsAllowances: to("s.returnsAllowances"),
      costOfGoods: to("s.costOfGoods"),
      otherIncome: to("s.otherIncome"),
      interestIncome: to("s.interestIncome", null, INTEREST_INCOME_RULE),
      officerCompensation: to("s.officerCompensation"),
      wages: to("s.wages"),
      repairs: to("s.repairs"),
      badDebts: to("s.badDebts"),
      rentEquipment: to("s.rents"),
      rentProperty: to("s.rents"),
      taxesLicenses: to("s.taxesLicenses"),
      interestMortgage: to("s.interest"),
      interestOther: to("s.interest"),
      depreciation: to("s.depreciation"),
      advertising: to("s.advertising"),
      retirementPlans: to("s.retirementPlans"),
      employeeBenefits: to("s.employeeBenefits"),
      meals: to("s.otherDeductionsMeals", null, MEALS_RULE),
      charitable: to("s.charitableCash"),
      nonDeductible: to("s.nondeductibleExpenses", null, NONDEDUCTIBLE_RULE),
      // Debit-side equity (draws, distributions); credit-side contributions are not on the form (ruling F4).
      ownerEquity: to("s.distributions", null, DISTRIBUTIONS_RULE),
      balanceSheet: to("balanceSheet"),
      incomeTaxes: to("review", NO_LINE),
      guaranteedPayments: to(
        "review",
        "Guaranteed payments to partners are a partnership item; ask your tax professional.",
      ),
    },
    "s.otherDeductions",
  ),
};
