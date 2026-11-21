import type { BooksDb } from "../db/client.ts";
import { ledgerActivity, loadLedgers } from "./activity.ts";
import { buildPeriods } from "./periods.ts";
import { buildForest, computedRow, groupBySubType, type SectionDef, sectionRow, sumAll, visible } from "./rows.ts";
import type { ReportColumn, ReportOptions, ReportRow } from "./types.ts";

/** Mercury's P&L sections, in its order ("Other Expenses" before "Other Income"). */
const PL_SECTIONS: SectionDef[] = [
  { subType: "operatingRevenues", name: "Operating Revenues", type: "revenue" },
  { subType: "costOfGoodsSold", name: "Cost Of Goods Sold", type: "expense" },
  { subType: "operatingExpenses", name: "Operating Expenses", type: "expense" },
  { subType: "otherExpenses", name: "Other Expenses", type: "expense" },
  { subType: "otherIncome", name: "Other Income", type: "revenue" },
];

export const isProfitAndLoss = (type: string): boolean => type === "revenue" || type === "expense";

/**
 * Profit & loss: per-column activity of revenue and expense ledgers, grouped by subType.
 * Computed rows (credit side): Gross Profit, Total Operating Profit, Net Profit.
 */
export async function incomeStatement(
  db: BooksDb,
  companyId: string,
  opts: ReportOptions,
): Promise<{ columns: ReportColumn[]; rows: ReportRow[] }> {
  const columns = buildPeriods(opts.startDate, opts.endDate, opts.period, opts.asOf);
  const width = columns.length;
  const [all, raw] = await Promise.all([
    loadLedgers(db, companyId),
    ledgerActivity(db, companyId, columns, "activity"),
  ]);
  const forest = buildForest(
    visible(
      all.filter((l) => isProfitAndLoss(l.type)),
      raw,
    ),
    raw,
    width,
  );
  const sections = groupBySubType(forest, PL_SECTIONS).map((g) => sectionRow(g.def, g.nodes, width));
  const [revenue, cogs, opex, otherExpenses, otherIncome, ...extra] = sections;
  if (!revenue || !cogs || !opex || !otherExpenses || !otherIncome) throw new Error("P&L sections missing");
  const gross = sumAll(width, [revenue.raw, cogs.raw]);
  const operating = sumAll(width, [gross, opex.raw]);
  const net = sumAll(
    width,
    sections.map((s) => s.raw),
  );
  const rows = [
    revenue.row,
    cogs.row,
    computedRow("Gross Profit", gross),
    opex.row,
    computedRow("Total Operating Profit", operating),
    otherExpenses.row,
    otherIncome.row,
    ...extra.map((s) => s.row),
    computedRow("Net Profit", net),
  ];
  return { columns, rows };
}
