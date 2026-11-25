// What Settings and the header show about the daily sync. Reads only the database: never calls Mercury.
import { and, asc, count, desc, eq, isNotNull } from "drizzle-orm";
import { companies, importBatches, mercuryConnections, mercurySyncRuns, mercurySyncState } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { listMercuryAccounts, type MercuryAccountView } from "./accounts.ts";
import type { InvoiceSyncResult } from "./invoices-sync.ts";
import type { InvoiceRunOutcome, SyncAccountResult, SyncAccountStatus } from "./sync.ts";

/**
 * What the latest daily run's invoice sync did, at the run's end: its counts and skipped invoices, Mercury's refusal,
 * or a failure. A failure carries no diagnostic here (it may name what was sent; the run keeps it server-side).
 */
export interface LastInvoiceSync {
  at: Date;
  outcome: InvoiceSyncResult | { status: "error" };
}

export interface MercurySyncStatus {
  /** The latest run; `ok` null while it runs (or if it was interrupted), `message` its failure in words. */
  lastRun: { startedAt: Date; finishedAt: Date | null; ok: boolean | null; message: string | null } | null;
  lastOkAt: Date | null;
  /** When the daily schedule runs again: 24 hours after the last successful sync; null before the first. */
  nextRunAfter: Date | null;
  /** Every synced or reported account: its current status, with the last run's counts. */
  accounts: SyncAccountResult[];
  /** Synced batches waiting for the owner's review. */
  pendingReviewBatches: number;
  /** Null before a run that synced invoices (or when the latest run stopped before them). */
  lastInvoiceSync: LastInvoiceSync | null;
}

const DAY_MS = 86_400_000;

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

export async function getSyncStatus(db: DbOrTx, companyId: string): Promise<MercurySyncStatus> {
  const [run] = await db
    .select()
    .from(mercurySyncRuns)
    .where(eq(mercurySyncRuns.companyId, companyId))
    .orderBy(desc(mercurySyncRuns.startedAt))
    .limit(1);
  const [state] = await db.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, companyId));
  const [batches] = await db
    .select({ n: count() })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.format, "mercuryApi"),
        eq(importBatches.status, "staged"),
      ),
    );
  const lastOkAt = state?.lastOkAt ?? null;
  // Runs before Plan 5 stored the bare account list; later ones store `{ accounts, invoices?, diagnostic? }`.
  const stored = run?.counts as SyncAccountResult[] | { accounts?: SyncAccountResult[] } | null;
  const last = (Array.isArray(stored) ? stored : stored?.accounts) ?? [];
  return {
    lastRun: run
      ? { startedAt: run.startedAt, finishedAt: run.finishedAt, ok: run.ok, message: run.errorMessage }
      : null,
    lastOkAt,
    nextRunAfter: lastOkAt ? new Date(lastOkAt.getTime() + DAY_MS) : null,
    accounts: accountsOf(await listMercuryAccounts(db, companyId), last),
    pendingReviewBatches: batches?.n ?? 0,
    lastInvoiceSync: lastInvoiceSyncOf(run),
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
