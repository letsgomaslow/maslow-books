/**
 * Schedule C (Form 1040), tax year 2026: line 16 is now 16a Mortgage, 16b Vehicle loan, 16c Other.
 *
 * Sources fetched 2026-11-23:
 * - Form (final): https://www.irs.gov/pub/irs-pdf/f1040sc.pdf — footer "Schedule C (Form 1040) 2026 Created 5/15/26".
 * - Instructions: the 2026 instructions are only a draft (https://www.irs.gov/pub/irs-dft/i1040sc--dft.pdf, PDF title
 *   "2026 Instructions for Schedule C (Form 1040)", "DRAFT—NOT FOR FILING", created 2026-10-08), so rules cite the
 *   2025 instructions until the 2026 ones publish. The draft's line 24b says the same ("In most cases, you can deduct
 *   only 50% of your business meal expenses").
 */
import { scheduleC } from "./schedule-c-2025.ts";
import { type FormCatalog, line } from "./types.ts";

const SOURCE_2026 = "https://www.irs.gov/pub/irs-pdf/f1040sc.pdf";

export const SCHEDULE_C_2026: FormCatalog = scheduleC({
  taxYear: 2026,
  source: SOURCE_2026,
  interestLines: [
    line(SOURCE_2026, "sc.interestMortgage", "16a", "Mortgage (paid to banks, etc.)", "deductions"),
    line(SOURCE_2026, "sc.interestVehicleLoan", "16b", "Vehicle loan", "deductions"),
    line(SOURCE_2026, "sc.interestOther", "16c", "Other", "deductions"),
  ],
  energyLabel: "Energy efficient commercial buildings deduction",
  mealsNote: "Rule from the 2025 instructions; the 2026 instructions are still a draft.",
});
