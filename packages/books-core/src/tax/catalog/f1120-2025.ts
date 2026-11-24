/**
 * Form 1120, tax year 2025.
 *
 * Sources fetched 2026-11-23:
 * - Form: https://www.irs.gov/pub/irs-pdf/f1120.pdf — footer "Form 1120 (2025) Created 9/26/25". Page 1 lines 1a–26
 *   and Schedule M-1 lines 2, 5 and 5c read from it.
 * - Instructions: https://www.irs.gov/pub/irs-pdf/i1120.pdf — PDF title "2025 Instructions for Form 1120" (created
 *   2026-01-15).
 * No 2026 Form 1120 is shipped: 2026 falls back to this catalog ("based on the 2025 form").
 *
 * Deviation from the plan's table: `nonDeductible` suggests M-1 line 5 ("Expenses recorded on books this year not
 * deducted on this return"), not 5c, because 5c is printed "Travel and entertainment" and the category also holds
 * penalties. The meals remainder goes to 5c, which the instructions say includes meals not deductible under 274(n).
 */
import { type FormCatalog, line, NOT_ON_FORM_LINES, suggestions, type TaxRule, to } from "./types.ts";

const FORM = "https://www.irs.gov/pub/irs-pdf/f1120.pdf";
const INSTRUCTIONS = "https://www.irs.gov/pub/irs-pdf/i1120.pdf";

const MEALS_RULE: TaxRule = {
  text: "Generally, the corporation can deduct only 50% of the amount otherwise allowable for non-entertainment-related meal expenses paid or incurred in its trade or business.",
  source: INSTRUCTIONS,
  section: "Line 26. Other Deductions — Travel, meals, and entertainment — Meals",
};

const M1_5C_RULE: TaxRule = {
  text: "Include any of the following applicable expenses. • Entertainment expenses not deductible under section 274(a). • Meal expenses not deductible under section 274(n). …",
  source: INSTRUCTIONS,
  section: "Schedule M-1 — Line 5c",
};

const NO_LINE = "No Form 1120 line is cited for this category; ask your tax professional.";

const l = (key: string, printed: string, label: string, section: "income" | "cogs" | "deductions" | "scheduleM1") =>
  line(FORM, key, printed, label, section);

export const F1120_2025: FormCatalog = {
  form: "c_corp_1120",
  taxYear: 2025,
  formName: "Form 1120",
  source: FORM,
  instructions: INSTRUCTIONS,
  lines: [
    l("c.grossReceipts", "1a", "Gross receipts or sales", "income"),
    l("c.returnsAllowances", "1b", "Returns and allowances", "income"),
    l("c.costOfGoods", "2", "Cost of goods sold", "cogs"),
    l("c.interestIncome", "5", "Interest", "income"),
    l("c.otherIncome", "10", "Other income", "income"),
    l("c.officerCompensation", "12", "Compensation of officers", "deductions"),
    l("c.wages", "13", "Salaries and wages", "deductions"),
    l("c.repairs", "14", "Repairs and maintenance", "deductions"),
    l("c.badDebts", "15", "Bad debts", "deductions"),
    l("c.rents", "16", "Rents", "deductions"),
    l("c.taxesLicenses", "17", "Taxes and licenses", "deductions"),
    l("c.interest", "18", "Interest", "deductions"),
    l("c.charitable", "19", "Charitable contributions", "deductions"),
    l("c.depreciation", "20", "Depreciation", "deductions"),
    l("c.depletion", "21", "Depletion", "deductions"),
    l("c.advertising", "22", "Advertising", "deductions"),
    l("c.retirementPlans", "23", "Pension, profit-sharing, etc., plans", "deductions"),
    l("c.employeeBenefits", "24", "Employee benefit programs", "deductions"),
    l("c.energyEfficientBuildings", "25", "Energy efficient commercial buildings deduction", "deductions"),
    l("c.otherDeductions", "26", "Other deductions", "deductions"),
    line(FORM, "c.otherDeductionsMeals", "26", "Other deductions — meals", "deductions", {
      deductiblePct: 50,
      remainderLineKey: "c.travelEntertainment",
      rule: MEALS_RULE,
    }),
    l("c.federalIncomeTax", "M-1 2", "Federal income tax per books", "scheduleM1"),
    l(
      "c.expensesNotDeducted",
      "M-1 5",
      "Expenses recorded on books this year not deducted on this return",
      "scheduleM1",
    ),
    line(
      FORM,
      "c.travelEntertainment",
      "M-1 5c",
      "Travel and entertainment (expenses on books not deducted)",
      "scheduleM1",
      {
        rule: M1_5C_RULE,
      },
    ),
    ...NOT_ON_FORM_LINES,
  ],
  suggest: suggestions(
    {
      grossReceipts: to("c.grossReceipts"),
      returnsAllowances: to("c.returnsAllowances"),
      costOfGoods: to("c.costOfGoods"),
      interestIncome: to("c.interestIncome"),
      otherIncome: to("c.otherIncome"),
      officerCompensation: to("c.officerCompensation"),
      wages: to("c.wages"),
      repairs: to("c.repairs"),
      badDebts: to("c.badDebts"),
      rentEquipment: to("c.rents"),
      rentProperty: to("c.rents"),
      taxesLicenses: to("c.taxesLicenses"),
      interestMortgage: to("c.interest"),
      interestOther: to("c.interest"),
      charitable: to("c.charitable"),
      depreciation: to("c.depreciation"),
      advertising: to("c.advertising"),
      retirementPlans: to("c.retirementPlans"),
      employeeBenefits: to("c.employeeBenefits"),
      incomeTaxes: to("c.federalIncomeTax"),
      meals: to("c.otherDeductionsMeals", null, MEALS_RULE),
      nonDeductible: to("c.expensesNotDeducted"),
      guaranteedPayments: to("review", NO_LINE),
      ownerEquity: to("ownerEquity"),
      balanceSheet: to("balanceSheet"),
    },
    "c.otherDeductions",
  ),
};
