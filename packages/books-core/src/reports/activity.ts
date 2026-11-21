import { asc, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import type { ReportColumn } from "./types.ts";

export type ColumnRange = Pick<ReportColumn, "startDate" | "endDate">;
export type LedgerRecord = typeof ledgers.$inferSelect;

/** Inline `(idx, start_date, end_date)` rows for joining entries to report columns in SQL. */
export function columnValues(columns: ColumnRange[]): SQL {
  const rows = columns.map((c, i) => sql`(${i}::int, ${c.startDate}::date, ${c.endDate}::date)`);
  return sql`(values ${sql.join(rows, sql`, `)}) as c(idx, start_date, end_date)`;
}

/** Fold `(ledger_id, idx, cents)` rows into ledgerId -> per-column cents. */
export function collect(
  rows: { ledger_id: string; idx: number; cents: string }[],
  width: number,
): Map<string, Cents[]> {
  const out = new Map<string, Cents[]>();
  for (const row of rows) {
    let values = out.get(row.ledger_id);
    if (!values) {
      values = Array.from({ length: width }, () => 0n);
      out.set(row.ledger_id, values);
    }
    values[row.idx] = BigInt(row.cents);
  }
  return out;
}

/**
 * Debit-positive sums per ledger and column, in ONE query.
 * `activity`: entries dated within each column; `balance`: everything on or before each column's end.
 * Ledgers with no lines in range are absent from the map.
 */
export async function ledgerActivity(
  db: BooksDb,
  companyId: string,
  columns: ColumnRange[],
  mode: "activity" | "balance",
): Promise<Map<string, Cents[]>> {
  if (columns.length === 0) return new Map();
  const lowerBound = mode === "activity" ? sql`and e.entry_date >= c.start_date` : sql``;
  const result = await db.execute<{ ledger_id: string; idx: number; cents: string }>(sql`
    select l.ledger_id, c.idx, sum(l.amount_cents)::text as cents
    from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id
    join ${columnValues(columns)} on e.entry_date <= c.end_date ${lowerBound}
    where l.company_id = ${companyId} and e.company_id = ${companyId}
    group by l.ledger_id, c.idx`);
  return collect(result.rows, columns.length);
}

/** All of a company's ledgers, ordered by sort code. */
export async function loadLedgers(db: BooksDb, companyId: string): Promise<LedgerRecord[]> {
  return db.select().from(ledgers).where(eq(ledgers.companyId, companyId)).orderBy(asc(ledgers.sortCode));
}
