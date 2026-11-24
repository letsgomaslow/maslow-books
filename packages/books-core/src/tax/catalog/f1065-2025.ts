/**
 * Form 1065, tax year 2025.
 *
 * Sources fetched 2026-11-23:
 * - Form: https://www.irs.gov/pub/irs-pdf/f1065.pdf — footer "Form 1065 (2025) Created 11/25/25". Page 1 lines 1a–21
 *   and Schedule K lines 5, 13a, 18c, 19a read from it.
 * - Instructions: https://www.irs.gov/pub/irs-pdf/i1065.pdf — PDF title "2025 Instructions for Form 1065" (created
 *   2026-01-14).
 * No 2026 Form 1065 is shipped: 2026 falls back to this catalog ("based on the 2025 form").
 */
import { type FormCatalog, line, NOT_ON_FORM_LINES, suggestions, type TaxRule, to } from "./types.ts";

const FORM = "https://www.irs.gov/pub/irs-pdf/f1065.pdf";
const INSTRUCTIONS = "https://www.irs.gov/pub/irs-pdf/i1065.pdf";

const MEALS_RULE: TaxRule = {
  text: "Generally, the partnership can deduct only 50% of the amount otherwise allowable for non-entertainment meal expenses paid or incurred in its trade or business.",
  source: INSTRUCTIONS,
  section: "Deductions — Special Rules — Travel, meals, and entertainment — Meals",
};

const NONDEDUCTIBLE_RULE: TaxRule = {
  text: "Enter on line 18c nondeductible expenses paid or incurred by the partnership.",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 18c. Nondeductible Expenses",
};

const INTEREST_INCOME_RULE: TaxRule = {
  text: "Enter only taxable portfolio interest on this line.",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 5. Interest Income",
};

const DISTRIBUTIONS_RULE: TaxRule = {
  text: "Enter the distributions of cash (including deemed distributions of money under section 752(b)) and marketable securities made to the partners …",
  source: INSTRUCTIONS,
  section: "Schedule K — Line 19a",
};

const NO_LINE = "No Form 1065 line is cited for this category; ask your tax professional.";

const l = (key: string, printed: string, label: string, section: "income" | "cogs" | "deductions" | "scheduleK") =>
  line(FORM, key, printed, label, section);

export const F1065_2025: FormCatalog = {
  form: "partnership_1065",
  taxYear: 2025,
  formName: "Form 1065",
  source: FORM,
  instructions: INSTRUCTIONS,
  lines: [
    l("p.grossReceipts", "1a", "Gross receipts or sales", "income"),
    l("p.returnsAllowances", "1b", "Returns and allowances", "income"),
    l("p.costOfGoods", "2", "Cost of goods sold", "cogs"),
    l("p.otherIncome", "7", "Other income (loss)", "income"),
    l("p.wages", "9", "Salaries and wages (other than to partners)", "deductions"),
    l("p.guaranteedPayments", "10", "Guaranteed payments to partners", "deductions"),
    l("p.repairs", "11", "Repairs and maintenance", "deductions"),
    l("p.badDebts", "12", "Bad debts", "deductions"),
    l("p.rent", "13", "Rent", "deductions"),
    l("p.taxesLicenses", "14", "Taxes and licenses", "deductions"),
    l("p.interest", "15", "Interest", "deductions"),
    l("p.depreciation", "16a", "Depreciation", "deductions"),
    l("p.depletion", "17", "Depletion", "deductions"),
    l("p.retirementPlans", "18", "Retirement plans, etc.", "deductions"),
    l("p.employeeBenefits", "19", "Employee benefit programs", "deductions"),
    l("p.energyEfficientBuildings", "20", "Energy efficient commercial buildings deduction", "deductions"),
    l("p.otherDeductions", "21", "Other deductions", "deductions"),
    line(FORM, "p.otherDeductionsMeals", "21", "Other deductions — meals", "deductions", {
      deductiblePct: 50,
      remainderLineKey: "p.nondeductibleExpenses",
      rule: MEALS_RULE,
    }),
    line(FORM, "p.interestIncome", "K5", "Interest income", "scheduleK", { rule: INTEREST_INCOME_RULE }),
    l("p.charitableCash", "K13a", "Cash contributions", "scheduleK"),
    line(FORM, "p.nondeductibleExpenses", "K18c", "Nondeductible expenses", "scheduleK", { rule: NONDEDUCTIBLE_RULE }),
    line(FORM, "p.distributions", "K19a", "Distributions of cash and marketable securities", "scheduleK", {
      rule: DISTRIBUTIONS_RULE,
    }),
    ...NOT_ON_FORM_LINES,
  ],
  suggest: suggestions(
    {
      grossReceipts: to("p.grossReceipts"),
      returnsAllowances: to("p.returnsAllowances"),
      costOfGoods: to("p.costOfGoods"),
      otherIncome: to("p.otherIncome"),
      interestIncome: to("p.interestIncome", null, INTEREST_INCOME_RULE),
      wages: to("p.wages"),
      guaranteedPayments: to("p.guaranteedPayments"),
      repairs: to("p.repairs"),
      badDebts: to("p.badDebts"),
      rentEquipment: to("p.rent"),
      rentProperty: to("p.rent"),
      taxesLicenses: to("p.taxesLicenses"),
      interestMortgage: to("p.interest"),
      interestOther: to("p.interest"),
      depreciation: to("p.depreciation"),
      retirementPlans: to("p.retirementPlans"),
      employeeBenefits: to("p.employeeBenefits"),
      meals: to("p.otherDeductionsMeals", null, MEALS_RULE),
      charitable: to("p.charitableCash"),
      nonDeductible: to("p.nondeductibleExpenses", null, NONDEDUCTIBLE_RULE),
      // Debit-side equity (draws, distributions); credit-side contributions are not on the form (ruling F4).
      ownerEquity: to("p.distributions", null, DISTRIBUTIONS_RULE),
      balanceSheet: to("balanceSheet"),
      incomeTaxes: to("review", NO_LINE),
      officerCompensation: to("review", NO_LINE),
    },
    "p.otherDeductions",
  ),
};
