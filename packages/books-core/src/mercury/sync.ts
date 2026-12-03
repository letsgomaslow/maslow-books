// The daily Mercury sync: reads banking transactions and posts them through the staged-import pipeline (closed-period
// hold, dedupe, transfers, rules, the gate), never around it. Idempotent per Mercury id; one run per company at a time.
// Wave 1 (spec §5.1): one run also loads new statements, seeds starting balances, marks matching months and matches
// certain invoice payments; once it is recorded "Synced" it categorizes the waiting rows, a step that never fails it.
import { and, count, eq, inArray, max, sql } from "drizzle-orm";
import { listSourceAccounts } from "../accounts/source-accounts.ts";
import type { AiRegistry } from "../ai/registry.ts";
import { type CategorizeOutcome, categorizeWaiting } from "../categorize/categorize.ts";
import { detectCleanupTasks, detectInTransaction } from "../cleanup/detectors.ts";
import type { BooksDb } from "../db/client.ts";
import { companies, mercuryConnections, mercurySyncRuns, mercurySyncState, mercuryTransactions } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { loadImportAccount } from "../import/batch-data.ts";
import { autoMatchInvoices } from "../invoices/auto-match.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { autoMarkReady } from "../reconcile/auto-mark.ts";
import { addDays } from "../reports/periods.ts";
import {
  awaitsMapping,
  type MercuryAccountRow,
  proposeMapping,
  refreshMercuryAccounts,
  refusesAccount,
  selectMercuryAccountRows,
  type UnansweredAccount,
} from "./accounts.ts";
import { MERCURY_BOOKS_END, pullMercuryBooks, recordBooksPullError } from "./books-pull.ts";
import { detectCardSign } from "./card-sign.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { assertMercuryCompany, diagnosticOf, loadMercuryCompany, MercuryError } from "./errors.ts";
import { type InvoiceSyncResult, runInvoiceSync } from "./invoices-sync.ts";
import { BANK_CONNECTION_NAME } from "./name.ts";
import { seededOpenings, seedStartingBalances } from "./seed-opening.ts";
import { signGate } from "./sign-gate.ts";
import { loadNewStatements } from "./statement-history.ts";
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
  /** What the categorize step did after the run was recorded; null when the run failed (the step is skipped). */
  categorize: CategorizeOutcome | null;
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
  /** The server's one AI registry, for the categorize step; without one only "Same as last time" runs. */
  registry?: AiRegistry | null;
  /** Called after each step (progress, and tests interrupting a run). A throw ends the run like any failure. */
  onStep?: (step: SyncStep) => Promise<void> | void;
}

export const SYNC_RUNNING_MESSAGE = "A sync is already running for this business.";
const MERCURY_TROUBLE = `${BANK_CONNECTION_NAME} had a problem answering. The next sync will try again.`;
const STOPPED = "The sync stopped before it finished. The next sync picks up where it left off.";

/** Where a run is: the bank part (`sync`), or the categorize step after the run is recorded "Synced". */
export type SyncPhase = "sync" | "categorize";

const running = new WeakMap<object, Map<string, SyncPhase>>();

/** One run per company per database at a time, through both phases: a second caller gets `SYNC_RUNNING`. */
async function singleFlight<T>(db: BooksDb, companyId: string, work: () => Promise<T>): Promise<T> {
  const phases = running.get(db) ?? new Map<string, SyncPhase>();
  running.set(db, phases);
  if (phases.has(companyId)) throw new MercuryError("SYNC_RUNNING", SYNC_RUNNING_MESSAGE);
  phases.set(companyId, "sync");
  try {
    return await work();
  } finally {
    phases.delete(companyId);
  }
}

/** The phase of the company's run in progress in this process; null when none is. */
export function syncPhase(db: DbOrTx, companyId: string): SyncPhase | null {
  return running.get(db)?.get(companyId) ?? null;
}

/** Whether a run for the company is in progress in this process (either phase). */
export function isSyncRunning(db: BooksDb, companyId: string): boolean {
  return syncPhase(db, companyId) !== null;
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
  await assertMercuryCompany(db, companyId);
  const [conn] = await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
  if (!conn?.tokenLast4) throw new MercuryError("NOT_CONNECTED", `Add a ${BANK_CONNECTION_NAME} token first`);
  return singleFlight(db, companyId, () => run(db, deps, companyId, opts, actor));
}

interface Plan {
  ready: ReadyAccount[];
  cards: MercuryAccountRow[];
  results: Map<string, SyncAccountResult>;
  /** Accounts Mercury wouldn't answer for in step 1 (404 or 400): left unmapped or paused (review I2). */
  unanswered: UnansweredAccount[];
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
 * Re-checks the sign of every mapped account without one (never checked, re-mapped since, or paused, so new evidence
 * unpauses it), except one whose books account is archived. An account Mercury refuses (404 or 400) stays as it is
 * and is added to `unanswered`; any other failure throws.
 */
async function checkSigns(db: BooksDb, client: MercuryClient, companyId: string, unanswered: UnansweredAccount[]) {
  const archived = new Set((await listSourceAccounts(db, companyId)).filter((a) => a.archived).map((a) => a.id));
  for (const r of await selectMercuryAccountRows(db, companyId)) {
    if (!r.mapping || !r.sourceAccountId || r.cardSign !== null || archived.has(r.sourceAccountId)) continue;
    try {
      await detectCardSign(db, client, companyId, r.mercuryAccountId);
    } catch (e) {
      if (!refusesAccount(e)) throw e;
      unanswered.push({ mercuryAccountId: r.mercuryAccountId, step: "sign", code: e.code });
    }
  }
}

/**
 * Step 1, accounts and signs (spec §5.1; it does what "Refresh accounts" and "Check again" did): refreshes the account
 * list; maps an account nobody has decided on yet by its overlap with the books, or suggests one (`proposeMapping`,
 * only while one is unmapped and open: "Don't sync" is a decision, and is never fetched); re-checks signs
 * (`checkSigns`); and sorts accounts: ready ones sync; unmapped and paused ones are reported; "Don't sync" accounts
 * are left out. Mercury refusing one account (review I2) leaves only that account; any other throw fails the run.
 */
async function planAccounts(db: BooksDb, client: MercuryClient, companyId: string): Promise<Plan> {
  await refreshMercuryAccounts(db, client, companyId);
  const unanswered: UnansweredAccount[] = [];
  if ((await selectMercuryAccountRows(db, companyId)).some(awaitsMapping)) {
    await proposeMapping(db, client, companyId, unanswered);
  }
  await checkSigns(db, client, companyId, unanswered);
  const rows = await selectMercuryAccountRows(db, companyId);
  const plan: Plan = { ready: [], cards: [], results: new Map(), unanswered };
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
    await loadMercuryCompany(tx, companyId);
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

/**
 * One run in the binding order of spec §5.1: the bank part (steps 1–8), recorded "Synced" or failed; then, only after
 * a good one and still inside `singleFlight`, the categorize step (step 9), which never fails the run.
 */
async function run(db: BooksDb, deps: SyncDeps, companyId: string, opts: SyncOptions, actor: string) {
  const [runRow] = await db
    .insert(mercurySyncRuns)
    .values({ companyId, ...(opts.now ? { startedAt: opts.now } : {}) })
    .returning({ id: mercurySyncRuns.id });
  const r: RunRecord = { runId: runRow?.id ?? "", today: opts.today, at: opts.now, actor };
  const result = await syncBank(db, deps, companyId, r);
  if (!result.ok) return result;
  running.get(db)?.set(companyId, "categorize");
  return { ...result, categorize: await categorizeStep(db, deps, companyId, r) };
}

/** The run being recorded: its row, the owner's date, the clock it is stamped with, and who runs it. */
interface RunRecord {
  runId: string;
  today: string;
  at: Date | undefined;
  actor: string;
}

/**
 * What the Wave 1 steps did, kept in the run's counts: statements loaded (or why not), starting balances seeded,
 * periods marked reconciled, and invoices matched (only after an invoice sync that answered `ok`).
 */
interface StepCounts {
  /** Accounts Mercury wouldn't answer for: in step 1 (left unmapped or paused) and step 2 (statements). */
  unanswered?: UnansweredAccount[];
  statements?: number;
  statementsError?: string;
  seeded?: number;
  autoMarked?: number;
  invoicesMatched?: number;
}

/** Steps 1–8: every failure is recorded on the run and returned as `ok: false` (see `syncMercury`). */
async function syncBank(db: BooksDb, deps: SyncDeps, companyId: string, r: RunRecord): Promise<SyncResult> {
  const { today, actor } = r;
  let plan: Plan | null = null;
  try {
    const syncStart = await resolveSyncStart(db, companyId, actor);
    plan = await planAccounts(db, deps.client, companyId);
    const { refused, ...steps } = await loadStatements(db, deps.client, companyId, r);
    const unanswered = [...plan.unanswered, ...refused];
    if (unanswered.length > 0) steps.unanswered = unanswered;
    steps.seeded = (await seedStartingBalances(db, companyId, { syncStart }, actor)).length;
    const checks = await syncAccounts(db, deps, companyId, { plan, syncStart, today, actor });
    await pullBooks(db, deps.client, companyId, { syncStart, today });
    steps.autoMarked = (await autoMarkReady(db, companyId, { today })).marked;
    const invoices = await syncInvoices(db, deps.client, companyId, actor);
    if (invoices.status === "ok") steps.invoicesMatched = (await autoMatchInvoices(db, companyId, actor)).matched;
    const result = await summarize(db, companyId, plan);
    await finish(db, companyId, { ...r, result, checks, invoices, steps });
    return result;
  } catch (e) {
    const failure = failureOf(e, deps.client);
    const accounts = [...(plan?.results.values() ?? [])].map((a) =>
      a.status === "synced" ? { ...a, status: "error" as const } : a,
    );
    const { code: errorCode, message, connection, diagnostic } = failure;
    const result: SyncResult = { ok: false, accounts, errorCode, message, categorize: null };
    await finish(db, companyId, { ...r, result, checks: [], connection, diagnostic });
    return result;
  }
}

/**
 * Step 2: the statements Mercury closed since the last load. Accounts Mercury refused are returned for the run's
 * `unanswered` list (N3); any other failure is recorded by code, and the run goes on.
 */
async function loadStatements(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  r: RunRecord,
): Promise<StepCounts & { refused: UnansweredAccount[] }> {
  try {
    const loaded = await loadNewStatements(db, client, companyId, { today: r.today }, r.actor);
    const refused = loaded.refused.map((a) => ({ ...a, step: "statements" as const }));
    return { statements: loaded.statements, refused };
  } catch (e) {
    return { statementsError: failureOf(e, client).code, refused: [] };
  }
}

/**
 * Step 9: categorizes the rows still waiting (outside every sync transaction), runs the cleanup detectors again, and
 * adds the outcome to the run with one `mercury.categorize` audit row. Nothing here fails the sync. On an unexpected
 * throw the run keeps the cause (`categorizeDiagnostic`, token-shaped text redacted) and the outcome categorizing
 * returned, if it got that far; otherwise `aiFailed` with `PROVIDER_ERROR` and counts unknown (zero; the next sync
 * counts again).
 */
async function categorizeStep(db: BooksDb, deps: SyncDeps, companyId: string, r: RunRecord) {
  let outcome: CategorizeOutcome | null = null;
  try {
    outcome = await categorizeWaiting(db, deps.registry ?? null, companyId, { today: r.today }, r.actor);
    await detectCleanupTasks(db, companyId, { asOf: r.today });
    await recordCategorize(db, companyId, r, { categorize: outcome });
    return outcome;
  } catch (e) {
    const kept: CategorizeOutcome = outcome ?? { status: "aiFailed", code: "PROVIDER_ERROR", sameAsLast: 0, left: 0 };
    const categorizeDiagnostic = diagnosticOf(e, scrubOf(deps.client));
    // If even this write fails the run stays recorded "Synced" without an outcome; the sync is still good.
    await recordCategorize(db, companyId, r, { categorize: kept, categorizeDiagnostic }).catch(() => {});
    return kept;
  }
}

/** Adds the categorize outcome (and a failure's diagnostic) to the run's counts; the audit row keeps the outcome. */
async function recordCategorize(
  db: BooksDb,
  companyId: string,
  r: RunRecord,
  added: { categorize: CategorizeOutcome; categorizeDiagnostic?: string },
) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ counts: mercurySyncRuns.counts })
      .from(mercurySyncRuns)
      .where(eq(mercurySyncRuns.id, r.runId));
    const counts = { ...(row?.counts as Record<string, unknown> | null), ...added };
    await tx.update(mercurySyncRuns).set({ counts }).where(eq(mercurySyncRuns.id, r.runId));
    await writeAudit(tx, companyId, {
      actor: r.actor,
      action: "mercury.categorize",
      entityType: "mercury_sync_run",
      entityId: r.runId,
      after: added.categorize,
    });
  });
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
  return { ok: true, accounts, errorCode: null, message, categorize: null };
}

interface Finish extends RunRecord {
  diagnostic?: string;
  result: SyncResult;
  checks: StatementCheck[];
  connection?: string | null;
  /** Set when the run got as far as the invoice sync. */
  invoices?: InvoiceRunOutcome;
  /** Set on a run that finished its bank part. */
  steps?: StepCounts;
}

/** Records the run (one row and one audit row), the statement checks, the sync state, and re-runs detection. */
async function finish(db: BooksDb, companyId: string, f: Finish): Promise<void> {
  // The run keeps each account's counts (the status screen shows the last run) and the invoice sync's outcome; the
  // audit row keeps the accounts without names.
  const counts = {
    accounts: f.result.accounts,
    ...f.steps,
    ...(f.invoices ? { invoices: f.invoices } : {}),
    ...(f.diagnostic ? { diagnostic: f.diagnostic } : {}),
  };
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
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
