/**
 * A form-neutral tax hint on each ledger: what kind of income, expense or balance it holds. Plan 4 maps these to
 * the lines of each tax form, per tax year; nothing here names a form or a line.
 */
export const TAX_CATEGORIES = [
  "grossReceipts",
  "returnsAllowances",
  "otherIncome",
  "interestIncome",
  "costOfGoods",
  "advertising",
  "carTruck",
  "commissions",
  "contractLabor",
  "depreciation",
  "employeeBenefits",
  "insurance",
  "interestMortgage",
  "interestOther",
  "legalProfessional",
  "officeExpense",
  "retirementPlans",
  "rentEquipment",
  "rentProperty",
  "repairs",
  "supplies",
  "taxesLicenses",
  "travel",
  "meals",
  "utilities",
  "wages",
  "officerCompensation",
  "guaranteedPayments",
  "badDebts",
  "charitable",
  "otherExpenses",
  "nonDeductible",
  "incomeTaxes",
  "ownerEquity",
  "balanceSheet",
] as const;

export type TaxCategory = (typeof TAX_CATEGORIES)[number];
