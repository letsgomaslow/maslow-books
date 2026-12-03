// Internal to the sync: applying transitions (one transaction: staged rows and snapshots together), reconciling the
// snapshots with what the import pipeline did, and auto-posting the batches the gate allows.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { importBatches, importRows, mercuryTransactions } from "../db/schema.ts";
import { analyzeBatch } from "../import/analyses.ts";
import { loadBatch } from "../import/batch-data.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { ImportGateError } from "../import/errors.ts";
import { postBatch } from "../import/post.ts";
import { getBatchReview } from "../import/review.ts";
import { stageRows } from "../import/stage.ts";
import type { NormalizedRow } from "../import/types.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { flagBookedDifferences, type ReviewNote, reopenRaised, reviewOf, settleHandled } from "./review-state.ts";
import { snapshotOf, type TxnSnapshot } from "./snapshots.ts";
import type { ReadyAccount, Unplaced } from "./sync-fetch.ts";
import { type KnownTxn, type MercuryTxnState, type Transition, transition } from "./transitions.ts";

type TxnRow = typeof mercuryTransactions.$inferInsert;

/** A duplicate (settled, or under review) of a transaction the sync didn't book itself: its date isn't compared. */
const duplicateOf = (r: { state: MercuryTxnState; review: ReviewNote | null }): boolean =>
  r.state === "duplicate" || r.review?.settled === "duplicate";

async function knownTxns(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, KnownTxn>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<{
    id: string;
    state: MercuryTxnState;
    hash: string;
    row: string | null;
    cents: string | null;
    date: string | null;
    review: ReviewNote | null;
  }>(sql`
    select mt.mercury_id as id, mt.state, mt.content_hash as hash, mt.import_row_id as row,
      ${bookedCentsSql(sql.raw("bt"))}::text as cents, mt.review,
      (select e.entry_date::text from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.bank_transaction_id = bt.id limit 1) as date
    from mercury_transactions mt left join bank_transactions bt on bt.id = mt.bank_transaction_id
    where mt.company_id = ${companyId} and mt.mercury_id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})`);
  return new Map(
    res.rows.map((r) => [
      r.id,
      {
        state: r.state,
        contentHash: r.hash,
        importRowId: r.row,
        booked: r.cents === null ? null : { amountCents: BigInt(r.cents), date: duplicateOf(r) ? null : r.date },
        settled: r.review?.settled ?? null,
      },
    ]),
  );
}

const snapshotColumns = (s: TxnSnapshot, card: boolean) => ({
  mercuryAccountId: s.fetchedFrom,
  cardId: card ? s.bookTo : null,
  kind: s.kind,
  status: s.status,
  amountCents: s.amountCents,
  postedAt: s.postedAt ? new Date(s.postedAt) : null,
  createdAtMercury: s.createdAt ? new Date(s.createdAt) : null,
  counterpartyName: s.counterpartyName,
  bankDescription: s.bankDescription,
  note: s.note,
  related: s.related,
  contentHash: s.contentHash,
  lastSeenAt: new Date(),
});

async function upsertTxn(tx: Tx, companyId: string, values: Omit<TxnRow, "companyId">): Promise<void> {
  const { mercuryId: _id, ...set } = values;
  await tx
    .insert(mercuryTransactions)
    .values({ companyId, ...values })
    .onConflictDoUpdate({ target: [mercuryTransactions.companyId, mercuryTransactions.mercuryId], set });
}

/** A stale staged copy leaves its batch (excluded, audited); the batch is analyzed again without it. */
async function unstage(tx: Tx, companyId: string, rowId: string, actor: string): Promise<void> {
  const [row] = await tx.update(importRows).set({ excluded: true }).where(eq(importRows.id, rowId)).returning();
  if (!row) return;
  await writeAudit(tx, companyId, {
    actor,
    action: "import.edit_row",
    entityType: "import_row",
    entityId: rowId,
    after: { batchId: row.batchId, excluded: true, reason: "Mercury changed this transaction before it posted" },
  });
  await analyzeBatch(tx, await loadBatch(tx, companyId, row.batchId));
}

export interface Planned {
  snap: TxnSnapshot;
  step: Transition;
}

const settledOf = (known: KnownTxn | undefined): MercuryTxnState =>
  known?.state === "reviewNeeded" ? (known.settled ?? "posted") : (known?.state ?? "posted");

/** The snapshot row for a planned step (staged rows get their import row id afterwards). */
function rowFor(p: Planned, known: KnownTxn | undefined, card: boolean): Omit<TxnRow, "companyId"> | null {
  const base = { mercuryId: p.snap.mercuryId, ...snapshotColumns(p.snap, card) };
  switch (p.step.kind) {
    case "none":
      return null;
    case "record":
      return { ...base, state: p.step.state, importRowId: null, review: null };
    case "stage":
      return { ...base, state: "staged", review: null };
    case "refresh":
      return { ...base, state: p.step.state, ...(p.step.state === "reviewNeeded" ? {} : { review: null }) };
    case "changed":
      return { ...base, state: "reviewNeeded", review: reviewOf(p.snap, p.step.changes, settledOf(known)) };
  }
}

/** Rows of one account's batch, in date order: `bankRef` is the Mercury id, `relatedRefs` Mercury's links. */
function normalized(snaps: TxnSnapshot[]): NormalizedRow[] {
  const sorted = [...snaps].sort(
    (a, b) => (a.postedDate ?? "").localeCompare(b.postedDate ?? "") || a.mercuryId.localeCompare(b.mercuryId),
  );
  return sorted.map((s, index) => ({
    index,
    date: s.postedDate ?? "",
    description: s.description,
    amountCents: s.booksCents,
    runningBalanceCents: null,
    bankRef: s.mercuryId,
    relatedRefs: s.related,
    page: null,
  }));
}

const NO_BALANCES = { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null };

/** One batch per account (`format 'mercuryApi'`), staged through the same analyses as a file. */
async function stageAccount(tx: Tx, companyId: string, account: ReadyAccount, snaps: TxnSnapshot[], actor: string) {
  const rows = normalized(snaps);
  const dates = rows.map((r) => r.date);
  const { batchId } = await stageRows(
    tx,
    companyId,
    {
      sourceAccountId: account.sourceAccountId,
      statementKind: account.row.source === "credit" ? "card" : "bank",
      format: "mercuryApi",
      extractor: "mercuryApi",
      rows,
      balances: { ...NO_BALANCES, periodStart: dates[0] ?? null, periodEnd: dates.at(-1) ?? null },
    },
    actor,
  );
  const staged = await tx.select().from(importRows).where(eq(importRows.batchId, batchId));
  return new Map(staged.map((r) => [r.bankRef ?? "", r.id]));
}

export interface ApplyInput {
  accounts: ReadyAccount[];
  snapshots: TxnSnapshot[];
  unplaced: Unplaced[];
}

/** Plans every transaction's step, then stages and records them in one transaction (an interrupted run re-runs). */
export async function applyTransitions(db: BooksDb, companyId: string, input: ApplyInput, actor: string) {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const known = await knownTxns(
      tx,
      companyId,
      input.snapshots.map((s) => s.mercuryId),
    );
    const planned: Planned[] = input.snapshots.map((snap) => ({
      snap,
      step: transition(known.get(snap.mercuryId) ?? null, snap),
    }));
    for (const p of planned) {
      const step = p.step;
      if ((step.kind === "stage" || step.kind === "record") && step.unstageRowId) {
        await unstage(tx, companyId, step.unstageRowId, actor);
      }
    }
    const rowIds = new Map<string, string>();
    for (const account of input.accounts) {
      const snaps = planned.filter((p) => p.step.kind === "stage" && p.snap.bookTo === account.row.mercuryAccountId);
      if (snaps.length === 0) continue;
      for (const [ref, id] of await stageAccount(
        tx,
        companyId,
        account,
        snaps.map((p) => p.snap),
        actor,
      ))
        rowIds.set(ref, id);
    }
    const credit = new Set(input.accounts.filter((a) => a.row.source === "credit").map((a) => a.row.mercuryAccountId));
    for (const p of planned) {
      const values = rowFor(p, known.get(p.snap.mercuryId), credit.has(p.snap.bookTo));
      if (!values) continue;
      await upsertTxn(
        tx,
        companyId,
        p.step.kind === "stage" ? { ...values, importRowId: rowIds.get(p.snap.mercuryId) ?? null } : values,
      );
    }
    await recordUnplaced(tx, companyId, input.unplaced, known);
    await reopenRaised(tx, companyId);
    return planned;
  });
}

/** A card row the sync can't place waits for the owner (never posted to the account it was listed under). */
async function recordUnplaced(tx: Tx, companyId: string, unplaced: Unplaced[], known: Map<string, KnownTxn>) {
  for (const u of unplaced) {
    if (known.has(u.txn.id)) continue;
    const amountCents =
      snapshotOf(u.txn, { fetchedFrom: u.fetchedFrom, bookTo: u.fetchedFrom, sign: "asIs" })?.amountCents ?? 0n;
    const review: ReviewNote = { summary: u.reason, reason: u.reason };
    await upsertTxn(tx, companyId, {
      mercuryId: u.txn.id,
      mercuryAccountId: u.fetchedFrom,
      kind: u.txn.kind ?? null,
      status: u.txn.status ?? null,
      amountCents,
      contentHash: "unplaced",
      state: "reviewNeeded",
      review,
    });
  }
}

/** Per account the sync books to: what the pipeline did with this run's (and leftover) staged rows. */
export type Settled = Map<string, { posted: number; duplicate: number; held: number; skipped: number }>;

type Outcome = "posted" | "duplicate" | "held" | "skipped";

/**
 * Snapshots still `staged` whose batch has left the queue take the import row's outcome; a posted transaction whose
 * bank transaction is gone (its batch undone) is `skipped`. Idempotent: run at the start and after posting.
 */
export async function reconcile(db: BooksDb, companyId: string): Promise<Settled> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const res = await tx.execute<{ id: string; book_to: string; outcome: Outcome; bt: string | null }>(sql`
      select mt.mercury_id as id, coalesce(mt.card_id, mt.mercury_account_id) as book_to,
        case when b.status in ('discarded', 'undone') or r.excluded then 'skipped'
          when r.posted_bank_transaction_id is not null then 'posted'
          when r.status in ('duplicate', 'probableDuplicate') then 'duplicate'
          when r.status = 'held' then 'held' else 'skipped' end as outcome,
        coalesce(r.posted_bank_transaction_id, r.duplicate_of_bank_transaction_id) as bt
      from mercury_transactions mt
      join import_rows r on r.id = mt.import_row_id
      join import_batches b on b.id = r.batch_id
      where mt.company_id = ${companyId} and mt.state = 'staged' and b.status <> 'staged'`);
    const settled: Settled = new Map();
    await settleHandled(tx, companyId);
    for (const r of res.rows) {
      await tx
        .update(mercuryTransactions)
        .set({ state: r.outcome, bankTransactionId: r.outcome === "skipped" ? null : r.bt })
        .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, r.id)));
      const c = settled.get(r.book_to) ?? { posted: 0, duplicate: 0, held: 0, skipped: 0 };
      c[r.outcome]++;
      settled.set(r.book_to, c);
    }
    await flagBookedDifferences(
      tx,
      companyId,
      res.rows.filter((r) => r.outcome === "posted" || r.outcome === "duplicate").map((r) => r.id),
    );
    await reopenRaised(tx, companyId);
    await tx.execute(sql`update mercury_transactions mt set state = 'skipped', bank_transaction_id = null, review = null
      where mt.company_id = ${companyId} and mt.state in ('posted', 'reviewNeeded') and mt.bank_transaction_id is not null
        and not exists (select 1 from bank_transactions bt where bt.id = mt.bank_transaction_id)`);
    return settled;
  });
}

/**
 * Posts every staged sync batch of a ready account that the gate allows: no undecided rows, and a tie-out that is
 * `tiesOut` or `notVerifiable` (no closed statement covers a sync window). Others wait for the owner's review.
 */
export async function autoPost(db: BooksDb, companyId: string, accounts: ReadyAccount[], actor: string) {
  const ready = accounts.map((a) => a.sourceAccountId);
  if (ready.length === 0) return;
  const batches = await db
    .select({ id: importBatches.id })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.format, "mercuryApi"),
        eq(importBatches.status, "staged"),
        inArray(importBatches.sourceAccountId, ready),
      ),
    )
    .orderBy(asc(importBatches.createdAt), asc(importBatches.id));
  for (const { id } of batches) {
    const review = await getBatchReview(db, companyId, id);
    const verified = review.tieOut.status === "tiesOut" || review.tieOut.status === "notVerifiable";
    if (!review.canPost || !verified) continue;
    try {
      await postBatch(db, companyId, id, actor);
    } catch (e) {
      // Another post took a transfer's other side meanwhile: the batch waits for review.
      if (!(e instanceof ImportGateError)) throw e;
    }
  }
}
