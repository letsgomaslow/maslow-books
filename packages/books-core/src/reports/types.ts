import type { Cents } from "../money.ts";

export type Period = "monthly" | "quarterly" | "yearly" | "total";

/** Inclusive UTC calendar dates (`YYYY-MM-DD`). Labels: `2026-01`, `2026-Q1`, `2026`, `Total`. */
export interface ReportColumn {
  label: string;
  startDate: string;
  endDate: string;
  isPartial: boolean;
}

export type NormalSide = "debit" | "credit";

/**
 * A P&L or balance-sheet row. Values are on the row's natural side.
 * `amounts` = the ledger's own figure; `totalAmounts` = own + all descendants.
 * Summary rows have no own ledger: `amounts` are zero and `totalAmounts` hold the group total.
 * Computed rows (Gross Profit, …) carry their figure in both. Both match Mercury's reports.
 */
export interface ReportRow {
  name: string;
  rowKind: "summary" | "ledger" | "computed";
  ledgerId?: string;
  sortCode?: string;
  type?: string;
  subType?: string;
  normalSide: NormalSide;
  amounts: Cents[];
  totalAmounts: Cents[];
  children: ReportRow[];
}

export interface ReportOptions {
  startDate: string;
  endDate: string;
  period: Period;
  /** Caps the last column (the current, partial period). */
  asOf?: string;
}

export interface CashBalanceRow {
  ledgerId: string;
  name: string;
  sortCode: string;
  balances: Cents[];
  totalBalances: Cents[];
  children: CashBalanceRow[];
}

/** Inflow-positive cash movement against a counter-ledger; `totalNetCashFlows` adds descendants. */
export interface CashFlowLedgerRow {
  ledgerId: string;
  name: string;
  sortCode: string;
  netCashFlows: Cents[];
  totalNetCashFlows: Cents[];
  children: CashFlowLedgerRow[];
}
