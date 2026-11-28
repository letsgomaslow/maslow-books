// What Settings and the header show about the daily sync. Reads only the database: never calls Mercury.
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { CategorizeOutcome } from "../categorize/categorize.ts";
import {
  companies,
  importBatches,
  importRows,
  mercuryConnections,
  mercurySyncRuns,
  mercurySyncState,
  sourceAccounts,
} from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { listMercuryAccounts, type MercuryAccountView, type UnansweredAccount } from "./accounts.ts";
import type { InvoiceSyncResult } from "./invoices-sync.ts";
import {
  type InvoiceRunOutcome,
  type SyncAccountResult,
  type SyncAccountStatus,
  type SyncPhase,
  syncPhase,
} from "./sync.ts";

/**
 * What the latest daily run's invoice sync did, at the run's end: its counts and skipped invoices, Mercury's refusal,
 * or a failure. A failure carries no diagnostic here (it may name what was sent; the run keeps it server-side).
 */
export interface LastInvoiceSync {
  at: Date;
  outcome: InvoiceSyncResult | { status: "error" };
}

/** A staged Mercury batch the owner can check and post: where to go (`batchId`) and how many rows still wait. */
export interface ReviewBatch {
  batchId: string;
  sourceAccountId: string;
  accountName: string;
  rows: number;
}

export interface MercurySyncStatus {
  /** The latest run; `ok` null while it runs (or if it was interrupted), `message` its failure in words. */
  lastRun: {
    id: string;
    startedAt: Date;
    finishedAt: Date | null;
    ok: boolean | null;
    message: string | null;
    /** Why a failed run stopped (`INVALID_TOKEN`, ...): the UI words it plainly by this code; null for an old run. */
    errorCode: string | null;
  } | null;
  lastOkAt: Date | null;
  /** When the daily schedule runs again: `SYNC_DUE_MS` (20 h) after the last good sync; null before the first. */
  nextRunAfter: Date | null;
  /** Every synced or reported account: its current status, with the last run's counts. */
  accounts: SyncAccountResult[];
  /** Synced batches waiting for the owner's review, by account name; `pendingReviewBatches` is their count. */
  pendingReviewBatches: number;
  reviewBatches: ReviewBatch[];
  /** Null before a run that synced invoices (or when the latest run stopped before them). */
  lastInvoiceSync: LastInvoiceSync | null;
  /** The run in progress in this process: its bank part (`sync`), or the categorize step after "Synced"; else null. */
  running: SyncPhase | null;
  /** What the latest run's categorize step did; null while it runs, after a failed run, or before any. */
  lastCategorize: CategorizeOutcome | null;
}

/**
 * A business is due for the daily sync when it has never synced OK, or its last good sync is this old or older (20
 * hours, so a Mac that slept catches up the same day). The scheduler and `nextRunAfter` share it.
 */
export const SYNC_DUE_MS = 20 * 3_600_000;

const statusNow = (a: MercuryAccountView): SyncAccountStatus | null => {
  if (a.syncState === "ignored") return null;
  if (a.syncState === "unmapped") return "needsMapping";
  return a.syncState === "ready" ? "synced" : "paused";
};

const zero = (a: MercuryAccountView, status: SyncAccountStatus): SyncAccountResult => ({
  mercuryAccountId: a.mercuryAccountId,
  name: a.name,
  status,
  fetched: 0,
  posted: 0,
  pending: 0,
  duplicates: 0,
  held: 0,
  needsReview: 0,
});

/** Accounts as they stand now (a newly paused or mapped account shows at once), with the last run's counts. */
function accountsOf(views: MercuryAccountView[], last: SyncAccountResult[]): SyncAccountResult[] {
  const ran = new Map(last.map((a) => [a.mercuryAccountId, a]));
  return views.flatMap((v) => {
    const now = statusNow(v);
    if (now === null) return [];
    const prior = ran.get(v.mercuryAccountId);
    const kept = prior?.status === "error" || prior?.status === "awaitingStatement";
    const status = now === "synced" && kept && prior ? prior.status : now;
    return [{ ...(prior ?? zero(v, now)), name: v.name, status }];
  });
}

type Run = typeof mercurySyncRuns.$inferSelect;

/** The latest run's invoice outcome, without an error's diagnostic. */
function lastInvoiceSyncOf(run: Run | undefined): LastInvoiceSync | null {
  const stored = run?.counts as { invoices?: InvoiceRunOutcome } | unknown[] | null | undefined;
  if (!run || !stored || Array.isArray(stored) || !stored.invoices) return null;
  const outcome = stored.invoices.status === "error" ? { status: "error" as const } : stored.invoices;
  return { at: run.finishedAt ?? run.startedAt, outcome };
}

/** The latest run's categorize outcome, from its counts (the "Needs you" list reads it too). */
export function lastCategorizeOf(run: Run | undefined): CategorizeOutcome | null {
  const stored = run?.counts as { categorize?: CategorizeOutcome } | unknown[] | null | undefined;
  if (!stored || Array.isArray(stored)) return null;
  return stored.categorize ?? null;
}

/** The accounts Mercury wouldn't answer for in a run, from its counts (N2, N3); none for an older or failed run. */
export function unansweredOf(run: Run | undefined): UnansweredAccount[] {
  const stored = run?.counts as { unanswered?: unknown } | unknown[] | null | undefined;
  if (!stored || Array.isArray(stored) || !Array.isArray(stored.unanswered)) return [];
  return stored.unanswered as UnansweredAccount[];
}

/**
 * Staged sync batches with the rows still waiting in each: not excluded, and not held, duplicate or skipped (the rows
 * that would post, as in the sign gate's tie-out and the review screen).
 */
async function reviewBatchesOf(db: DbOrTx, companyId: string): Promise<ReviewBatch[]> {
  const waiting = sql<number>`count(${importRows.id}) filter (where not ${importRows.excluded}
    and ${importRows.status} not in ('held', 'duplicate') and ${importRows.decision} is distinct from 'skip')::int`;
  const rows = await db
    .select({
      batchId: importBatches.id,
      sourceAccountId: importBatches.sourceAccountId,
      accountName: sourceAccounts.name,
      rows: waiting,
    })
    .from(importBatches)
    .innerJoin(sourceAccounts, eq(sourceAccounts.id, importBatches.sourceAccountId))
    .leftJoin(importRows, eq(importRows.batchId, importBatches.id))
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.format, "mercuryApi"),
        eq(importBatches.status, "staged"),
      ),
    )
    .groupBy(importBatches.id, sourceAccounts.name)
    .orderBy(asc(sourceAccounts.name), asc(importBatches.createdAt), asc(importBatches.id));
  return rows;
}

export async function getSyncStatus(db: DbOrTx, companyId: string): Promise<MercurySyncStatus> {
  const [run] = await db
    .select()
    .from(mercurySyncRuns)
    .where(eq(mercurySyncRuns.companyId, companyId))
    .orderBy(desc(mercurySyncRuns.startedAt))
    .limit(1);
  const [state] = await db.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, companyId));
  const reviewBatches = await reviewBatchesOf(db, companyId);
  const lastOkAt = state?.lastOkAt ?? null;
  // Runs before Plan 5 stored the bare account list; later ones store `{ accounts, invoices?, diagnostic? }`.
  const stored = run?.counts as SyncAccountResult[] | { accounts?: SyncAccountResult[] } | null;
  const last = (Array.isArray(stored) ? stored : stored?.accounts) ?? [];
  return {
    lastRun: run
      ? {
          id: run.id,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          ok: run.ok,
          message: run.errorMessage,
          errorCode: run.errorCode,
        }
      : null,
    lastOkAt,
    nextRunAfter: lastOkAt ? new Date(lastOkAt.getTime() + SYNC_DUE_MS) : null,
    accounts: accountsOf(await listMercuryAccounts(db, companyId), last),
    pendingReviewBatches: reviewBatches.length,
    reviewBatches,
    lastInvoiceSync: lastInvoiceSyncOf(run),
    running: syncPhase(db, companyId),
    lastCategorize: lastCategorizeOf(run),
  };
}

/** Working businesses (never the mirror or a demo) with a saved Mercury token, and when each last synced. */
export async function syncCandidates(db: DbOrTx): Promise<{ companyId: string; lastOkAt: Date | null }[]> {
  const rows = await db
    .select({ companyId: companies.id, lastOkAt: mercurySyncState.lastOkAt })
    .from(companies)
    .innerJoin(mercuryConnections, eq(mercuryConnections.companyId, companies.id))
    .leftJoin(mercurySyncState, eq(mercurySyncState.companyId, companies.id))
    .where(and(eq(companies.kind, "working"), eq(companies.isDemo, false), isNotNull(mercuryConnections.tokenLast4)))
    .orderBy(asc(companies.name), asc(companies.id));
  return rows;
}
