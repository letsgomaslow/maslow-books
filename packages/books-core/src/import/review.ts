import { and, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { type StartingBalanceFix, startingBalanceFix } from "../accounts/starting-balance.ts";
import type { AiRegistry } from "../ai/registry.ts";
import { chosenProvider } from "../ai/run.ts";
import type { ProviderId } from "../ai/types.ts";
import { bankTransactions, files, importBatches, importRows, ledgers, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import { groupKey, titleCase } from "../rules/suggest.ts";
import { getAiSettings } from "../settings/app-settings.ts";
import { type BatchRecord, loadBatch, loadRows, type RowRecord } from "./batch-data.ts";
import { bookedCentsSql } from "./booked-cents.ts";
import { fitidAmountWarnings } from "./dedupe.ts";
import type { ImportBlocker } from "./errors.ts";
import { type Continuity, continuity, type TieOut, tieOut, UNKNOWN_CONTINUITY } from "./gate.ts";
import { lockedThrough, newlyHeldWarnings, rowsAsOfNow } from "./held.ts";
import { takenTransfers } from "./transfer-post.ts";
import { proposalOf } from "./transfers.ts";
import type {
  AiAttempt,
  CategorySource,
  CsvPreview,
  Extractor,
  ImportFormat,
  ParseFailureReason,
  RowDecision,
  RowStatus,
  StatementBalances,
  StatementKind,
  TransferProposal,
} from "./types.ts";

export interface DuplicateOf {
  /** The posted bank transaction this row repeats; null when it repeats a row staged in another batch. */
  bankTransactionId: string | null;
  importRowId: string | null;
  date: string;
  description: string;
  amountCents: Cents;
  batchId: string | null;
  /** The repeated row is a held row that already has a prior-period correction: this one is already in the books. */
  correctionEntryId: string | null;
}

export interface ReviewRow {
  id: string;
  index: number;
  date: string;
  description: string;
  amountCents: Cents;
  runningBalanceCents: Cents | null;
  excluded: boolean;
  edited: boolean;
  added: boolean;
  status: RowStatus;
  decision: RowDecision | null;
  duplicateOf: DuplicateOf | null;
  transfer: TransferProposal | null;
  category: {
    ledgerId: string | null;
    ledgerName: string | null;
    source: CategorySource | null;
    ruleId: string | null;
  };
  /** A held row's prior-period correction, once posted. */
  correctionEntryId: string | null;
  /** A held row whose transaction the books already hold (booked, or corrected before): dismiss it, don't correct it. */
  alreadyInBooks: boolean;
}

export interface ReviewGroup {
  /** `groupKey` of the group's descriptions; the field keeps its name, as Apply and the AI suggestions send it back. */
  payeeKey: string;
  label: string;
  count: number;
  totalCents: Cents;
  ledgerId: string | null;
}

export interface BatchReview {
  batch: {
    id: string;
    sourceAccountId: string;
    sourceAccountName: string;
    statementKind: StatementKind;
    format: ImportFormat;
    extractor: Extractor;
    fileName: string | null;
    status: BatchRecord["status"];
    createdAt: Date;
    postedAt: Date | null;
    sameFileBatch: { id: string; createdAt: Date } | null;
  };
  parse: { ok: true } | { ok: false; reason: ParseFailureReason; message: string };
  /** The last AI reading that failed without touching a good reading (it doesn't block posting); null otherwise. */
  aiAttempt: AiAttempt | null;
  /** "Read with <provider label>", or the hint to turn one on; null when the batch doesn't need it (`aiOfferFor`). */
  aiOffer: AiOffer | null;
  csv: CsvPreview | null;
  balances: StatementBalances;
  tieOut: TieOut;
  continuity: Continuity;
  /** The starting balance that would connect a staged statement file with a gap to the books (design §4 A1). */
  startingBalanceFix: StartingBalanceFix | null;
  rows: ReviewRow[];
  groups: ReviewGroup[];
  counts: {
    total: number;
    toPost: number;
    duplicates: number;
    probable: number;
    held: number;
    transfers: number;
    undecided: number;
  };
  canPost: boolean;
  blockers: ImportBlocker[];
  /** The extractor's warnings, and rows the close date has caught since staging (they will be held). */
  warnings: string[];
  /** Skipped content that may be a transaction; the batch posts only once the user acknowledges it. */
  acknowledge: { items: string[]; acknowledgedAt: Date | null };
}

export const balancesOf = (b: BatchRecord): StatementBalances => ({
  periodStart: b.periodStart,
  periodEnd: b.periodEnd,
  beginningCents: b.beginningCents,
  endingCents: b.endingCents,
  source: b.balanceSource,
});

const NOT_VERIFIABLE: TieOut = {
  status: "notVerifiable",
  expectedEndingCents: null,
  differenceCents: null,
  firstBreak: null,
};

/**
 * The tie-out over every row still on the statement: duplicates and held rows count, excluded rows don't. A Mercury
 * sync window without statement balances is `notVerifiable` (no closed statement covers it yet; the statement check
 * verifies the account ledger after posting); a file without balances still `needsBalances`.
 */
export function batchTieOut(batch: BatchRecord, rows: readonly RowRecord[]): TieOut {
  const balances = balancesOf(batch);
  const unbalanced = balances.beginningCents === null || balances.endingCents === null;
  if (batch.format === "mercuryApi" && unbalanced) return NOT_VERIFIABLE;
  const onStatement = rows.filter((r) => !r.excluded).map((r) => ({ ...r, index: r.idx }));
  return tieOut(onStatement, balances, batch.statementKind);
}

async function bankDuplicates(db: DbOrTx, ids: string[]): Promise<Map<string, DuplicateOf>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: bankTransactions.id,
      description: bankTransactions.description,
      // The books' amount: an exported card row's stored amount has the opposite sign (`bookedCentsSql`).
      amountCents: sql<string>`${bookedCentsSql(sql.raw(`"bank_transactions"`))}::text`,
      batchId: bankTransactions.importBatchId,
      date: sql<string>`coalesce((select e.entry_date::text from journal_lines l join journal_entries e
        on e.id = l.journal_entry_id where l.bank_transaction_id = "bank_transactions"."id" limit 1),
        to_char("bank_transactions"."posted_at" at time zone 'UTC', 'YYYY-MM-DD'))`,
    })
    .from(bankTransactions)
    .where(inArray(bankTransactions.id, ids));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        bankTransactionId: r.id,
        importRowId: null,
        date: r.date,
        description: r.description ?? "",
        amountCents: BigInt(r.amountCents),
        batchId: r.batchId,
        correctionEntryId: null,
      },
    ]),
  );
}

async function stagedDuplicates(db: DbOrTx, ids: string[]): Promise<Map<string, DuplicateOf>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(importRows).where(inArray(importRows.id, ids));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        bankTransactionId: null,
        importRowId: r.id,
        date: r.date,
        description: r.description,
        amountCents: r.amountCents,
        batchId: r.batchId,
        correctionEntryId: r.postedEntryId,
      },
    ]),
  );
}

async function ledgerNames(db: DbOrTx, companyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: ledgers.id, name: ledgers.name })
    .from(ledgers)
    .where(eq(ledgers.companyId, companyId));
  return new Map(rows.map((r) => [r.id, r.name]));
}

interface Lookups {
  bank: Map<string, DuplicateOf>;
  staged: Map<string, DuplicateOf>;
  names: Map<string, string>;
}

function toReviewRow(r: RowRecord, l: Lookups): ReviewRow {
  const duplicateOf =
    (r.duplicateOfBankTransactionId && l.bank.get(r.duplicateOfBankTransactionId)) ||
    (r.duplicateOfImportRowId && l.staged.get(r.duplicateOfImportRowId)) ||
    null;
  return {
    id: r.id,
    index: r.idx,
    date: r.date,
    description: r.description,
    amountCents: r.amountCents,
    runningBalanceCents: r.runningBalanceCents,
    excluded: r.excluded,
    edited: r.edited,
    added: r.added,
    status: r.status,
    decision: r.decision,
    duplicateOf,
    transfer: proposalOf(r),
    category: {
      ledgerId: r.ledgerId,
      ledgerName: r.ledgerId ? (l.names.get(r.ledgerId) ?? null) : null,
      source: r.categorySource,
      ruleId: r.ruleId,
    },
    correctionEntryId: r.postedEntryId,
    alreadyInBooks: r.status === "held" && duplicateOf !== null,
  };
}

/** A row the review offers to categorize with its payee group: new, posting and still uncategorized. */
export const groupable = (r: RowRecord): boolean =>
  !r.excluded && r.status === "new" && r.decision === "post" && r.ledgerId === null;

/** Uncategorized new rows grouped by payee (`groupKey`: past bank prefixes like `WIRE IN`), largest first. */
function groupsOf(rows: readonly RowRecord[]): ReviewGroup[] {
  const groups = new Map<string, ReviewGroup>();
  for (const r of rows.filter(groupable)) {
    const key = groupKey(r.description);
    if (key === "") continue;
    const g = groups.get(key) ?? { payeeKey: key, label: titleCase(key), count: 0, totalCents: 0n, ledgerId: null };
    g.count++;
    g.totalCents += r.amountCents;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.payeeKey.localeCompare(b.payeeKey));
}

function countsOf(rows: readonly ReviewRow[]): BatchReview["counts"] {
  const live = rows.filter((r) => !r.excluded);
  const n = (f: (r: ReviewRow) => boolean) => live.filter(f).length;
  return {
    total: live.length,
    toPost: n((r) => r.status !== "held" && r.decision === "post" && r.amountCents !== 0n),
    duplicates: n((r) => r.status === "duplicate"),
    probable: n((r) => r.status === "probableDuplicate"),
    held: n((r) => r.status === "held"),
    transfers: n((r) => r.transfer !== null),
    undecided: n((r) => r.status !== "held" && r.decision === null),
  };
}

function blockersOf(batch: BatchRecord, tie: TieOut, counts: BatchReview["counts"], taken: number): ImportBlocker[] {
  const blockers: ImportBlocker[] = [];
  if (batch.parseReason) blockers.push("PARSE_FAILED");
  // `notVerifiable` is accepted only for the Mercury sync; a file must tie out.
  const unverified = tie.status === "notVerifiable" && batch.format !== "mercuryApi";
  if (tie.status === "needsBalances" || unverified) blockers.push("NEEDS_BALANCES");
  if (tie.status === "difference") blockers.push("NOT_TIED_OUT");
  if (counts.undecided > 0) blockers.push("UNDECIDED_ROWS");
  if (taken > 0) blockers.push("TRANSFER_TAKEN");
  if ((batch.mustAcknowledge ?? []).length > 0 && batch.acknowledgedAt === null) blockers.push("UNACKNOWLEDGED_SKIPS");
  return blockers;
}

async function header(db: DbOrTx, batch: BatchRecord): Promise<BatchReview["batch"]> {
  const [account] = await db
    .select({ name: sourceAccounts.name })
    .from(sourceAccounts)
    .where(eq(sourceAccounts.id, batch.sourceAccountId));
  const [file] = batch.fileId
    ? await db
        .select({ name: files.fileName })
        .from(files)
        .where(and(eq(files.id, batch.fileId)))
    : [];
  return {
    id: batch.id,
    sourceAccountId: batch.sourceAccountId,
    sourceAccountName: account?.name ?? "",
    statementKind: batch.statementKind,
    format: batch.format,
    extractor: batch.extractor,
    fileName: file?.name ?? null,
    status: batch.status,
    createdAt: batch.createdAt,
    postedAt: batch.postedAt,
    sameFileBatch: await sameFileBatch(db, batch),
  };
}

/** An earlier, non-discarded batch of the same file (same SHA-256): "You uploaded this file on <date>". */
async function sameFileBatch(db: DbOrTx, batch: BatchRecord): Promise<{ id: string; createdAt: Date } | null> {
  if (!batch.fileId) return null;
  const [hit] = await db
    .select({ id: importBatches.id, createdAt: importBatches.createdAt })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.fileId, batch.fileId),
        ne(importBatches.id, batch.id),
        ne(importBatches.status, "discarded"),
        lte(importBatches.createdAt, batch.createdAt),
      ),
    )
    .orderBy(desc(importBatches.createdAt))
    .limit(1);
  return hit ?? null;
}

async function lookupsFor(db: DbOrTx, companyId: string, records: readonly RowRecord[]): Promise<Lookups> {
  return {
    bank: await bankDuplicates(
      db,
      records.flatMap((r) => r.duplicateOfBankTransactionId ?? []),
    ),
    staged: await stagedDuplicates(
      db,
      records.flatMap((r) => r.duplicateOfImportRowId ?? []),
    ),
    names: await ledgerNames(db, companyId),
  };
}

const parseOf = (batch: BatchRecord): BatchReview["parse"] =>
  batch.parseReason
    ? { ok: false, reason: batch.parseReason as ParseFailureReason, message: batch.parseMessage ?? "" }
    : { ok: true };

/**
 * Another staged statement file for the account that starts earlier, or whose start isn't known (a CSV without
 * statement balances). Its rows aren't in the books yet, so the gap this file shows may include them, and a starting
 * balance set from this file would double-count them once that one posts.
 */
async function earlierStagedFile(db: DbOrTx, companyId: string, batch: BatchRecord, periodStart: string) {
  const [hit] = await db
    .select({ id: importBatches.id })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.sourceAccountId, batch.sourceAccountId),
        eq(importBatches.status, "staged"),
        ne(importBatches.format, "mercuryApi"),
        ne(importBatches.id, batch.id),
        or(isNull(importBatches.periodStart), lt(importBatches.periodStart, periodStart)),
      ),
    )
    .limit(1);
  return hit !== undefined;
}

/**
 * The statement against the books before it, and for a staged statement file with a gap the starting balance that
 * would close it (`startingBalanceFix`, measured the day before the period start). A Mercury sync batch is `unknown`
 * and is never offered one; nor is a file while an earlier file for the account is still staged (`earlierStagedFile`).
 */
async function linkOf(
  db: DbOrTx,
  companyId: string,
  batch: BatchRecord,
): Promise<Pick<BatchReview, "continuity" | "startingBalanceFix">> {
  if (batch.format === "mercuryApi") return { continuity: UNKNOWN_CONTINUITY, startingBalanceFix: null };
  const balances = balancesOf(batch);
  const link = await continuity(db, companyId, batch.sourceAccountId, balances, batch.statementKind);
  const { periodStart, beginningCents } = balances;
  const none = { continuity: link, startingBalanceFix: null };
  if (batch.status !== "staged" || link.status !== "gap") return none;
  if (periodStart === null || beginningCents === null) return none;
  if (await earlierStagedFile(db, companyId, batch, periodStart)) return none;
  const gap = { on: addDays(periodStart, -1), booksMinusStatementCents: link.ledgerBalanceCents - beginningCents };
  return { continuity: link, startingBalanceFix: await startingBalanceFix(db, companyId, batch.sourceAccountId, gap) };
}

/**
 * Everything the review screen shows for a batch, and whether it may post (`canPost`, `blockers`). Give it the
 * server's AI registry (`opts.ai`) so the review can offer "Read with <provider>"; without one no provider can be
 * named, and a batch that needs a reading gets the Settings hint.
 */
export async function getBatchReview(
  db: DbOrTx,
  companyId: string,
  batchId: string,
  opts: { ai?: AiRegistry } = {},
): Promise<BatchReview> {
  const batch = await loadBatch(db, companyId, batchId);
  const stored = await loadRows(db, batch.id);
  const staged = batch.status === "staged";
  const now = staged ? rowsAsOfNow(stored, await lockedThrough(db, companyId)) : { rows: stored, newlyHeld: 0 };
  const records = now.rows;
  const taken = staged
    ? (
        await takenTransfers(
          db,
          records.filter((r) => r.status !== "held"),
        )
      ).length
    : 0;
  const lookups = await lookupsFor(db, companyId, records);
  const rows = records.map((r) => toReviewRow(r, lookups));
  const tie = batchTieOut(batch, records);
  const counts = countsOf(rows);
  const blockers = blockersOf(batch, tie, counts, taken);
  const balances = balancesOf(batch);
  const parse = parseOf(batch);
  return {
    batch: await header(db, batch),
    parse,
    aiAttempt: batch.aiAttempt ?? null,
    aiOffer: await aiOfferFor(db, opts.ai, batch, parse, tie),
    csv: (batch.csvMapping as { preview?: CsvPreview } | null)?.preview ?? null,
    balances,
    tieOut: tie,
    ...(await linkOf(db, companyId, batch)),
    rows,
    groups: groupsOf(records),
    counts,
    canPost: staged && blockers.length === 0,
    blockers,
    warnings: [
      ...(batch.warnings ?? []),
      ...newlyHeldWarnings(now.newlyHeld),
      ...(await fitidAmountWarnings(db, batch, records)),
    ],
    acknowledge: { items: batch.mustAcknowledge ?? [], acknowledgedAt: batch.acknowledgedAt },
  };
}

/** "Read with <provider>", or why it can't be offered. */
export type AiOffer = { providerId: ProviderId; label: string } | { reason: string };

export const TURN_ON_AI_HINT = "Turn on an AI provider in Settings → AI providers to read this file.";
/** A scan, with a statement provider that reads only a PDF's text (a local model, R6). */
export const LOCAL_SCAN_HINT =
  "A local model can't read a scan. Choose another provider for statements in Settings → AI providers, or type the rows yourself.";

/** Readings the local PDF reader (or an earlier AI reading) couldn't make: an AI reading may do better. */
const AI_MAY_READ = new Set<ParseFailureReason>(["imageOnly", "unrecognized", "aiFailed"]);

/**
 * The review's "Read with <provider label>": offered only for a staged PDF whose reading failed (a scan, a layout the
 * local reader doesn't know, or a failed AI reading, which may be tried again) or doesn't tie out; null otherwise.
 * It names the statement provider when that is on and reads PDFs (or, for a local model, a PDF's text and the file
 * isn't a scan); for a scan with a local model it says why not; else it says how to turn one on.
 */
async function aiOfferFor(
  db: DbOrTx,
  registry: AiRegistry | undefined,
  batch: BatchRecord,
  parse: BatchReview["parse"],
  tie: TieOut,
): Promise<AiOffer | null> {
  if (batch.format !== "pdf" || batch.status !== "staged") return null;
  const unread = !parse.ok && AI_MAY_READ.has(parse.reason);
  if (!unread && tie.status !== "difference") return null;
  const chosen = registry ? chosenProvider(await getAiSettings(db), registry, "statement") : null;
  if (!chosen?.enabled) return { reason: TURN_ON_AI_HINT };
  const { capabilities, label } = chosen.provider.descriptor;
  if (capabilities.pdf) return { providerId: chosen.id, label };
  if (!capabilities.pdfText) return { reason: TURN_ON_AI_HINT };
  // A text-only reader can't read a scan; a scan already marked aiFailed is still offered and refused cleanly (R18).
  if (!parse.ok && parse.reason === "imageOnly") return { reason: LOCAL_SCAN_HINT };
  return { providerId: chosen.id, label };
}
