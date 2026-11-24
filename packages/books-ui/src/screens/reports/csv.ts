import type { CentsString, IsoDate, ReportKind, TrialBalance } from "../../api/types";
import { formatCents } from "../../format/money";
import type { ModelRow, ReportModel } from "./model";

/** `"-123450"` → `-1234.50`: exact, no thousands separators. */
export const centsToDecimal = (cents: CentsString): string => formatCents(cents).replaceAll(",", "");

/** One RFC 4180 field: quoted (with `"` doubled) when it holds a comma, quote or line break. */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

const csvLine = (fields: string[]): string => `${fields.map(csvField).join(",")}\r\n`;

function rowLines(rows: ModelRow[], depth: number): string[] {
  return rows.flatMap((r) => [
    csvLine([`${"  ".repeat(depth)}${r.name}`, ...r.values.map(centsToDecimal)]),
    ...rowLines(r.children, depth + 1),
  ]);
}

/** Header (`Account`, column labels) then every row depth-first, indented two spaces per level; CRLF lines. */
export function reportCsv(model: ReportModel): string {
  const header = csvLine(["Account", ...model.columns.map((c) => c.label)]);
  const footer = model.footer ? rowLines([model.footer], 0) : [];
  return [header, ...rowLines(model.rows, 0), ...footer].join("");
}

export function trialBalanceCsv(tb: TrialBalance): string {
  const rows = tb.rows.map((r) =>
    csvLine([r.sortCode, r.name, centsToDecimal(r.debitCents), centsToDecimal(r.creditCents)]),
  );
  const total = csvLine(["", "Total", centsToDecimal(tb.totalDebits), centsToDecimal(tb.totalCredits)]);
  return [csvLine(["Code", "Account", "Debit", "Credit"]), ...rows, total].join("");
}

/** `profit-and-loss_2026-01-01_2026-11-22.csv`; the trial balance is `trial-balance_<asOf>.csv`. */
export function csvFileName(kind: ReportKind, from: IsoDate, to?: IsoDate): string {
  return to === undefined ? `${kind}_${from}.csv` : `${kind}_${from}_${to}.csv`;
}

/** Saves `text` as a CSV file (see `downloadBlob`). */
export function downloadCsv(fileName: string, text: string): void {
  downloadBlob(fileName, new Blob([text], { type: "text/csv;charset=utf-8" }));
}

/** Saves `blob` as a file through a temporary `<a download>` (nothing leaves the machine). */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on the next task: revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
