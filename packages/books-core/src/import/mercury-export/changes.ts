import { sql } from "drizzle-orm";
import type { DbOrTx } from "../../ledger/audit.ts";
import { loadCompany } from "../../ledger/company-state.ts";
import { type Cents, toCents } from "../../money.ts";
import { addDays } from "../../reports/periods.ts";
import { ImportError, utcDate, WORKING_CLOSE_DATE } from "./common.ts";
import { type MercuryExport, type MercuryJournalEntry, readMercuryExport } from "./read.ts";

/** One non-bank line: its ledger and its debit-positive amount. */
export interface LineKey {
  ledgerExtId: string | null;
  ledgerCode: string;
  ledgerName: string;
  amountCents: Cents;
}

export type MercuryChangeKind = "recategorized" | "editedInApp" | "missingFromExport";

export interface MercuryChange {
  extBooksId: string;
  entryId: string;
  date: string;
  description: string | null;
  kind: MercuryChangeKind;
  /** The working entry's non-bank lines now. */
  ours: LineKey[];
  /** The export's non-bank lines (empty for missingFromExport). */
  theirs: LineKey[];
  /** Dated on or before the working books' close date. */
  locked: boolean;
}

export interface MercuryChangeReport {
  exportDir: string;
  exportEnd: string;
  workingCompanyId: string;
  /** First date compared: the day after WORKING_CLOSE_DATE. */
  since: string;
  changes: MercuryChange[];
  /** Export entries the working books do not hold (never imported into them). */
  newInExport: { count: number; firstDate: string | null; lastDate: string | null };
  unchanged: number;
}

interface WorkingEntry {
  id: string;
  ext: string;
  date: string;
  description: string | null;
  edited: boolean;
  lines: LineKey[];
}

interface ExportEntry {
  date: string;
  lines: LineKey[];
}

/**
 * What Mercury changed in the working books' imported entries dated after WORKING_CLOSE_DATE, compared line set
 * by line set (non-bank lines). The baseline is the working books, never the mirror. A difference on an entry the
 * owner edited here (an `entry.recategorize` or `entry.update` audit row) is `editedInApp`, else `recategorized`
 * (Mercury's own `user` categorization does not count: Mercury emits it too);
 * an entry the export no longer lists is `missingFromExport`. Read-only. A mirror company: COMPANY_KIND_MISMATCH.
 */
export async function reportMercuryChanges(
  db: DbOrTx,
  workingCompanyId: string,
  exportDir: string,
): Promise<MercuryChangeReport> {
  return compareWithExport(db, workingCompanyId, exportDir, await readMercuryExport(exportDir));
}

/** `reportMercuryChanges` on an export already read (the importer runs it inside its own transaction). */
export async function compareWithExport(
  db: DbOrTx,
  companyId: string,
  exportDir: string,
  data: MercuryExport,
): Promise<MercuryChangeReport> {
  const { kind, closeDate } = await loadCompany(db, companyId);
  if (kind !== "working") {
    throw new ImportError("COMPANY_KIND_MISMATCH", `Company ${companyId} is a ${kind} company, not the working books`);
  }
  const since = addDays(WORKING_CLOSE_DATE, 1);
  const known = await knownExtIds(db, companyId);
  const ours = await workingEntries(db, companyId, since);
  const theirs = exportEntries(data, known.bankTransactions);
  const keyOf = compareKey(known.ledgers);
  const changes: MercuryChange[] = [];
  let unchanged = 0;
  for (const entry of ours.values()) {
    if (entry.date < since) continue;
    const change = classify(entry, theirs.get(entry.ext), keyOf, closeDate);
    if (change) changes.push(change);
    else unchanged++;
  }
  changes.sort((a, b) => a.date.localeCompare(b.date) || a.extBooksId.localeCompare(b.extBooksId));
  const newInExport = newEntries(theirs, ours);
  return {
    exportDir,
    exportEnd: data.manifest.range.end,
    workingCompanyId: companyId,
    since,
    changes,
    newInExport,
    unchanged,
  };
}

interface EntryLineRow extends Record<string, unknown> {
  id: string;
  ext: string;
  date: string;
  description: string | null;
  edited: boolean;
  ledger_ext: string | null;
  code: string | null;
  ledger_name: string | null;
  amount: string | null;
}

/** Imported working entries by ext id; non-bank lines only for entries dated on or after `since`. */
async function workingEntries(db: DbOrTx, companyId: string, since: string): Promise<Map<string, WorkingEntry>> {
  const result = await db.execute<EntryLineRow>(sql`
    select je.id, je.ext_books_id as ext, je.entry_date::text as date, je.description,
      exists (
        select 1 from audit_log a where a.company_id = je.company_id and a.entity_id = je.id
          and a.action in ('entry.recategorize', 'entry.update')) as edited,
      lg.ext_books_id as ledger_ext, lg.sort_code as code, lg.name as ledger_name, jl.amount_cents::text as amount
    from journal_entries je
    left join journal_lines jl
      on jl.journal_entry_id = je.id and jl.bank_transaction_id is null and je.entry_date >= ${since}::date
    left join ledgers lg on lg.id = jl.ledger_id
    where je.company_id = ${companyId} and je.ext_books_id is not null
    order by je.entry_date, je.ext_books_id, jl.sort_order`);
  const entries = new Map<string, WorkingEntry>();
  for (const r of result.rows) {
    let entry = entries.get(r.ext);
    if (!entry) {
      entry = { id: r.id, ext: r.ext, date: r.date, description: r.description, edited: r.edited, lines: [] };
      entries.set(r.ext, entry);
    }
    if (r.amount === null || r.code === null) continue;
    const amountCents = BigInt(r.amount);
    entry.lines.push({ ledgerExtId: r.ledger_ext, ledgerCode: r.code, ledgerName: r.ledger_name ?? "", amountCents });
  }
  return entries;
}

/** Ext ids of the working books' ledgers and bank transactions. */
async function knownExtIds(db: DbOrTx, companyId: string) {
  const result = await db.execute<{ kind: string; ext: string }>(sql`
    select 'ledger' as kind, ext_books_id as ext from ledgers where company_id = ${companyId} and ext_books_id is not null
    union all
    select 'bank', ext_books_id from bank_transactions where company_id = ${companyId} and ext_books_id is not null`);
  const of = (kind: string) => new Set(result.rows.filter((r) => r.kind === kind).map((r) => r.ext));
  return { ledgers: of("ledger"), bankTransactions: of("bank") };
}

/** Export entries by ext id, with their non-bank lines as the importer would store them. */
function exportEntries(data: MercuryExport, workingBank: Set<string>): Map<string, ExportEntry> {
  const ledgers = new Map(data.ledgers.map((l) => [l.id, l]));
  const bank = new Set([...workingBank, ...data.transactions.map((t) => t.id)]);
  return new Map(
    data.journalEntries.map((e) => [e.id, { date: utcDate(e.datetime), lines: exportLines(e, ledgers, bank) }]),
  );
}

type ExportLedgers = Map<string, MercuryExport["ledgers"][number]>;

/** Debit-positive non-bank lines (zero amounts dropped; a line is a bank line only if its transaction is known). */
function exportLines(e: MercuryJournalEntry, ledgers: ExportLedgers, bank: Set<string>): LineKey[] {
  return e.lineEntries.flatMap((l) => {
    const txId = l.transactionId ?? l.transaction?.id;
    const amountCents = toCents(l.amount) * (l.debitCredit === "debit" ? 1n : -1n);
    if (amountCents === 0n || (txId && bank.has(txId))) return [];
    const ledger = ledgers.get(l.ledgerId);
    const line = { ledgerExtId: l.ledgerId, ledgerCode: ledger?.sortCode ?? "", ledgerName: ledger?.name ?? "" };
    return [{ ...line, amountCents }];
  });
}

/** Lines on ledgers the working books hold by ext id compare by that id; others by sort code. */
function compareKey(ledgerExtIds: Set<string>): (line: LineKey) => string {
  return (line) =>
    line.ledgerExtId && ledgerExtIds.has(line.ledgerExtId) ? `ext:${line.ledgerExtId}` : `code:${line.ledgerCode}`;
}

function sameLines(a: LineKey[], b: LineKey[], keyOf: (line: LineKey) => string): boolean {
  const multiset = (lines: LineKey[]) => lines.map((l) => `${keyOf(l)} ${l.amountCents}`).sort();
  const [x, y] = [multiset(a), multiset(b)];
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function classify(
  entry: WorkingEntry,
  theirs: ExportEntry | undefined,
  keyOf: (line: LineKey) => string,
  closeDate: string | null,
): MercuryChange | null {
  if (theirs && sameLines(entry.lines, theirs.lines, keyOf)) return null;
  const kind: MercuryChangeKind = !theirs ? "missingFromExport" : entry.edited ? "editedInApp" : "recategorized";
  return {
    extBooksId: entry.ext,
    entryId: entry.id,
    date: entry.date,
    description: entry.description,
    kind,
    ours: entry.lines,
    theirs: theirs?.lines ?? [],
    locked: closeDate !== null && entry.date <= closeDate,
  };
}

function newEntries(theirs: Map<string, ExportEntry>, ours: Map<string, WorkingEntry>) {
  const dates = [...theirs].filter(([ext]) => !ours.has(ext)).map(([, e]) => e.date);
  dates.sort();
  return { count: dates.length, firstDate: dates[0] ?? null, lastDate: dates.at(-1) ?? null };
}
