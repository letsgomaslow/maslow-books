import type { CentsString, IsoDate, LineRow, TransactionRow, TrialBalance } from "../api/types";
import { indentedName, type ReportModel, reportLines } from "../screens/reports/model";
import { categoryName } from "../screens/transactions/category";

/** One spreadsheet cell, before it is written: money stays integer cents until `sheetToXlsx`. */
export type Cell =
  | { kind: "text"; value: string }
  | { kind: "money"; cents: CentsString }
  | { kind: "date"; value: IsoDate };

/** One worksheet: its tab name, a header row, then the data rows. */
export interface Sheet {
  name: string;
  header: string[];
  rows: Cell[][];
}

const text = (value: string): Cell => ({ kind: "text", value });
const money = (cents: CentsString): Cell => ({ kind: "money", cents });
const date = (value: IsoDate): Cell => ({ kind: "date", value });

/** `profit-and-loss_2026-01-01_2026-11-22.xlsx`; with one date (the trial balance's as-of) `trial-balance_<asOf>.xlsx`. */
export function exportFileName(kind: string, from: IsoDate, to: IsoDate | undefined, ext: "csv" | "xlsx"): string {
  return to === undefined ? `${kind}_${from}.${ext}` : `${kind}_${from}_${to}.${ext}`;
}

/** A statement as the CSV prints it: `Account` and the column labels, rows indented by depth, the footer last. */
export function reportSheet(model: ReportModel, title: string): Sheet {
  return {
    name: title,
    header: ["Account", ...model.columns.map((c) => c.label)],
    rows: reportLines(model).map((line) => [text(indentedName(line)), ...line.row.values.map(money)]),
  };
}

export function trialBalanceSheet(tb: TrialBalance): Sheet {
  const rows = tb.rows.map((r) => [text(r.sortCode), text(r.name), money(r.debitCents), money(r.creditCents)]);
  return {
    name: "Trial balance",
    header: ["Code", "Account", "Debit", "Credit"],
    rows: [...rows, [text(""), text("Total"), money(tb.totalDebits), money(tb.totalCredits)]],
  };
}

/** The General ledger's rows as shown; the Balance column only when a ledger is chosen (it has running balances). */
export function generalLedgerSheet(lines: LineRow[]): Sheet {
  const withBalance = lines.some((l) => l.runningBalanceCents !== null);
  const balance = (l: LineRow): Cell[] => {
    if (!withBalance) return [];
    return [l.runningBalanceCents === null ? text("") : money(l.runningBalanceCents)];
  };
  return {
    name: "General ledger",
    header: [
      "Date",
      "Ledger account",
      "Description",
      "Contra accounts",
      "Debit",
      "Credit",
      ...(withBalance ? ["Balance"] : []),
    ],
    rows: lines.map((l) => [
      date(l.date),
      text(`${l.ledgerCode} ${l.ledgerName}`),
      text(l.description || l.memo || ""),
      text(l.contraLedgerNames.join(", ")),
      money(l.debitCents),
      money(l.creditCents),
      ...balance(l),
    ]),
  };
}

export function transactionsSheet(rows: TransactionRow[]): Sheet {
  return {
    name: "Transactions",
    header: ["Date", "Account", "Description", "Counterparty", "Category", "Tags", "Amount", "Review"],
    rows: rows.map((r) => [
      date(r.date),
      text(r.sourceAccountName),
      text(r.description),
      text(r.counterparty ?? ""),
      text(categoryName(r)),
      text(r.tags.map((t) => t.name).join(", ")),
      money(r.amountCents),
      text(r.reviewStatus === "reviewed" ? "Reviewed" : "Unreviewed"),
    ]),
  };
}
