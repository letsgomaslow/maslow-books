// "Needs you" (spec §5.3): one ordered list of everything that truly needs the owner. Home renders it and the header
// count is its length. Reads only, apart from the close checklist's task re-detection; never calls Mercury or AI.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { AiErrorCode } from "../ai/types.ts";
import { listTasks } from "../cleanup/lifecycle.ts";
import { firstClosableDate } from "../close/checklist.ts";
import { lastMonthEnd, nextDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import {
  companies,
  files,
  importBatches,
  importRows,
  mercuryAccounts,
  mercuryConnections,
  mercurySyncRuns,
  sourceAccounts,
} from "../db/schema.ts";
import { type UnmatchedDeposit, unmatchedDeposits } from "../invoices/suggest.ts";
import {
  awaitsMapping,
  isEndedStatus,
  type MercuryAccountRow,
  pausedNextText,
  pausedText,
  type UnansweredAccount,
} from "../mercury/accounts.ts";
import { BANK_CONNECTION_NAME } from "../mercury/name.ts";
import { lastCategorizeOf, unansweredOf } from "../mercury/sync-status.ts";
import type { Cents } from "../money.ts";
import { periodsIn } from "../reconcile/bank-match.ts";
import { companyFacts, monthEnd } from "../reconcile/periods.ts";
import { reconcileAccounts } from "../reconcile/statements.ts";
import { addMonths } from "../synth/ledger.ts";
import { yearEndChecklist } from "../tax/year-end.ts";
import { type ApproveGroup, approveGroups, categoryGroups, type RowGroup, waitingRows } from "./rows.ts";

export type { ApproveGroup, ApproveSource, RowGroup } from "./rows.ts";

/**
 * `seeWhy`: a paused account; its Settings row shows the evidence and "Don't sync" (review I4). `retryOrSkip`: an
 * account Mercury wouldn't answer for: Try again, or "Don't sync" on its Settings row (N2).
 */
export type SyncFix = "replaceToken" | "tryAgain" | "archiveAccount" | "seeWhy" | "retryOrSkip";

export type NeedsYouItem =
  | { kind: "syncProblem"; code: string; message: string; fix: SyncFix; mercuryAccountId: string | null }
  | { kind: "aiNote"; code: AiErrorCode }
  | { kind: "continueImport"; batchId: string; name: string; rows: number }
  | { kind: "newMercuryAccount"; mercuryAccountId: string; name: string }
  | {
      kind: "booksNotBank";
      sourceAccountId: string;
      accountName: string;
      endDate: string;
      booksCents: Cents;
      bankCents: Cents;
      changedAfterMatch: boolean;
    }
  | {
      kind: "toFix";
      taskId: string;
      taskKind: string;
      title: string;
      journalEntryId: string | null;
      ledgerId: string | null;
      periodDate: string | null;
      /** The task's entry (or balance) is in a locked month: an entry fix is a correcting entry there (review I3). */
      priorPeriod: boolean;
    }
  | {
      kind: "matchPayment";
      bankTransactionId: string;
      entryId: string;
      invoiceId: string;
      invoiceNumber: string | null;
      amountCents: Cents;
    }
  | { kind: "checkAndApprove"; total: number; groups: ApproveGroup[] }
  | { kind: "needsCategory"; total: number; groups: RowGroup[] }
  | { kind: "readyToLock"; month: string; through: string }
  | { kind: "cpaReady"; taxYear: number; stepsLeft: number };

export interface NeedsYou {
  items: NeedsYouItem[];
  count: number;
  /** The last good sync's finish (ISO); null before one. */
  syncedAt: string | null;
}

/**
 * Failure codes the owner fixes with a new token: Mercury refused it (401) or it can't read the accounts (403), or the
 * saved token is missing, invalid or expired. Every other failure is worth trying again.
 */
const TOKEN_CODES = new Set([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "INVALID_TOKEN",
  "ENV_TOKEN_NOT_FOUND",
  "EIN_TOKEN_EXPIRED",
  "NOT_CONNECTED",
]);

type Company = typeof companies.$inferSelect;
type Run = typeof mercurySyncRuns.$inferSelect;

interface SyncItems {
  problems: NeedsYouItem[];
  aiNote: NeedsYouItem[];
  newAccounts: NeedsYouItem[];
  syncedAt: string | null;
}

const NO_SYNC: SyncItems = { problems: [], aiNote: [], newAccounts: [], syncedAt: null };

/** The company's latest sync run, and its latest good one. */
async function runsOf(db: BooksDb, companyId: string): Promise<{ latest?: Run; lastOk?: Run }> {
  const byCompany = eq(mercurySyncRuns.companyId, companyId);
  const order = [desc(mercurySyncRuns.startedAt), desc(mercurySyncRuns.id)];
  const [latest] = await db
    .select()
    .from(mercurySyncRuns)
    .where(byCompany)
    .orderBy(...order)
    .limit(1);
  const [lastOk] = await db
    .select()
    .from(mercurySyncRuns)
    .where(and(byCompany, eq(mercurySyncRuns.ok, true)))
    .orderBy(...order)
    .limit(1);
  return { latest, lastOk };
}

/**
 * A mapped account's problems: Mercury ended it (Archive), its sign couldn't be confirmed (paused), or Mercury
 * wouldn't answer for it in the last good sync (`unanswered`): for its sign check before any evidence (N2), or for
 * its statements (N3). Each sync asks Mercury again, so an answer removes the item.
 */
function accountProblems(row: MercuryAccountRow, unanswered: UnansweredAccount[]): NeedsYouItem[] {
  const { mercuryAccountId, name } = row;
  const problem = { kind: "syncProblem" as const, mercuryAccountId };
  const refused = (step: UnansweredAccount["step"]) =>
    unanswered.some((u) => u.mercuryAccountId === mercuryAccountId && u.step === step);
  if (isEndedStatus(row.status)) {
    return [
      {
        ...problem,
        code: "ACCOUNT_ENDED",
        message: `${name} is ${row.status} in ${BANK_CONNECTION_NAME}.`,
        fix: "archiveAccount",
      },
    ];
  }
  const out: NeedsYouItem[] = [];
  if (row.cardSignEvidence !== null && row.cardSign === null) {
    // Paused: the sign was checked and couldn't be confirmed. Before the first check the next sync settles it.
    const message = `${pausedText(row)} ${pausedNextText(row)}`;
    out.push({ ...problem, code: "SIGN_UNCONFIRMED", message, fix: "seeWhy" });
  } else if (row.cardSignEvidence === null && refused("sign")) {
    const message = `${BANK_CONNECTION_NAME} wouldn't send ${name}'s transactions, so we couldn't check how it signs amounts. Nothing was added for ${name}. Each sync asks again.`;
    out.push({ ...problem, code: "SIGN_UNANSWERED", message, fix: "retryOrSkip" });
  }
  if (refused("statements")) {
    const message = `${BANK_CONNECTION_NAME} wouldn't send ${name}'s statements, so its months can't be checked against the bank yet. Its transactions still sync, and each sync asks again.`;
    out.push({ ...problem, code: "STATEMENTS_UNANSWERED", message, fix: "tryAgain" });
  }
  return out;
}

/** New Mercury accounts to add, and each mapped (synced, not "Don't sync") account's problems (`accountProblems`). */
async function accountItems(
  db: BooksDb,
  companyId: string,
  unanswered: UnansweredAccount[],
): Promise<{ problems: NeedsYouItem[]; added: NeedsYouItem[] }> {
  const rows = await db
    .select({ row: mercuryAccounts, archived: sourceAccounts.archived })
    .from(mercuryAccounts)
    .leftJoin(sourceAccounts, eq(sourceAccounts.id, mercuryAccounts.sourceAccountId))
    .where(eq(mercuryAccounts.companyId, companyId))
    .orderBy(asc(mercuryAccounts.source), asc(mercuryAccounts.name), asc(mercuryAccounts.mercuryAccountId));
  const problems: NeedsYouItem[] = [];
  const added: NeedsYouItem[] = [];
  for (const { row, archived } of rows) {
    const { mercuryAccountId, name } = row;
    // An unmapped account Mercury has since ended, or left out of its last listing, is nothing to add (M3, N4).
    if (awaitsMapping(row)) {
      added.push({ kind: "newMercuryAccount", mercuryAccountId, name });
    }
    if (row.mapping === null || row.sourceAccountId === null || archived) continue;
    problems.push(...accountProblems(row, unanswered));
  }
  return { problems, added };
}

/** Sync problems, the AI note and new accounts: only with a saved Mercury token. */
async function syncItems(db: BooksDb, companyId: string): Promise<SyncItems> {
  const [conn] = await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
  if (!conn?.tokenLast4) return NO_SYNC;
  const { latest, lastOk } = await runsOf(db, companyId);
  // From the last good run: a run in progress has no counts yet, and a failed one records none.
  const accounts = await accountItems(db, companyId, unansweredOf(lastOk));
  const problems: NeedsYouItem[] = [];
  if (latest?.ok === false) {
    const code = latest.errorCode ?? "SYNC_FAILED";
    const fix = TOKEN_CODES.has(code) ? "replaceToken" : "tryAgain";
    problems.push({ kind: "syncProblem", code, message: latest.errorMessage ?? "", fix, mercuryAccountId: null });
  }
  const categorize = lastCategorizeOf(latest);
  return {
    problems: [...problems, ...accounts.problems],
    // Shown only beside "Needs a category" (review I6): `needsYou` drops it when there is none.
    aiNote: categorize?.status === "aiFailed" ? [{ kind: "aiNote", code: categorize.code }] : [],
    newAccounts: accounts.added,
    syncedAt: lastOk?.finishedAt?.toISOString() ?? null,
  };
}

/**
 * Staged imports (a file or Mercury), oldest first, with the rows the review counts (`counts.total`: every row not
 * excluded), in one query. A batch with no rows left is left out.
 */
async function importItems(db: BooksDb, companyId: string): Promise<NeedsYouItem[]> {
  const rows = await db
    .select({
      batchId: importBatches.id,
      format: importBatches.format,
      fileName: files.fileName,
      accountName: sourceAccounts.name,
      rows: sql<number>`count(${importRows.id}) filter (where not ${importRows.excluded})::int`,
    })
    .from(importBatches)
    .innerJoin(sourceAccounts, eq(sourceAccounts.id, importBatches.sourceAccountId))
    .leftJoin(files, eq(files.id, importBatches.fileId))
    .leftJoin(importRows, eq(importRows.batchId, importBatches.id))
    .where(and(eq(importBatches.companyId, companyId), eq(importBatches.status, "staged")))
    .groupBy(importBatches.id, files.fileName, sourceAccounts.name)
    .orderBy(asc(importBatches.createdAt), asc(importBatches.id));
  return rows
    .filter((r) => r.rows > 0)
    .map((r) => ({
      kind: "continueImport",
      batchId: r.batchId,
      name: r.format === "mercuryApi" ? `${BANK_CONNECTION_NAME}: ${r.accountName}` : (r.fileName ?? r.accountName),
      rows: r.rows,
    }));
}

/**
 * Statement months the books don't match, and marked months that changed since (`stale`), after the close date
 * through last month's end (Home's "Books vs bank" window). One item per account and period.
 */
async function bankItems(db: BooksDb, companyId: string, today: string): Promise<NeedsYouItem[]> {
  const facts = await companyFacts(db, companyId);
  const window = { after: facts.closeDate, through: lastMonthEnd(today) };
  const items: NeedsYouItem[] = [];
  for (const account of await reconcileAccounts(db, companyId)) {
    if (account.archived) continue;
    for (const p of await periodsIn(db, companyId, account, facts, window)) {
      const stale = p.status === "stale";
      const off = p.statement !== null && p.differenceCents !== 0n;
      if (!stale && !off) continue;
      items.push({
        kind: "booksNotBank",
        sourceAccountId: account.id,
        accountName: account.name,
        endDate: p.endDate,
        booksCents: p.ledgerCents,
        bankCents: p.statement?.endingCents ?? p.ledgerCents,
        changedAfterMatch: stale,
      });
    }
  }
  return items;
}

/** Open cleanup tasks (never a retired "uncategorized" one: those rows are under "Needs a category"). */
async function taskItems(db: BooksDb, companyId: string): Promise<NeedsYouItem[]> {
  const open = await listTasks(db, companyId, { status: "open" });
  return open
    .filter((t) => t.kind !== "uncategorizedBalance")
    .map((t) => ({
      kind: "toFix",
      taskId: t.id,
      taskKind: t.kind,
      title: t.title,
      journalEntryId: t.journalEntryId,
      ledgerId: t.ledgerId,
      periodDate: t.periodDate,
      priorPeriod: t.priorPeriod,
    }));
}

/** Deposits that fit an open invoice: match the payment. */
function matchItems(deposits: readonly UnmatchedDeposit[]): NeedsYouItem[] {
  return deposits.flatMap((d) =>
    d.bestInvoice
      ? [
          {
            kind: "matchPayment" as const,
            bankTransactionId: d.bankTransactionId,
            entryId: d.entryId,
            invoiceId: d.bestInvoice.invoiceId,
            invoiceNumber: d.bestInvoice.number,
            amountCents: d.amountCents,
          },
        ]
      : [],
  );
}

/** "Check and approve" and "Needs a category", from one read of the unreviewed rows. */
async function rowItems(
  db: BooksDb,
  companyId: string,
  deposits: readonly UnmatchedDeposit[],
): Promise<NeedsYouItem[]> {
  const rows = await waitingRows(db, companyId);
  const proposed = new Set(deposits.filter((d) => d.bestInvoice !== null).map((d) => d.entryId));
  const approve = approveGroups(rows, proposed);
  const category = categoryGroups(rows, proposed);
  const total = (groups: RowGroup[]) => groups.reduce((n, g) => n + g.count, 0);
  return [
    ...(approve.length > 0 ? [{ kind: "checkAndApprove" as const, total: total(approve), groups: approve }] : []),
    ...(category.length > 0 ? [{ kind: "needsCategory" as const, total: total(category), groups: category }] : []),
  ];
}

/** Whether any entry is dated after the close date (else on or after the books start), and any on or before `yearEnd`. */
async function activityOf(db: BooksDb, company: Company, yearEnd: string): Promise<{ open: boolean; year: boolean }> {
  const res = await db.execute<{ open: boolean | null; year: boolean | null }>(sql`
    select bool_or(${company.closeDate}::date is null or e.entry_date > ${company.closeDate}::date) as open,
      bool_or(e.entry_date <= ${yearEnd}::date) as year
    from journal_entries e where e.company_id = ${company.id} and e.entry_date >= ${company.booksStartDate}::date`);
  return { open: res.rows[0]?.open === true, year: res.rows[0]?.year === true };
}

/** The months from `first` (`YYYY-MM`) whose last day is before `today`, each with that last day. */
function endedMonths(first: string, today: string): { month: string; through: string }[] {
  const months: { month: string; through: string }[] = [];
  for (let month = first; monthEnd(month) < today; month = addMonths(`${month}-01`, 1).slice(0, 7)) {
    months.push({ month, through: monthEnd(month) });
  }
  return months;
}

/**
 * The earliest month after the close date (else from the books start's), among those that have ended, whose close
 * checklist passes. Every ended month is asked, in order: a later month can pass when an earlier one doesn't (a
 * transfer out on Nov 30 that lands Dec 1 leaves November's clearing balance off and December's level). Tasks are
 * detected once, then one checklist per month.
 */
async function lockItems(db: BooksDb, company: Company, today: string, hasOpen: boolean): Promise<NeedsYouItem[]> {
  if (!hasOpen) return [];
  const first = (company.closeDate ? nextDate(company.closeDate) : company.booksStartDate).slice(0, 7);
  const months = endedMonths(first, today);
  if (months.length === 0) return [];
  const through = await firstClosableDate(
    db,
    company.id,
    months.map((m) => m.through),
    { today },
  );
  const hit = months.find((m) => m.through === through);
  return hit ? [{ kind: "readyToLock", ...hit }] : [];
}

/**
 * Year end for last year (Y), from Jan 1 until taxes are filed through Dec 31 of Y, when steps are left. Not for a
 * year before the books start or one the books have no entries in through its end.
 */
async function cpaItems(db: BooksDb, company: Company, today: string, hasYear: boolean): Promise<NeedsYouItem[]> {
  const taxYear = Number(today.slice(0, 4)) - 1;
  const yearEnd = `${taxYear}-12-31`;
  if (!hasYear || company.booksStartDate > yearEnd) return [];
  if (company.taxesFiledThrough !== null && company.taxesFiledThrough >= yearEnd) return [];
  const { items } = await yearEndChecklist(db, company.id, { taxYear, today });
  const stepsLeft = items.filter((i) => !i.ok).length;
  return stepsLeft > 0 ? [{ kind: "cpaReady", taxYear, stepsLeft }] : [];
}

/**
 * Everything that needs the owner, in spec §5.3's order; each kind left out when it has nothing. The read-only mirror
 * needs nothing. A bounded number of queries: per section (and per bank account), never per row.
 */
export async function needsYou(db: BooksDb, companyId: string, today: string): Promise<NeedsYou> {
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!company) throw new Error(`Unknown company ${companyId}`);
  if (company.kind === "mirror") return { items: [], count: 0, syncedAt: null };
  const activity = await activityOf(db, company, `${Number(today.slice(0, 4)) - 1}-12-31`);
  // First: the lock check re-detects cleanup tasks (once), so the task list read below is current. While someone is
  // writing it doesn't wait to: the list is then as of the last detection.
  const lock = await lockItems(db, company, today, activity.open);
  const sync = await syncItems(db, companyId);
  const deposits = await unmatchedDeposits(db, companyId, {});
  const rows = await rowItems(db, companyId, deposits);
  // The AI note says its rows are below as "Needs a category": never without them (review I6).
  const aiNote = rows.some((i) => i.kind === "needsCategory") ? sync.aiNote : [];
  const items: NeedsYouItem[] = [
    ...sync.problems,
    ...aiNote,
    ...(await importItems(db, companyId)),
    ...sync.newAccounts,
    ...(await bankItems(db, companyId, today)),
    ...(await taskItems(db, companyId)),
    ...matchItems(deposits),
    ...rows,
    ...lock,
    ...(await cpaItems(db, company, today, activity.year)),
  ];
  return { items, count: items.length, syncedAt: sync.syncedAt };
}
