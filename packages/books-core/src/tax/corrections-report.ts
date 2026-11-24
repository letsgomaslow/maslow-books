import { asc, eq, inArray, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalLines, ledgers } from "../db/schema.ts";
import { loadCompany } from "../ledger/company-state.ts";
import { validateDate } from "../ledger/entry-validation.ts";
import type { Cents } from "../money.ts";
import { centsToDecimal, csvLine } from "./csv.ts";

/**
 * A prior-period correction (base spec §13): an entry flagged `prior_period_correction`, posted in an open period to
 * fix a closed one. A Plan 2 correction names the entry it corrects; a Plan 3 held-row correction corrects no entry,
 * so its original is the statement row (`import_rows.posted_entry_id`) it booked.
 */
export interface PriorPeriodCorrection {
  entryId: string;
  date: string;
  originalEntryId: string | null;
  originalDate: string | null;
  originalDescription: string | null;
  note: string;
  lines: { ledgerName: string; amountCents: Cents }[];
  heldImportRow: boolean;
}

type CorrectionRow = {
  id: string;
  date: string;
  description: string | null;
  original_id: string | null;
  original_date: string | null;
  original_description: string | null;
  row_date: string | null;
  row_description: string | null;
};

interface LineRow {
  entryId: string;
  ledgerName: string;
  amountCents: Cents;
  memo: string | null;
}

/** The flagged entries in the window, by date, with their original entry or the held statement row they booked. */
async function correctionRows(
  db: BooksDb,
  companyId: string,
  opts: { from?: string; to?: string },
): Promise<CorrectionRow[]> {
  const from = opts.from === undefined ? sql`` : sql`and e.entry_date >= ${opts.from}::date`;
  const to = opts.to === undefined ? sql`` : sql`and e.entry_date <= ${opts.to}::date`;
  const res = await db.execute<CorrectionRow>(sql`
    select e.id, e.entry_date::text as date, e.description,
      o.id as original_id, o.entry_date::text as original_date, o.description as original_description,
      r.date::text as row_date, r.description as row_description
    from journal_entries e
    left join journal_entries o on o.company_id = e.company_id and o.id = e.corrects_entry_id
    left join lateral (
      select ir.date, ir.description from import_rows ir
      where ir.company_id = e.company_id and ir.posted_entry_id = e.id order by ir.id limit 1) r on true
    where e.company_id = ${companyId} and e.prior_period_correction ${from} ${to}
    order by e.entry_date, e.id`);
  return res.rows;
}

/** Each entry's lines in posting order, with its ledger's name. */
async function linesOf(db: BooksDb, entryIds: string[]): Promise<Map<string, LineRow[]>> {
  const out = new Map<string, LineRow[]>();
  if (entryIds.length === 0) return out;
  const rows = await db
    .select({
      entryId: journalLines.journalEntryId,
      ledgerName: ledgers.name,
      amountCents: journalLines.amountCents,
      memo: journalLines.memo,
    })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(inArray(journalLines.journalEntryId, entryIds))
    .orderBy(asc(journalLines.sortOrder), asc(journalLines.id));
  for (const r of rows) out.set(r.entryId, [...(out.get(r.entryId) ?? []), r]);
  return out;
}

/**
 * The correction's note (ruling F14: there is no note column): what follows the known prefix, `Correction of <date>
 * "<description>": ` on a Plan 2 correction, or `Originally dated <date>: ` on a held row's line memo; anything else
 * (a Mercury reversal, an edited description) is the whole description.
 */
function noteOf(r: CorrectionRow, lines: LineRow[]): string {
  const description = r.description ?? "";
  if (r.original_id !== null) {
    const prefix = `Correction of ${r.original_date} "${r.original_description ?? ""}": `;
    if (description.startsWith(prefix)) return description.slice(prefix.length);
  }
  if (r.row_date !== null) {
    const prefix = `Originally dated ${r.row_date}: `;
    const memo = lines.find((l) => l.memo?.startsWith(prefix))?.memo;
    if (memo) return memo.slice(prefix.length);
  }
  return description;
}

function toCorrection(r: CorrectionRow, lines: LineRow[]): PriorPeriodCorrection {
  const held = r.original_id === null && r.row_date !== null;
  return {
    entryId: r.id,
    date: r.date,
    originalEntryId: r.original_id,
    originalDate: held ? r.row_date : r.original_date,
    originalDescription: held ? r.row_description : r.original_description,
    note: noteOf(r, lines),
    lines: lines.map(({ ledgerName, amountCents }) => ({ ledgerName, amountCents })),
    heldImportRow: held,
  };
}

/**
 * The prior-period corrections dated in the window (both ends optional, inclusive), by date: each with the entry it
 * corrects (or, for a held statement row, that row's date and description), its note and its lines. Reads only.
 */
export async function listPriorPeriodCorrections(
  db: BooksDb,
  companyId: string,
  opts: { from?: string; to?: string } = {},
): Promise<PriorPeriodCorrection[]> {
  if (opts.from !== undefined) validateDate(opts.from);
  if (opts.to !== undefined) validateDate(opts.to);
  await loadCompany(db, companyId);
  const rows = await correctionRows(db, companyId, opts);
  const lines = await linesOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toCorrection(r, lines.get(r.id) ?? []));
}

const CORRECTION_HEADER = [
  "Date",
  "Entry ID",
  "Original date",
  "Original entry ID",
  "Original description",
  "Note",
  "Lines",
  "Held statement row",
];

/** `Meals: 40.00; Checking: -40.00` (debit-positive). */
const linesText = (c: PriorPeriodCorrection): string =>
  c.lines.map((l) => `${l.ledgerName}: ${centsToDecimal(l.amountCents)}`).join("; ");

/** The corrections as CSV (CRLF lines, RFC 4180 quoting): one row per correction. */
export function priorPeriodCorrectionsCsv(list: PriorPeriodCorrection[]): string {
  const rows = list.map((c) => [
    c.date,
    c.entryId,
    c.originalDate ?? "",
    c.originalEntryId ?? "",
    c.originalDescription ?? "",
    c.note,
    linesText(c),
    c.heldImportRow ? "Yes" : "No",
  ]);
  return [CORRECTION_HEADER, ...rows].map(csvLine).join("");
}
