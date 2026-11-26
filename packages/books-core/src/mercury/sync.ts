// The daily Mercury sync: reads banking transactions and posts them through the staged-import pipeline (closed-period
// hold, dedupe, transfers, rules, the gate), never around it. Idempotent per Mercury id; one run per company at a time.
import { and, count, eq, inArray, max, sql } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import type { BooksDb } from "../db/client.ts";
import { companies, mercuryConnections, mercurySyncRuns, mercurySyncState, mercuryTransactions } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { loadImportAccount } from "../import/batch-data.ts";
import { writeAudit } from "../ledger/audit.ts";
import { addDays } from "../reports/periods.ts";
import { type MercuryAccountRow, refreshMercuryAccounts, selectMercuryAccountRows } from "./accounts.ts";
import { MERCURY_BOOKS_END, pullMercuryBooks, recordBooksPullError } from "./books-pull.ts";
import { detectCardSign } from "./card-sign.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { diagnosticOf, loadMercuryCompany, MercuryError } from "./errors.ts";
import { type InvoiceSyncResult, runInvoiceSync } from "./invoices-sync.ts";
import { seededOpenings } from "./seed-opening.ts";
import { signGate } from "./sign-gate.ts";
import {
  type CheckedAccount,
  readStatementChecks,
  type StatementCheck,
  storeStatementChecks,
} from "./statements-check.ts";
import { fetchSnapshots, type ReadyAccount, type Waiting, windowStart } from "./sync-fetch.ts";
import { applyTransitions, autoPost, reconcile, type Settled } from "./sync-store.ts";
import { exportSyncStart, FORBIDDEN_MESSAGE, UNAUTHORIZED_MESSAGE, UNREACHABLE_MESSAGE } from "./token.ts";

/** `awaitingStatement`: the sign is only the default, so synced batches wait for review until a statement ties out. */
export type SyncAccountStatus = "synced" | "needsMapping" | "paused" | "awaitingStatement" | "error";

export interface SyncAccountResult {
  mercuryAccountId: string;
  name: string;
  status: SyncAccountStatus;
  /** Transactions Mercury returned for the account this run. */
  fetched: number;
  /** Posted this run. */
  posted: number;
  /** Still pending at Mercury (never posted until sent). */
  pending: number;
  /** Already in the books this run (matched by banking id or fingerprint). */
  duplicates: number;
  /** In a closed period this run (never posted). */
  held: number;
  /** Waiting for the owner: staged rows to review, and transactions Mercury changed after posting. */
  needsReview: number;
}

export interface SyncResult {
  ok: boolean;
  accounts: SyncAccountResult[];
  errorCode: string | null;
  /** A fixed sentence for the owner: why the run stopped, or what needs review; null when nothing does. */
  message: string | null;
}

export type SyncStep = "fetched" | "staged" | "posted";

export interface SyncOptions {
  /** The owner's calendar date: the window ends here, and only statements closed before it are checked. */
  today: string;
  /** The clock the run is stamped with (the scheduler's, so a fake clock in tests); default the database's now(). */
  now?: Date;
}

export interface SyncDeps {
  client: MercuryClient;
  store: FileStore;
  /** Called after each step (progress, and tests interrupting a run). A throw ends the run like any failure. */
  onStep?: (step: SyncStep) => Promise<void> | void;
}

export const SYNC_RUNNING_MESSAGE = "A sync is already running for this business.";
const MERCURY_TROUBLE = "Mercury had a problem answering. The next sync will try again.";
const STOPPED = "The sync stopped before it finished. The next sync picks up where it left off.";

const running = new WeakMap<object, Set<string>>();

/** One run per company per database at a time: a second caller gets `SYNC_RUNNING`. */
async function singleFlight<T>(db: BooksDb, companyId: string, work: () => Promise<T>): Promise<T> {
  const set = running.get(db) ?? new Set<string>();
  running.set(db, set);
  if (set.has(companyId)) throw new MercuryError("SYNC_RUNNING", SYNC_RUNNING_MESSAGE);
  set.add(companyId);
  try {
    return await work();
  } finally {
    set.delete(companyId);
  }
}

/** Whether a run for the company is in progress in this process. */
export function isSyncRunning(db: BooksDb, companyId: string): boolean {
  return running.get(db)?.has(companyId) ?? false;
}

/**
 * Syncs the company's ready Mercury accounts (see the module note). Throws `READ_ONLY_COMPANY` (mirror),
 * `NOT_A_WORKING_COMPANY` (demo), `NOT_CONNECTED` and `SYNC_RUNNING`; every other failure is recorded on the run and
 * returned as `ok: false` with a fixed message (never Mercury's text or the token).
 */
export async function syncMercury(
  db: BooksDb,
  deps: SyncDeps,
  companyId: string,
  opts: SyncOptions,
  actor = "mercury-sync",
): Promise<SyncResult> {
  await loadMercuryCompany(db, companyId);
  const [conn] = await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
  if (!conn?.tokenLast4) throw new MercuryError("NOT_CONNECTED", "Add a Mercury token first");
  return singleFlight(db, companyId, () => run(db, deps, companyId, opts, actor));
}

interface Plan {
  ready: ReadyAccount[];
  cards: MercuryAccountRow[];
  results: Map<string, SyncAccountResult>;
}

const blank = (row: MercuryAccountRow, status: SyncAccountStatus): SyncAccountResult => ({
  mercuryAccountId: row.mercuryAccountId,
  name: row.name,
  status,
  fetched: 0,
  posted: 0,
  pending: 0,
  duplicates: 0,
  held: 0,
  needsReview: 0,
});

/**
 * Refreshes the account list, re-checks the sign of any account mapped since its last check (a re-mapped account is
 * never trusted on old evidence), and sorts accounts: ready ones sync; unmapped and paused ones are reported; "Don't
 * sync" accounts are left out.
 */
async function planAccounts(db: BooksDb, client: MercuryClient, companyId: string): Promise<Plan> {
  await refreshMercuryAccounts(db, client, companyId);
  for (const r of await selectMercuryAccountRows(db, companyId)) {
    if (r.mapping && r.sourceAccountId && r.cardSignEvidence === null) {
      await detectCardSign(db, client, companyId, r.mercuryAccountId);
    }
  }
  const rows = await selectMercuryAccountRows(db, companyId);
  const plan: Plan = { ready: [], cards: [], results: new Map() };
  for (const r of rows) {
    if (r.mapping === null) plan.results.set(r.mercuryAccountId, blank(r, "needsMapping"));
    if (!r.mapping || !r.sourceAccountId) continue;
    if (r.source === "credit") plan.cards.push(r);
    if (r.cardSign === null) plan.results.set(r.mercuryAccountId, blank(r, "paused"));
    else {
      plan.ready.push({ row: r, sourceAccountId: r.sourceAccountId, sign: r.cardSign });
      plan.results.set(r.mercuryAccountId, blank(r, "synced"));
    }
  }
  return plan;
}

/**
 * Ruling C1-2: until a run succeeds, sync start is recomputed at each run's start as the day after the latest
 * Mercury-export entry (the books start date without export history), so a Dec 28 export refresh after the token was
 * saved moves it; after the first successful run it is frozen. It lives only in `mercury_connections` (P23).
 */
async function resolveSyncStart(db: BooksDb, companyId: string, actor: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [conn] = await tx.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
    const [state] = await tx.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, companyId));
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId));
    const fallback = company?.booksStartDate ?? "";
    if (state?.lastOkAt && conn?.syncStart) return conn.syncStart;
    const computed = (await exportSyncStart(tx, companyId)) ?? fallback;
    if (computed === conn?.syncStart) return computed;
    await tx.update(mercuryConnections).set({ syncStart: computed }).where(eq(mercuryConnections.companyId, companyId));
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.sync_start",
      entityType: "mercury_connection",
      entityId: companyId,
      before: { syncStart: conn?.syncStart ?? null },
      after: { syncStart: computed },
    });
    return computed;
  });
}

interface Failure {
  code: string;
  message: string;
  connection: string | null;
  /** An unexpected error's class and message, for the run row only (token-shaped text redacted). */
  diagnostic?: string;
}

/** The client's own token redaction, for a diagnostic (a fake client has none). */
const scrubOf = (client: MercuryClient) => (text: string) => client.scrub?.(text) ?? text;

function failureOf(e: unknown, client: MercuryClient): Failure {
  if (e instanceof MercuryApiError) {
    if (e.code === "UNAUTHORIZED") return { code: e.code, message: UNAUTHORIZED_MESSAGE, connection: "unauthorized" };
    if (e.code === "FORBIDDEN") return { code: e.code, message: FORBIDDEN_MESSAGE, connection: "forbidden" };
    if (e.code === "NETWORK") return { code: e.code, message: UNREACHABLE_MESSAGE, connection: "unreachable" };
    return { code: e.code, message: MERCURY_TROUBLE, connection: null };
  }
  if (e instanceof MercuryError) return { code: e.code, message: e.message, connection: null };
  return { code: "SYNC_FAILED", message: STOPPED, connection: null, diagnostic: diagnosticOf(e, scrubOf(client)) };
}

async function run(db: BooksDb, deps: SyncDeps, companyId: string, opts: SyncOptions, actor: string) {
  const { today, now: at } = opts;
  const [runRow] = await db
    .insert(mercurySyncRuns)
    .values({ companyId, ...(at ? { startedAt: at } : {}) })
    .returning({ id: mercurySyncRuns.id });
  const runId = runRow?.id ?? "";
  let plan: Plan | null = null;
  try {
    const syncStart = await resolveSyncStart(db, companyId, actor);
    plan = await planAccounts(db, deps.client, companyId);
    const checks = await syncAccounts(db, deps, companyId, { plan, syncStart, today, actor });
    await pullBooks(db, deps.client, companyId, { syncStart, today });
    const invoices = await syncInvoices(db, deps.client, companyId, actor);
    const result = await summarize(db, companyId, plan);
    await finish(db, companyId, { runId, today, at, actor, result, checks, invoices });
    return result;
  } catch (e) {
    const failure = failureOf(e, deps.client);
    const accounts = [...(plan?.results.values() ?? [])].map((a) =>
      a.status === "synced" ? { ...a, status: "error" as const } : a,
    );
    const result: SyncResult = { ok: false, accounts, errorCode: failure.code, message: failure.message };
    const { connection, diagnostic } = failure;
    await finish(db, companyId, { runId, today, at, actor, result, checks: [], connection, diagnostic });
    return result;
  }
}

interface RunContext {
  plan: Plan;
  syncStart: string;
  today: string;
  actor: string;
}

/**
 * Where each ready account's read starts (`windowStart`). An account seeded from a Mercury statement ending E
 * (`seededOpenings`) is read from E + 1 day, even before the sync start: earlier rows are in its starting balance, and
 * every later one is needed for the next statement to tie out. `floors` keeps those earlier rows out wherever they are
 * listed (`FetchInput.floors`).
 */
async function accountWindows(db: BooksDb, companyId: string, c: RunContext) {
  const floors = new Map<string, string>();
  for (const [id, opening] of await seededOpenings(db, companyId)) floors.set(id, addDays(opening, 1));
  const windows = new Map<string, string>();
  for (const a of c.plan.ready) {
    const id = a.row.mercuryAccountId;
    windows.set(id, await windowStart(db, companyId, id, c.syncStart, floors.get(id)));
  }
  return { windows, floors };
}

/** Fetch, stage and record, auto-post, settle; then read the closed statements for the check. */
async function syncAccounts(db: BooksDb, deps: SyncDeps, companyId: string, c: RunContext): Promise<StatementCheck[]> {
  await reconcile(db, companyId);
  const { windows, floors } = await accountWindows(db, companyId, c);
  const waiting = await waitingTxns(db, companyId);
  const input = { accounts: c.plan.ready, cards: c.plan.cards, windows, floors, waiting, today: c.today };
  const fetched = await fetchSnapshots(deps.client, input);
  for (const [id, n] of fetched.fetched) {
    const r = c.plan.results.get(id);
    if (r) r.fetched = n;
  }
  await deps.onStep?.("fetched");
  await applyTransitions(db, companyId, { accounts: c.plan.ready, ...fetched }, c.actor);
  await deps.onStep?.("staged");
  const checks = await statementChecks(db, deps.client, companyId, c);
  const gate = await signGate(db, companyId, c.plan.ready, checks, c.today);
  for (const a of gate.awaiting) {
    const r = c.plan.results.get(a.row.mercuryAccountId);
    if (r) r.status = "awaitingStatement";
  }
  await autoPost(db, companyId, gate.postable, c.actor);
  addSettled(c.plan, await reconcile(db, companyId));
  await deps.onStep?.("posted");
  return checks;
}

/**
 * Task 13: while Mercury Books exists (through Dec 31, 2026, until it answers 404), each run also reads its
 * categorization of the synced window for the shadow comparison. A Books failure never fails the banking sync.
 */
async function pullBooks(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  w: { syncStart: string; today: string },
) {
  if (w.today > MERCURY_BOOKS_END) return;
  const [state] = await db.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, companyId));
  if (state?.booksEndedOn) return;
  try {
    await pullMercuryBooks(db, client, companyId, { from: addDays(w.syncStart, -14), to: w.today });
  } catch (e) {
    // Whatever went wrong (Mercury, or a reply the pull couldn't read or store), the banking run still finishes `ok`.
    await recordBooksPullError(db, companyId, diagnosticOf(e, scrubOf(client)));
  }
}

/** The invoice sync's outcome for the run's counts; `error` keeps a diagnostic (token-shaped text redacted). */
export type InvoiceRunOutcome = InvoiceSyncResult | { status: "error"; diagnostic: string };

/**
 * Task 5: after posting, the run also syncs Mercury Invoicing. Its outcome is recorded only in the run's counts
 * (ruling G3: an `unavailable` one is never audited here), and no failure of it ever fails the banking sync.
 */
async function syncInvoices(db: BooksDb, client: MercuryClient, companyId: string, actor: string) {
  try {
    return await runInvoiceSync(db, client, companyId, actor);
  } catch (e) {
    const outcome: InvoiceRunOutcome = { status: "error", diagnostic: diagnosticOf(e, scrubOf(client)) };
    return outcome;
  }
}

/** Transactions the last run saw pending, by the account Mercury listed them under. */
async function waitingTxns(db: BooksDb, companyId: string): Promise<Map<string, Waiting[]>> {
  const rows = await db
    .select({
      id: mercuryTransactions.mercuryId,
      account: mercuryTransactions.mercuryAccountId,
      cents: mercuryTransactions.amountCents,
    })
    .from(mercuryTransactions)
    .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.state, "pending")));
  const out = new Map<string, Waiting[]>();
  for (const r of rows) out.set(r.account, [...(out.get(r.account) ?? []), { id: r.id, amountCents: r.cents }]);
  return out;
}

function addSettled(plan: Plan, settled: Settled): void {
  for (const [id, s] of settled) {
    const r = plan.results.get(id);
    if (!r) continue;
    r.posted += s.posted;
    r.duplicates += s.duplicate;
    r.held += s.held;
  }
}

/**
 * The closed statements of the ready accounts since the later of the sync start and today − 89 days (ruling G11: one
 * or two requests per depository account). Older ones were checked by earlier runs or come from the history load.
 */
async function statementChecks(db: BooksDb, client: MercuryClient, companyId: string, c: RunContext) {
  const out: StatementCheck[] = [];
  // ISO dates compare as strings (Math.max would turn them into NaN).
  const since = [c.syncStart, addDays(c.today, -89)].sort().at(-1) ?? c.today;
  for (const a of c.plan.ready) {
    const { ledgerId } = await loadImportAccount(db, companyId, a.sourceAccountId);
    const account: CheckedAccount = { row: a.row, sign: a.sign, ledgerId };
    try {
      out.push(...(await readStatementChecks(client, account, { since, today: c.today })));
    } catch (e) {
      // An account Mercury has no statements for (or won't list) is simply not checked.
      if (!(e instanceof MercuryApiError) || (e.code !== "NOT_FOUND" && e.code !== "BAD_REQUEST")) throw e;
    }
  }
  return out;
}

/** Current totals per account: transactions still pending, and those waiting for the owner. */
async function summarize(db: BooksDb, companyId: string, plan: Plan): Promise<SyncResult> {
  const rows = await db
    .select({
      account: sql<string>`coalesce(${mercuryTransactions.cardId}, ${mercuryTransactions.mercuryAccountId})`,
      state: mercuryTransactions.state,
      n: count(),
    })
    .from(mercuryTransactions)
    .where(
      and(
        eq(mercuryTransactions.companyId, companyId),
        inArray(mercuryTransactions.state, ["pending", "staged", "reviewNeeded"]),
      ),
    )
    .groupBy(sql`1`, mercuryTransactions.state);
  for (const r of rows) {
    const a = plan.results.get(r.account) ?? plan.results.get(r.account);
    if (!a) continue;
    if (r.state === "pending") a.pending += r.n;
    else a.needsReview += r.n;
  }
  const accounts = [...plan.results.values()];
  const review = accounts.reduce((n, a) => n + a.needsReview, 0);
  const message =
    review === 0 ? null : `${review} ${review === 1 ? "transaction needs" : "transactions need"} your review`;
  return { ok: true, accounts, errorCode: null, message };
}

interface Finish {
  diagnostic?: string;
  runId: string;
  today: string;
  at: Date | undefined;
  actor: string;
  result: SyncResult;
  checks: StatementCheck[];
  connection?: string | null;
  /** Set when the run got as far as the invoice sync. */
  invoices?: InvoiceRunOutcome;
}

/** Records the run (one row and one audit row), the statement checks, the sync state, and re-runs detection. */
async function finish(db: BooksDb, companyId: string, f: Finish): Promise<void> {
  // The run keeps each account's counts (the status screen shows the last run) and the invoice sync's outcome; the
  // audit row keeps the accounts without names.
  const counts = {
    accounts: f.result.accounts,
    ...(f.invoices ? { invoices: f.invoices } : {}),
    ...(f.diagnostic ? { diagnostic: f.diagnostic } : {}),
  };
  await db.transaction(async (tx) => {
    const { ok, errorCode, message } = f.result;
    await tx
      .update(mercurySyncRuns)
      .set({ finishedAt: f.at ?? sql`now()`, ok, errorCode, errorMessage: ok ? null : message, counts })
      .where(eq(mercurySyncRuns.id, f.runId));
    if (ok) {
      await storeStatementChecks(tx, companyId, f.checks);
      const [latest] = await tx
        .select({ d: max(sql<string>`(${mercuryTransactions.postedAt} at time zone 'UTC')::date::text`) })
        .from(mercuryTransactions)
        .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.state, "posted")));
      const state = { lastOkAt: f.at ?? sql`now()`, lastPostedDate: latest?.d ?? null };
      await tx
        .insert(mercurySyncState)
        .values({ companyId, ...state })
        .onConflictDoUpdate({ target: mercurySyncState.companyId, set: state });
    }
    const status = ok ? "connected" : f.connection;
    if (status)
      await tx
        .update(mercuryConnections)
        .set({ status, updatedAt: sql`now()` })
        .where(eq(mercuryConnections.companyId, companyId));
    await writeAudit(tx, companyId, {
      actor: f.actor,
      action: "mercury.sync",
      entityType: "mercury_sync_run",
      entityId: f.runId,
      after: {
        ok,
        errorCode,
        accounts: f.result.accounts.map(({ name: _n, ...a }) => a),
        statementsChecked: f.checks.length,
      },
    });
    if (ok) await detectInTransaction(tx, companyId, f.today);
  });
}
