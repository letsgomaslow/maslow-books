import type { BooksDb } from "../db/client.ts";
import type { Cents } from "../money.ts";
import { type ColumnRange, type LedgerRecord, ledgerActivity, loadLedgers } from "./activity.ts";
import { isProfitAndLoss } from "./income-statement.ts";
import { buildPeriods } from "./periods.ts";
import {
  buildForest,
  groupBySubType,
  type LedgerNode,
  sectionRow,
  sumAll,
  summaryRow,
  visible,
  zeros,
} from "./rows.ts";
import type { ReportColumn, ReportOptions, ReportRow } from "./types.ts";

const BS_TYPES = [
  {
    name: "Asset",
    type: "asset",
    sections: [
      ["currentAssets", "Current Assets"],
      ["nonCurrentAssets", "Non-Current Assets"],
      ["transfersBetweenAccounts", "Transfers Between Accounts"],
    ],
  },
  {
    name: "Liability",
    type: "liability",
    sections: [
      ["currentLiabilities", "Current Liabilities"],
      ["nonCurrentLiabilities", "Non-Current Liabilities"],
    ],
  },
  {
    name: "Equity",
    type: "equity",
    sections: [
      ["equity", "Equity"],
      ["retainedEarnings", "Retained Earnings"],
    ],
  },
] as const;

export interface RetainedEarnings {
  calculatedRetainedEarnings: Cents[];
  calculatedCurrentYearEarnings: Cents[];
}

const priorYearEnd = (date: string): string => `${Number(date.slice(0, 4)) - 1}-12-31`;

/**
 * Balance sheet: cumulative balances as of each column's end, grouped Asset / Liability / Equity by subType.
 * The `retainedEarnings` and `currentYearEarnings` ledgers carry computed net income (before Jan 1 of the
 * column's year, and Jan 1 to column end) on top of any stored lines; a company missing either ledger throws.
 */
export async function balanceSheet(
  db: BooksDb,
  companyId: string,
  opts: ReportOptions,
): Promise<{ columns: ReportColumn[]; rows: ReportRow[]; retainedEarnings: RetainedEarnings }> {
  const columns = buildPeriods(opts.startDate, opts.endDate, opts.period, opts.asOf);
  const width = columns.length;
  const yearEnds = [...new Set(columns.map((c) => priorYearEnd(c.endDate)))];
  const ranges: ColumnRange[] = [...columns, ...yearEnds.map((d) => ({ startDate: d, endDate: d }))];
  const [all, raw] = await Promise.all([loadLedgers(db, companyId), ledgerActivity(db, companyId, ranges, "balance")]);

  const retainedEarnings = computeEarnings(all, raw, columns, yearEnds);
  const balances = withEarnings(all, raw, width, retainedEarnings);
  const sheetLedgers = visible(
    all.filter((l) => !isProfitAndLoss(l.type)),
    balances,
  );
  const forest = buildForest(sheetLedgers, balances, width);
  const rows = BS_TYPES.map((t) =>
    typeRow(
      t,
      forest.filter((n) => n.ledger.type === t.type),
      width,
    ),
  );
  return { columns, rows, retainedEarnings };
}

function typeRow(t: (typeof BS_TYPES)[number], roots: LedgerNode[], width: number): ReportRow {
  const known = t.sections.map(([subType, name]) => ({ subType, name, type: t.type }));
  const sections = groupBySubType(roots, known).map((g) => sectionRow(g.def, g.nodes, width));
  const head = { name: t.name, type: t.type };
  return summaryRow(
    head,
    sumAll(
      width,
      sections.map((s) => s.raw),
    ),
    sections.map((s) => s.row),
  ).row;
}

/** Net income (credit-positive) before Jan 1 of each column's year, and from Jan 1 to the column end. */
function computeEarnings(
  all: LedgerRecord[],
  raw: Map<string, Cents[]>,
  columns: ReportColumn[],
  yearEnds: string[],
): RetainedEarnings {
  const pl = all.filter((l) => isProfitAndLoss(l.type)).map((l) => raw.get(l.id));
  const cumulative = sumAll(
    columns.length + yearEnds.length,
    pl.filter((v) => v !== undefined),
  );
  const netIncomeAt = (i: number): Cents => -(cumulative[i] ?? 0n);
  const prior = columns.map((c) => netIncomeAt(columns.length + yearEnds.indexOf(priorYearEnd(c.endDate))));
  return {
    calculatedRetainedEarnings: prior,
    calculatedCurrentYearEarnings: columns.map((_, i) => netIncomeAt(i) - (prior[i] ?? 0n)),
  };
}

/** Column balances (debit-positive) with computed earnings added to the system equity ledgers. */
function withEarnings(
  all: LedgerRecord[],
  raw: Map<string, Cents[]>,
  width: number,
  earnings: RetainedEarnings,
): Map<string, Cents[]> {
  const balances = new Map([...raw].map(([id, values]) => [id, values.slice(0, width)]));
  const credit = (purpose: string, amounts: Cents[]) => {
    const ledger = all.find((l) => l.requiredPurpose === purpose);
    if (!ledger) {
      // Without it the computed earnings have nowhere to land and the sheet would silently not balance.
      throw new Error(`Balance sheet needs an equity ledger with required purpose "${purpose}"; this company has none`);
    }
    const own = balances.get(ledger.id) ?? zeros(width);
    balances.set(
      ledger.id,
      own.map((v, i) => v - (amounts[i] ?? 0n)),
    );
  };
  credit("retainedEarnings", earnings.calculatedRetainedEarnings);
  credit("currentYearEarnings", earnings.calculatedCurrentYearEarnings);
  return balances;
}
