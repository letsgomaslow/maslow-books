import { sql } from "drizzle-orm";
import type { BooksDb } from "../../db/client.ts";
import type { Cents } from "../../money.ts";
import { assertIsoDate } from "../../reports/periods.ts";
import { type QbEntry, type QbLine, QuickBooksExportError } from "./types.ts";

type LineRow = {
  entry_id: string;
  date: string;
  /** The entry's timestamp in UTC as sortable text, or null. */
  at: string | null;
  description: string | null;
  review_status: string;
  ledger_id: string;
  code: string;
  cents: string;
  memo: string | null;
};

/** An entry before numbering, with the R4 sort keys. */
type Grouped = Omit<QbEntry, "journalNo"> & { at: string | null; canonical: string };

/**
 * Every journal line of the company dated in `[from, to]`, whatever its source, review status or opening flag (R2),
 * grouped by entry with lines in `sort_order, id` order.
 */
async function lineRows(db: BooksDb, companyId: string, from: string, to: string): Promise<LineRow[]> {
  const res = await db.execute<LineRow>(sql`
    select e.id as entry_id, e.entry_date::text as date,
      to_char(e.entry_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') as at,
      e.description, e.review_status, l.ledger_id, lg.sort_code as code, l.amount_cents::text as cents, l.memo
    from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id
    join ledgers lg on lg.id = l.ledger_id
    where l.company_id = ${companyId} and e.company_id = ${companyId}
      and e.entry_date >= ${from}::date and e.entry_date <= ${to}::date
    order by e.id, l.sort_order, l.id`);
  return res.rows;
}

/** Fold line rows (already in entry, then line order) into entries with their canonical line text. */
function groupEntries(rows: LineRow[]): Grouped[] {
  const byId = new Map<string, Grouped & { codes: string[] }>();
  for (const r of rows) {
    let e = byId.get(r.entry_id);
    if (!e) {
      e = {
        entryId: r.entry_id,
        date: r.date,
        at: r.at,
        description: r.description ?? "",
        reviewed: r.review_status === "reviewed",
        lines: [],
        canonical: "",
        codes: [],
      };
      byId.set(r.entry_id, e);
    }
    const line: QbLine = { ledgerId: r.ledger_id, amountCents: BigInt(r.cents), memo: r.memo };
    e.lines.push(line);
    e.codes.push(`${r.code}:${r.cents}`);
  }
  return [...byId.values()].map(({ codes, ...e }) => ({ ...e, canonical: codes.join("|") }));
}

/** Code-unit order, so the result never depends on the machine's locale. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** R4: date, timestamp (nulls last), description, canonical lines, then id. */
function compareEntries(a: Grouped, b: Grouped): number {
  const nullsLast = (a.at === null ? 1 : 0) - (b.at === null ? 1 : 0);
  return (
    cmp(a.date, b.date) ||
    nullsLast ||
    cmp(a.at ?? "", b.at ?? "") ||
    cmp(a.description, b.description) ||
    cmp(a.canonical, b.canonical) ||
    cmp(a.entryId, b.entryId)
  );
}

/** `MB` + `YYMM` + `-` + a sequence within the month from `0001` (5 digits past 9,999). */
function numberEntries(sorted: Grouped[]): QbEntry[] {
  let month = "";
  let seq = 0;
  return sorted.map(({ at: _at, canonical: _canonical, ...e }) => {
    const ym = e.date.slice(0, 7);
    seq = ym === month ? seq + 1 : 1;
    month = ym;
    const journalNo = `MB${ym.slice(2, 4)}${ym.slice(5, 7)}-${String(seq).padStart(4, "0")}`;
    return { ...e, journalNo };
  });
}

/** Every journal entry dated in the range, in a stable order (R4), each with its journal number (R2, R4). */
export async function loadQuickBooksEntries(
  db: BooksDb,
  companyId: string,
  range: { from: string; to: string },
): Promise<QbEntry[]> {
  assertIsoDate(range.from);
  assertIsoDate(range.to);
  if (range.from > range.to) throw QuickBooksExportError.badRange(range.from, range.to);
  const grouped = groupEntries(await lineRows(db, companyId, range.from, range.to));
  return numberEntries(grouped.sort(compareEntries));
}

/** Every ledger of the company that has ever had a journal line, at any date: the parent rule's input (R18). */
export async function postedLedgerIds(db: BooksDb, companyId: string): Promise<Set<string>> {
  const res = await db.execute<{ ledger_id: string }>(
    sql`select distinct ledger_id from journal_lines where company_id = ${companyId}`,
  );
  return new Set(res.rows.map((r) => r.ledger_id));
}

/** Debit-positive sums per ledger over the entries; a ledger whose lines net to zero keeps a `0n` total (R3, R10). */
export function accountTotals(entries: QbEntry[]): Map<string, Cents> {
  const out = new Map<string, Cents>();
  for (const e of entries) {
    for (const l of e.lines) out.set(l.ledgerId, (out.get(l.ledgerId) ?? 0n) + l.amountCents);
  }
  return out;
}
