import { createHash } from "node:crypto";
import { and, between, eq, ne, sql } from "drizzle-orm";
import { daysBetween } from "../dates.ts";
import { importBatches, importRows } from "../db/schema.ts";
import type { DbOrTx, Tx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import { type BatchRecord, handledHeld, loadRows, type RowRecord } from "./batch-data.ts";
import { bookedCentsSql } from "./booked-cents.ts";
import { sameIdOtherAmount } from "./ofx/messages.ts";

const NOISE_WORDS = new Set(["POS", "DEBIT", "PURCHASE", "ACH", "CARD"]);

/**
 * Uppercase; card masks (`XXXX1234`, `****1234`), digit runs of 4 or more, `#`, `*` and punctuation removed; spaces
 * collapsed; the bank's noise words (POS, DEBIT, PURCHASE, ACH, CARD) dropped.
 */
export function normalizeDescription(s: string): string {
  return s
    .toUpperCase()
    .replace(/(?<![A-Z0-9])[X*•]{2,}\d{2,4}(?!\d)/g, " ")
    .replace(/\d{4,}/g, " ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w !== "" && !NOISE_WORDS.has(w))
    .join(" ");
}

/** sha256 of `sourceAccountId|date|amountCents|normalizeDescription(description)`. */
export function fingerprint(sourceAccountId: string, date: string, amountCents: Cents, description: string): string {
  const key = `${sourceAccountId}|${date}|${amountCents}|${normalizeDescription(description)}`;
  return createHash("sha256").update(key).digest("hex");
}

const tokens = (s: string): Set<string> => new Set(normalizeDescription(s).split(" ").filter(Boolean));

/** Token Jaccard of the normalized descriptions (0 when both are empty). */
export function similarity(a: string, b: string): number {
  const [x, y] = [tokens(a), tokens(b)];
  const shared = [...x].filter((t) => y.has(t)).length;
  const union = new Set([...x, ...y]).size;
  return union === 0 ? 0 : shared / union;
}

export interface Occurrence {
  fingerprint: string;
  occurrence: number;
}

/** Each live row's fingerprint and its 1-based count among the file's rows with the same fingerprint. */
export function occurrences(sourceAccountId: string, rows: readonly RowRecord[]): Map<string, Occurrence> {
  const seen = new Map<string, number>();
  const out = new Map<string, Occurrence>();
  for (const r of [...rows].filter((x) => !x.excluded).sort((a, b) => a.idx - b.idx)) {
    const fp = fingerprint(sourceAccountId, r.date, r.amountCents, r.description);
    const n = (seen.get(fp) ?? 0) + 1;
    seen.set(fp, n);
    out.set(r.id, { fingerprint: fp, occurrence: n });
  }
  return out;
}

interface Candidate extends Occurrence {
  key: string;
  bankTransactionId: string | null;
  importRowId: string | null;
  /** A held row of another batch that already has its prior-period correction. */
  correction: boolean;
  date: string;
  amountCents: Cents;
  description: string;
}

interface Window {
  from: string;
  to: string;
}

/**
 * The account's posted bank transactions in the window, at their books' amount (`bookedCentsSql`: an exported card
 * row's stored amount has the opposite sign): uploads carry their fingerprint, Mercury-export rows get one.
 * A Mercury API row is compared only with transactions that have no banking id: one with a banking id is either the
 * same transaction (matched exactly by id) or a different one, never a near match (two genuine $4.50 coffees).
 */
async function postedCandidates(tx: Tx, batch: BatchRecord, w: Window): Promise<Candidate[]> {
  const res = await tx.execute<{
    id: string;
    cents: string;
    description: string | null;
    fp: string | null;
    occ: number | null;
    date: string;
  }>(sql`
    select * from (
      select bt.id, ${bookedCentsSql(sql.raw("bt"))}::text as cents, bt.description, bt.fingerprint as fp,
        bt.fingerprint_occurrence as occ,
        coalesce((select e.entry_date from journal_lines l join journal_entries e on e.id = l.journal_entry_id
          where l.bank_transaction_id = bt.id limit 1), (bt.posted_at at time zone 'UTC')::date)::text as date
      from bank_transactions bt
      where bt.company_id = ${batch.companyId} and bt.source_account_id = ${batch.sourceAccountId}
        ${batch.format === "mercuryApi" ? sql`and bt.ext_bank_id is null` : sql``}) c
    where c.date between ${w.from} and ${w.to}
    order by c.id`);
  const counts = new Map<string, number>();
  return res.rows.map((r) => {
    const amountCents = BigInt(r.cents);
    const description = r.description ?? "";
    const fp = r.fp ?? fingerprint(batch.sourceAccountId, r.date, amountCents, description);
    const occ = r.occ ?? (counts.get(fp) ?? 0) + 1;
    if (r.occ === null) counts.set(fp, occ);
    const base = { key: `bt:${r.id}`, bankTransactionId: r.id, importRowId: null, correction: false };
    return { ...base, date: r.date, amountCents, description, fingerprint: fp, occurrence: occ };
  });
}

/**
 * Rows of the account's other batches in the window: rows of open (staged) batches that may still post (not
 * duplicates, held, skipped or excluded), and rows of any batch that carry a posted prior-period correction (so a
 * restaged copy of a corrected transaction is recognized). Occurrences are numbered within each row's own batch.
 */
async function rowCandidates(tx: Tx, batch: BatchRecord, w: Window): Promise<Candidate[]> {
  const found = await tx
    .select({ row: importRows, status: importBatches.status, format: importBatches.format })
    .from(importRows)
    .innerJoin(importBatches, eq(importBatches.id, importRows.batchId))
    .where(
      and(
        eq(importBatches.companyId, batch.companyId),
        eq(importBatches.sourceAccountId, batch.sourceAccountId),
        ne(importBatches.id, batch.id),
        eq(importRows.excluded, false),
        between(importRows.date, w.from, w.to),
      ),
    );
  const byBatch = new Map<string, { staged: boolean; rows: RowRecord[] }>();
  // A Mercury API row and another batch's Mercury API row are the same only by id (`bankIdMatches`).
  const comparable = found.filter((f) => batch.format !== "mercuryApi" || f.format !== "mercuryApi");
  for (const { row, status } of comparable) {
    const group = byBatch.get(row.batchId) ?? { staged: status === "staged", rows: [] };
    group.rows.push(row);
    byBatch.set(row.batchId, group);
  }
  return [...byBatch.values()].flatMap(({ staged, rows }) => {
    const occ = occurrences(batch.sourceAccountId, rows);
    return rows.filter((r) => r.postedEntryId !== null || (staged && mayPost(r))).map((r) => rowCandidate(r, occ));
  });
}

const mayPost = (r: RowRecord): boolean => r.status !== "duplicate" && r.status !== "held" && r.decision !== "skip";

const rowCandidate = (r: RowRecord, occ: Map<string, Occurrence>): Candidate => ({
  key: `row:${r.id}`,
  bankTransactionId: null,
  importRowId: r.id,
  correction: r.postedEntryId !== null,
  date: r.date,
  amountCents: r.amountCents,
  description: r.description,
  ...(occ.get(r.id) as Occurrence),
});

/** Mercury API rows only: the company's bank transactions, then rows staged by other sync batches, by Mercury id. */
async function bankIdMatches(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<Map<string, BankIdHit>> {
  const refs = [...new Set(rows.flatMap((r) => r.bankRef ?? []))];
  if (batch.format !== "mercuryApi" || refs.length === 0) return new Map();
  const list = sql.join(
    refs.map((r) => sql`${r}`),
    sql`, `,
  );
  const staged = await tx.execute<{ id: string; ref: string }>(sql`
    select r.id, r.bank_ref as ref from import_rows r join import_batches b on b.id = r.batch_id
    where b.company_id = ${batch.companyId} and b.format = 'mercuryApi' and b.status = 'staged' and b.id <> ${batch.id}
      and not r.excluded and r.status not in ('duplicate', 'held') and r.decision is distinct from 'skip'
      and r.bank_ref in (${list})`);
  const posted = await tx.execute<{ id: string; ref: string }>(sql`
    select id, ext_bank_id as ref from bank_transactions where company_id = ${batch.companyId} and ext_bank_id in (${list})`);
  return new Map([
    ...staged.rows.map((r): [string, BankIdHit] => [
      r.ref,
      { key: `row:${r.id}`, bankTransactionId: null, importRowId: r.id },
    ]),
    ...posted.rows.map((r): [string, BankIdHit] => [
      r.ref,
      { key: `bt:${r.id}`, bankTransactionId: r.id, importRowId: null },
    ]),
  ]);
}

interface BankIdHit {
  key: string;
  bankTransactionId: string | null;
  importRowId: string | null;
}

/** A row of an earlier bank-file batch carrying one of this batch's ids, with what R8 compares. */
interface EarlierFitid extends BankIdHit {
  ref: string;
  date: string;
  amountCents: Cents;
  posted: boolean;
}

/**
 * For an "ofx" batch: rows of the same account's earlier "ofx" batches (created before this one) that carry one of
 * `rows`' bank refs and are posted, or staged and may still post (as `rowCandidates`). Empty for any other format.
 * Dates and cents come back as text, so both drivers compare them the same way.
 */
async function earlierFitids(db: DbOrTx, batch: BatchRecord, rows: RowRecord[]): Promise<EarlierFitid[]> {
  const refs = [...new Set(rows.flatMap((r) => r.bankRef ?? []))];
  if (batch.format !== "ofx" || refs.length === 0) return [];
  const list = sql.join(
    refs.map((r) => sql`${r}`),
    sql`, `,
  );
  const res = await db.execute<{ id: string; ref: string; date: string; cents: string; bt: string | null }>(sql`
    select r.id, r.bank_ref as ref, r.date::text as date, r.amount_cents::text as cents,
      r.posted_bank_transaction_id as bt
    from import_rows r join import_batches b on b.id = r.batch_id
    where b.company_id = ${batch.companyId} and b.source_account_id = ${batch.sourceAccountId}
      and b.format = 'ofx' and b.id <> ${batch.id}
      and b.created_at < (select created_at from import_batches where id = ${batch.id})
      and r.bank_ref in (${list})
      and ((b.status = 'posted' and r.posted_bank_transaction_id is not null)
        or (b.status = 'staged' and not r.excluded and r.status not in ('duplicate', 'held')
          and r.decision is distinct from 'skip'))
    order by r.id`);
  return res.rows.map((r) => ({
    ref: r.ref,
    date: r.date,
    amountCents: BigInt(r.cents),
    posted: r.bt !== null,
    ...(r.bt !== null
      ? { key: `bt:${r.bt}`, bankTransactionId: r.bt, importRowId: null }
      : { key: `row:${r.id}`, bankTransactionId: null, importRowId: r.id }),
  }));
}

/**
 * For an "ofx" batch: this batch's row id → the earlier row of the same account it repeats, only when the bank ref,
 * the date and the amount are all the same (R8; a same id on another date is left to the fingerprint matcher). A
 * posted earlier row wins over a staged one. Keyed by row id: one ref can hit rows in several earlier batches.
 */
async function fitidMatches(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<Map<string, BankIdHit>> {
  const earlier = byRef(await earlierFitids(tx, batch, rows));
  const out = new Map<string, BankIdHit>();
  for (const r of rows) {
    const same = sameDay(earlier, r).filter((e) => e.amountCents === r.amountCents);
    const hit = same.find((e) => e.posted) ?? same[0];
    if (hit) out.set(r.id, { key: hit.key, bankTransactionId: hit.bankTransactionId, importRowId: hit.importRowId });
  }
  return out;
}

/** Earlier bank-file rows grouped by bank ref, so each row looks up only its own id's hits (linear, not rows × hits). */
function byRef(earlier: EarlierFitid[]): Map<string, EarlierFitid[]> {
  const out = new Map<string, EarlierFitid[]>();
  for (const e of earlier) {
    const list = out.get(e.ref);
    if (list) list.push(e);
    else out.set(e.ref, [e]);
  }
  return out;
}

/** The earlier rows carrying this row's bank ref on this row's date (R8 then compares the amount). */
const sameDay = (earlier: Map<string, EarlierFitid[]>, r: RowRecord): EarlierFitid[] =>
  (r.bankRef === null ? [] : (earlier.get(r.bankRef) ?? [])).filter((e) => e.date === r.date);

/**
 * For an "ofx" batch: one R8 warning per live row whose bank ref matches an earlier bank-file row of the same account
 * on the same date with a different amount, unless an earlier row also has the same amount (then the row is that
 * row's duplicate; another batch reusing the id, as per-file numbering does, is no conflict). Computed live by the
 * review; writes nothing. Empty for any other format.
 */
export async function fitidAmountWarnings(db: DbOrTx, batch: BatchRecord, rows: RowRecord[]): Promise<string[]> {
  const live = rows.filter((r) => !r.excluded && r.bankRef !== null);
  const earlier = byRef(await earlierFitids(db, batch, live));
  return live
    .filter((r) => {
      const same = sameDay(earlier, r);
      return same.length > 0 && same.every((e) => e.amountCents !== r.amountCents);
    })
    .map((r) => sameIdOtherAmount(r.date));
}

export interface DedupeMatch {
  key: string;
  bankTransactionId: string | null;
  importRowId: string | null;
  kind: "duplicate" | "probableDuplicate";
  /** The match is an earlier prior-period correction of the same transaction. */
  correction: boolean;
}

interface Pair extends DedupeMatch {
  row: RowRecord;
  score: number;
}

function pairsFor(row: RowRecord, own: Occurrence, candidates: Candidate[]): Pair[] {
  const pairs: Pair[] = [];
  for (const c of candidates) {
    if (c.amountCents !== row.amountCents) continue;
    const days = Math.abs(daysBetween(row.date, c.date));
    if (days > 3) continue;
    const ids = {
      row,
      key: c.key,
      bankTransactionId: c.bankTransactionId,
      importRowId: c.importRowId,
      correction: c.correction,
    };
    if (c.fingerprint === own.fingerprint && c.occurrence === own.occurrence) {
      pairs.push({ ...ids, kind: "duplicate", score: 2 });
      continue;
    }
    const sim = similarity(row.description, c.description);
    if (days <= 1 || sim >= 0.5) pairs.push({ ...ids, kind: "probableDuplicate", score: 1 + sim / 2 - days / 10 });
  }
  return pairs;
}

/** Greedy by score: each row takes its best free candidate, and each candidate is claimed by one row at most. */
function assign(pairs: Pair[]): Pair[] {
  pairs.sort((a, b) => b.score - a.score || a.row.idx - b.row.idx || a.key.localeCompare(b.key));
  const claimed = new Set<string>();
  const done = new Set<string>();
  const won: Pair[] = [];
  for (const p of pairs) {
    if (claimed.has(p.key) || done.has(p.row.id)) continue;
    claimed.add(p.key);
    done.add(p.row.id);
    won.push(p);
  }
  return won;
}

/** Each live row's match among what the books and the account's other batches hold now (greedy, one-to-one). */
async function matchRows(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<Pair[]> {
  // Held rows are checked too ("already in the books"); rows the user already corrected or dismissed are not.
  const live = rows.filter((r) => !r.excluded && !handledHeld(r));
  if (live.length === 0) return [];
  const dates = live.map((r) => r.date).sort();
  const w = { from: addDays(dates[0] ?? "", -3), to: addDays(dates.at(-1) ?? "", 3) };
  const candidates = [...(await postedCandidates(tx, batch, w)), ...(await rowCandidates(tx, batch, w))];
  const own = occurrences(batch.sourceAccountId, rows);
  const byBankId = await bankIdMatches(tx, batch, live);
  const byFitid = await fitidMatches(tx, batch, live);
  const pairs = live.flatMap((row) => {
    const hit = (row.bankRef ? byBankId.get(row.bankRef) : undefined) ?? byFitid.get(row.id);
    const banked: Pair[] = hit ? [{ row, ...hit, kind: "duplicate", correction: false, score: 3 }] : [];
    return [...banked, ...pairsFor(row, own.get(row.id) as Occurrence, candidates)];
  });
  return assign(pairs);
}

/**
 * What row `rowId` of the batch matches in the books right now, computed fresh (never from the stored analysis, which
 * may predate a correction in another batch). Null when nothing matches.
 */
export async function liveMatch(tx: Tx, batch: BatchRecord, rowId: string): Promise<DedupeMatch | null> {
  // The row itself is checked as if not yet handled (a dismissed row may still be corrected after this check).
  const rows = (await loadRows(tx, batch.id)).map((r) =>
    r.id === rowId ? { ...r, postedEntryId: null, dismissed: false } : r,
  );
  const hit = (await matchRows(tx, batch, rows)).find((p) => p.row.id === rowId);
  if (!hit) return null;
  const { row: _row, score: _score, ...match } = hit;
  return match;
}

/**
 * Flags rows the books (or another staged statement of the account) already hold: a Mercury API row whose
 * transaction id is already booked, or the same fingerprint and occurrence, is a `duplicate` (default skip); the
 * same amount within 3 days at similarity ≥ 0.5, or within 1 day at any similarity, is a `probableDuplicate`
 * (the user decides). A held row keeps its status and only records the match. A row matching a held row that was
 * corrected in an earlier batch is that correction's duplicate. Never silent: every flag is shown in the review.
 */
export async function dedupeAnalysis(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void> {
  for (const p of await matchRows(tx, batch, rows)) {
    // A held row stays held (it never posts); its match only says it is already in the books.
    if (p.row.status !== "held") p.row.status = p.kind;
    p.row.duplicateOfBankTransactionId = p.bankTransactionId;
    p.row.duplicateOfImportRowId = p.importRowId;
  }
}
