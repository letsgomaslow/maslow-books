// Mercury Books' categorization of synced transactions, read daily until Books ends (Dec 31, 2026), so the shadow
// comparison can measure our categories against Mercury's. Only a 404 means Books has ended (ruling P19).
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies, ledgers, mercuryBooksCategorizations, mercurySyncState } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { toCents } from "../money.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { loadMercuryCompany, MercuryError } from "./errors.ts";

/** The last day Mercury Books exists: the daily pull stops after it and the comparison is final. */
export const MERCURY_BOOKS_END = "2026-12-31";

/** The export script's request, so the comparison sees what the export saw. */
const EXPAND = ["lineEntries", "lineEntriesTransactions", "autocatResult"];

interface BooksLine {
  id?: string;
  amount: number | string;
  debitCredit: "debit" | "credit";
  ledgerId: string;
  ledgerName?: string | null;
  transactionId?: string | null;
  transaction?: { id?: string; externalMetadataId?: string | null } | null;
}

interface BooksEntry {
  id: string;
  reviewStatus?: string | null;
  autocatResult?: { method?: string | null; confidence?: number | null } | null;
  lineEntries?: BooksLine[] | null;
}

export type CategorizationLine = (typeof mercuryBooksCategorizations.$inferInsert)["lines"][number];
type CategorizationRow = Omit<typeof mercuryBooksCategorizations.$inferInsert, "companyId">;

const signed = (l: BooksLine): bigint => toCents(l.amount) * (l.debitCredit === "debit" ? 1n : -1n);

/** The working ledgers by Mercury Books id (the export brought them in with their Books ids). */
async function ledgersByBooksId(db: DbOrTx, companyId: string): Promise<Map<string, { id: string; name: string }>> {
  const rows = await db
    .select({ id: ledgers.id, name: ledgers.name, ext: ledgers.extBooksId })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), isNotNull(ledgers.extBooksId)));
  return new Map(rows.map((r) => [r.ext ?? "", { id: r.id, name: r.name }]));
}

/**
 * One row per bank line with a banking id (`transaction.externalMetadataId`): Mercury's other lines are its
 * categorization, mapped to working ledgers by Books id (a ledger the working chart lacks keeps its name, id null).
 */
export function categorizationsOf(
  e: BooksEntry,
  byBooksId: Map<string, { id: string; name: string }>,
): CategorizationRow[] {
  const lines = e.lineEntries ?? [];
  const bank = lines.filter((l) => l.transaction?.externalMetadataId);
  const others = lines.filter((l) => !l.transaction?.externalMetadataId && !l.transactionId);
  const mapped: CategorizationLine[] = others.flatMap((l) => {
    const cents = signed(l);
    if (cents === 0n) return [];
    const working = byBooksId.get(l.ledgerId);
    const ledgerName = working?.name ?? l.ledgerName ?? "Unknown Mercury ledger";
    return [{ ledgerExtId: l.ledgerId, ledgerId: working?.id ?? null, ledgerName, amountCents: cents.toString() }];
  });
  return bank.map((b) => ({
    mercuryTxnId: b.transaction?.externalMetadataId ?? "",
    booksEntryId: e.id,
    lines: mapped,
    method: e.autocatResult?.method ?? null,
    confidence: e.autocatResult?.confidence ?? null,
    reviewStatus: e.reviewStatus ?? null,
    source: "booksApi" as const,
  }));
}

/** Upserts the rows; returns how many were new or changed (an unchanged pull writes nothing). */
export async function storeCategorizations(tx: Tx, companyId: string, rows: CategorizationRow[]): Promise<number> {
  let changed = 0;
  for (const r of rows) {
    const result = await tx
      .insert(mercuryBooksCategorizations)
      .values({ companyId, ...r })
      .onConflictDoUpdate({
        target: [mercuryBooksCategorizations.companyId, mercuryBooksCategorizations.mercuryTxnId],
        set: { ...r, fetchedAt: sql`now()` },
        setWhere: sql`(${mercuryBooksCategorizations.lines}, ${mercuryBooksCategorizations.method},
          ${mercuryBooksCategorizations.confidence}, ${mercuryBooksCategorizations.reviewStatus},
          ${mercuryBooksCategorizations.source}) is distinct from
          (excluded.lines, excluded.method, excluded.confidence, excluded.review_status, excluded.source)`,
      })
      .returning({ id: mercuryBooksCategorizations.mercuryTxnId });
    changed += result.length;
  }
  return changed;
}

/** `endedOn`: a date freezes the comparison, null lifts a freeze (Books answered after all), undefined keeps it. */
async function recordPull(
  db: DbOrTx,
  companyId: string,
  state: { booksPull: "ok" | "forbidden"; endedOn?: string | null },
) {
  const set = { booksPull: state.booksPull, ...(state.endedOn !== undefined ? { booksEndedOn: state.endedOn } : {}) };
  await db
    .insert(mercurySyncState)
    .values({ companyId, ...set })
    .onConflictDoUpdate({ target: mercurySyncState.companyId, set });
}

/** A 404 records Books' end (the comparison freezes as of `on`); a 403 only pauses the pull. Audited either way. */
async function stopPull(db: BooksDb, companyId: string, ended: boolean, on: string) {
  await db.transaction(async (tx) => {
    await writeAudit(tx, companyId, {
      actor: "mercury-sync",
      action: ended ? "mercury.books_ended" : "mercury.books_forbidden",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { on },
    });
    await recordPull(tx, companyId, ended ? { booksPull: "ok", endedOn: on } : { booksPull: "forbidden" });
  });
  return ended ? ("booksEnded" as const) : ("forbidden" as const);
}

/**
 * Reads Mercury Books' journal entries for `from`–`to` (`GET /books/journal-entries`, Books paging) and stores each
 * synced transaction's categorization by banking id. A 404 means Books has ended: the comparison freezes as of `to`
 * (`stopped: 'booksEnded'`); a 403 pauses the pull and is reported, never taken as the end (`stopped: 'forbidden'`).
 */
export async function pullMercuryBooks(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  window: { from: string; to: string },
): Promise<{ fetched: number; stopped: "booksEnded" | "forbidden" | null }> {
  await loadMercuryCompany(db, companyId);
  const query = {
    startDate: window.from,
    endDate: window.to,
    expand: EXPAND,
    limit: 1000,
    journalEntrySort: "dateTimeAsc",
  };
  let entries: BooksEntry[];
  try {
    entries = await client.getAllBooks<BooksEntry>("/books/journal-entries", query, "journalEntries");
  } catch (e) {
    if (!(e instanceof MercuryApiError) || (e.code !== "NOT_FOUND" && e.code !== "FORBIDDEN")) throw e;
    return { fetched: 0, stopped: await stopPull(db, companyId, e.code === "NOT_FOUND", window.to) };
  }
  const byBooksId = await ledgersByBooksId(db, companyId);
  const rows = entries.flatMap((e) => categorizationsOf(e, byBooksId));
  await db.transaction(async (tx) => {
    const changed = await storeCategorizations(tx, companyId, rows);
    // Books answered: a 404 seen earlier (a wrong path or scope) wasn't its end.
    await recordPull(tx, companyId, { booksPull: "ok", endedOn: null });
    if (changed === 0) return;
    await writeAudit(tx, companyId, {
      actor: "mercury-sync",
      action: "mercury.books_pull",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { from: window.from, to: window.to, changed },
    });
  });
  return { fetched: rows.length, stopped: null };
}

/** The mirror company's entries for the working company's synced banking ids that no pull stored yet. */
async function mirrorRows(db: DbOrTx, companyId: string, mirrorCompanyId: string) {
  const res = await db.execute<{
    ext: string;
    entry: string;
    books_entry: string | null;
    method: string | null;
    confidence: number | null;
    review: string;
  }>(sql`
    select wb.ext_bank_id as ext, me.id as entry, me.ext_books_id as books_entry,
      coalesce(ac.method, me.categorization_method) as method, ac.confidence::float8 as confidence,
      me.review_status as review
    from bank_transactions wb
    join bank_transactions mb on mb.company_id = ${mirrorCompanyId} and mb.ext_bank_id = wb.ext_bank_id
    join journal_lines ml on ml.bank_transaction_id = mb.id
    join journal_entries me on me.id = ml.journal_entry_id
    left join lateral (select a.method, a.confidence from autocat_results a
      where a.journal_entry_id = me.id and a.source = 'mercury' order by a.created_at desc limit 1) ac on true
    where wb.company_id = ${companyId} and wb.import_batch_id is not null and wb.ext_bank_id is not null
      and not exists (select 1 from mercury_books_categorizations c
        where c.company_id = ${companyId} and c.mercury_txn_id = wb.ext_bank_id)`);
  return res.rows;
}

async function mirrorLines(db: DbOrTx, entryId: string, byBooksId: Map<string, { id: string; name: string }>) {
  const lines = await db.execute<{ ext: string | null; name: string; cents: string }>(sql`
    select lg.ext_books_id as ext, lg.name, l.amount_cents::text as cents from journal_lines l
    join ledgers lg on lg.id = l.ledger_id
    where l.journal_entry_id = ${entryId} and l.bank_transaction_id is null order by l.sort_order`);
  return lines.rows.map((l): CategorizationLine => {
    const working = l.ext ? byBooksId.get(l.ext) : undefined;
    return {
      ledgerExtId: l.ext ?? "",
      ledgerId: working?.id ?? null,
      ledgerName: working?.name ?? l.name,
      amountCents: l.cents,
    };
  });
}

/**
 * After the Dec 28 mirror refresh: categorizations a daily pull missed are filled from the mirror's entries for the
 * same banking ids (`source 'mirror'`), so the final comparison covers every synced day. Reads the mirror; writes
 * only the working company's comparison rows (audited `mercury.books_backfill`).
 */
export async function backfillFromMirror(
  db: BooksDb,
  companyId: string,
  mirrorCompanyId: string,
): Promise<{ filled: number }> {
  await loadMercuryCompany(db, companyId);
  const [mirror] = await db.select({ kind: companies.kind }).from(companies).where(eq(companies.id, mirrorCompanyId));
  if (mirror?.kind !== "mirror")
    throw new MercuryError("NOT_A_WORKING_COMPANY", "Backfill reads only the Mercury mirror");
  const byBooksId = await ledgersByBooksId(db, companyId);
  const rows: CategorizationRow[] = [];
  for (const r of await mirrorRows(db, companyId, mirrorCompanyId)) {
    const lines = await mirrorLines(db, r.entry, byBooksId);
    const { method, confidence } = r;
    rows.push({
      mercuryTxnId: r.ext,
      booksEntryId: r.books_entry ?? r.entry,
      lines,
      method,
      confidence,
      reviewStatus: r.review,
      source: "mirror",
    });
  }
  if (rows.length === 0) return { filled: 0 };
  await db.transaction(async (tx) => {
    await storeCategorizations(tx, companyId, rows);
    await writeAudit(tx, companyId, {
      actor: "mercury-sync",
      action: "mercury.books_backfill",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { mirrorCompanyId, filled: rows.length },
    });
  });
  return { filled: rows.length };
}
