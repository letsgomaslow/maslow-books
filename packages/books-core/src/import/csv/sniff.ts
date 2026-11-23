export type Delimiter = "," | ";" | "\t" | "|";

const DELIMITERS: readonly Delimiter[] = [",", ";", "\t", "|"];

/** Fields on one physical line, counting only delimiters outside quotes. */
function fieldCount(line: string, delimiter: Delimiter): number {
  let n = 1;
  let quoted = false;
  let fieldStart = true;
  for (const ch of line) {
    if (quoted) quoted = ch !== '"';
    else if (ch === '"' && fieldStart) quoted = true;
    else if (ch === delimiter) n++;
    fieldStart = !quoted && ch === delimiter;
  }
  return n;
}

/** How many lines share the most common field count (only counts of 2 or more score). */
function consistency(lines: readonly string[], delimiter: Delimiter): number {
  const tally = new Map<number, number>();
  for (const line of lines) {
    const n = fieldCount(line, delimiter);
    if (n >= 2) tally.set(n, (tally.get(n) ?? 0) + 1);
  }
  let best = 0;
  for (const n of tally.values()) best = Math.max(best, n);
  return best;
}

/** The delimiter with the most consistent field count over the first 20 non-empty lines (`,` on a tie). */
export function sniffDelimiter(text: string): Delimiter {
  const lines = text
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim() !== "")
    .slice(0, 20);
  let best: Delimiter = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const score = consistency(lines, d);
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

/** A record and the 1-based line it starts on. */
export interface CsvRecord {
  cells: string[];
  line: number;
}

/**
 * RFC 4180 records: a `"` opens a quoted field only at the start of a field (`24" Monitor` is plain text); inside
 * one, `""` is a quote and newlines are kept. CRLF or LF; blank records are dropped.
 */
export function parseRecordLines(text: string, delimiter: Delimiter): CsvRecord[] {
  const out: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let fieldStart = true;
  let line = 1;
  let start = 1;
  const endField = (): void => {
    cells.push(cell);
    cell = "";
    fieldStart = true;
  };
  const endRecord = (): void => {
    endField();
    if (cells.some((c) => c.trim() !== "")) out.push({ cells, line: start });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') [cell, i] = [`${cell}"`, i + 1];
      else if (ch === '"') quoted = false;
      else cell += ch;
      if (ch === "\n") line++;
    } else if (ch === '"' && fieldStart) [quoted, fieldStart] = [true, false];
    else if (ch === delimiter) endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      start = line;
    } else [cell, fieldStart] = [cell + ch, false];
  }
  if (cell !== "" || cells.length > 0) endRecord();
  return out;
}

/** The records' cells (see `parseRecordLines`). */
export function parseRecords(text: string, delimiter: Delimiter): string[][] {
  return parseRecordLines(text, delimiter).map((r) => r.cells);
}
