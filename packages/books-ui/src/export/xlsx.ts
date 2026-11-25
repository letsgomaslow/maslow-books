import writeXlsxFile, { type CellObject, type Row } from "write-excel-file/browser";
import type { CentsString } from "../api/types";
import { toBigCents } from "../format/money";
import { centsToDecimal } from "../screens/reports/csv";
import type { Cell, Sheet } from "./sheet";

const MONEY_FORMAT = "#,##0.00";

/** A money cell beyond `Number.MAX_SAFE_INTEGER` cents: a spreadsheet number can't hold it to the cent. */
export class AmountTooLargeError extends RangeError {
  constructor() {
    super("An amount is too large for a spreadsheet.");
    this.name = "AmountTooLargeError";
  }
}
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * The one place money becomes a float (a spreadsheet number): the exact decimal string parsed once. Refused
 * (`AmountTooLargeError`, a `RangeError`) beyond `Number.MAX_SAFE_INTEGER` cents, where a double can no longer hold every cent.
 */
function moneyCell(cents: CentsString): CellObject {
  const n = toBigCents(cents);
  if (n > MAX_SAFE_CENTS || n < -MAX_SAFE_CENTS) throw new AmountTooLargeError();
  return { value: Number(centsToDecimal(cents)), type: Number, format: MONEY_FORMAT };
}

/** Text and dates are always string cells, so a description starting with `=` is text, never a formula. */
function toCell(cell: Cell): CellObject {
  return cell.kind === "money" ? moneyCell(cell.cents) : { value: cell.value, type: String };
}

const headerRow = (header: string[]): Row => header.map((value) => ({ value, type: String, fontWeight: "bold" }));

/** A tab name Excel accepts: at most 31 characters, none of `[ ] / \ : * ?`. */
const tabName = (name: string): string => name.replace(/[[\]/\\:*?]/g, " ").slice(0, 31) || "Sheet";

/** The sheets as one `.xlsx` workbook: a bold, frozen header row on each. */
export async function sheetToXlsx(sheets: Sheet[]): Promise<Blob> {
  const workbook = sheets.map((s) => ({
    sheet: tabName(s.name),
    data: [headerRow(s.header), ...s.rows.map((r) => r.map(toCell))],
    stickyRowsCount: 1,
  }));
  return writeXlsxFile(workbook).toBlob();
}
