import { eq } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { bankTransactions, importBatches, importRows } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { postEntry } from "../ledger/post.ts";
import { matchRule, recordRuleCategory } from "../rules/apply.ts";
import { addRuleHits, listRules, type RuleView } from "../rules/rules.ts";
import {
  type BatchRecord,
  type ImportAccount,
  loadBatch,
  loadImportAccount,
  loadRows,
  type RowRecord,
} from "./batch-data.ts";
import { type Occurrence, occurrences } from "./dedupe.ts";
import { ImportGateError } from "./errors.ts";
import { lockedThrough, newlyHeldWarnings, rowsAsOfNow } from "./held.ts";
import { getBatchReview } from "./review.ts";
import { refreshOtherBatches } from "./stage.ts";
import { type Repoint, type SettleContext, settleTransfer } from "./transfer-post.ts";
import { uncategorizedLedger } from "./uncategorized.ts";

export interface PostResult {
  posted: number;
  skipped: number;
  held: number;
  transfersMatched: number;
  entriesRepointed: number;
  /** Locked existing entries a transfer matched: the user fixes each with a prior-period correction. */
  needsCorrection: { entryId: string; link: string }[];
  /** Rows the close date caught since staging (held, not posted). */
  warnings: string[];
}

/** What posting changed beyond the batch's own rows, kept on the batch so undo can reverse it. */
export interface BatchEffects {
  repoints: Repoint[];
  /** Rows each rule categorized (undo takes the hits back). */
  ruleHits?: Record<string, number>;
}

interface PostContext {
  tx: Tx;
  companyId: string;
  batch: BatchRecord;
  account: ImportAccount;
  actor: string;
  locked: string | null;
  fingerprints: Map<string, Occurrence>;
  settle: SettleContext;
  rules: Map<string, RuleView>;
  result: PostResult;
  effects: BatchEffects;
}

/** The row's category, else Uncategorized Cash Inflow or Outflow by its sign (created if the chart lacks it). */
async function categoryOf(ctx: PostContext, row: RowRecord): Promise<string> {
  if (row.ledgerId) return row.ledgerId;
  const purpose = row.amountCents > 0n ? "uncatInflow" : "uncatOutflow";
  return uncategorizedLedger(ctx.tx, ctx.companyId, purpose, ctx.actor);
}

const METHOD: Record<NonNullable<RowRecord["categorySource"]>, string> = {
  rule: "rule",
  user: "user",
  transfer: "matched",
  ai: "ai",
};

/** One bank-feed row: a bank transaction and its entry (account line +amount, category line −amount). */
async function postRow(ctx: PostContext, row: RowRecord): Promise<{ bankTransactionId: string; entryId: string }> {
  const { tx, companyId, batch } = ctx;
  const bankTransactionId = crypto.randomUUID();
  await tx.insert(bankTransactions).values({
    id: bankTransactionId,
    companyId,
    sourceAccountId: batch.sourceAccountId,
    amountCents: row.amountCents,
    postedAt: new Date(`${row.date}T12:00:00Z`),
    postedStatus: "posted",
    description: row.description,
    // Only Mercury's own transaction ids are banking ids; a file's check or reference number never is.
    extBankId: batch.format === "mercuryApi" ? row.bankRef : null,
    importBatchId: batch.id,
    fingerprint: ctx.fingerprints.get(row.id)?.fingerprint ?? null,
    fingerprintOccurrence: ctx.fingerprints.get(row.id)?.occurrence ?? null,
  });
  const { id: entryId } = await postEntry(
    tx,
    companyId,
    {
      date: row.date,
      at: `${row.date}T12:00:00Z`,
      description: row.description,
      creationSource: "transaction",
      // The owner's own pick (or an AI suggestion they applied) is a review; a rule or transfer match is not.
      reviewStatus: row.categorySource === "user" || row.categorySource === "ai" ? "reviewed" : "unreviewed",
      categorizationMethod: row.categorySource ? METHOD[row.categorySource] : undefined,
      importBatchId: batch.id,
      lines: [
        { ledgerId: ctx.account.ledgerId, amountCents: row.amountCents, bankTransactionId },
        { ledgerId: await categoryOf(ctx, row), amountCents: -row.amountCents },
      ],
    },
    ctx.actor,
  );
  await tx.update(importRows).set({ postedBankTransactionId: bankTransactionId }).where(eq(importRows.id, row.id));
  await countRule(ctx, row, entryId);
  return { bankTransactionId, entryId };
}

/** A rule-categorized row gets its "Rule" evidence, and the rule a hit. */
async function countRule(ctx: PostContext, row: RowRecord, entryId: string): Promise<void> {
  const rule = row.categorySource === "rule" && row.ruleId ? ctx.rules.get(row.ruleId) : undefined;
  if (!rule) return;
  const matched = matchRule(rule, { ...row, sourceAccountId: ctx.batch.sourceAccountId });
  await recordRuleCategory(ctx.tx, ctx.companyId, entryId, rule, matched);
  const hits = ctx.effects.ruleHits ?? {};
  hits[rule.id] = (hits[rule.id] ?? 0) + 1;
  ctx.effects.ruleHits = hits;
}

async function assertCanPost(tx: Tx, companyId: string, batchId: string): Promise<BatchRecord> {
  await loadWritableCompany(tx, companyId);
  const batch = await loadBatch(tx, companyId, batchId);
  if (batch.status !== "staged") {
    throw new ImportGateError("BATCH_NOT_STAGED", [], `This import isn't waiting for your OK, so it can't be added`);
  }
  const { blockers } = await getBatchReview(tx, companyId, batchId);
  const [first] = blockers;
  if (first) throw new ImportGateError(first, blockers, `This import can't be added yet: ${blockers.join(", ")}`);
  return batch;
}

/** A transfer row's match, repoint or correction link, counted into the result and kept in `effects`. */
async function settle(ctx: PostContext, row: RowRecord, bankTransactionId: string): Promise<void> {
  const done = await settleTransfer(ctx.settle, row, bankTransactionId);
  if (done.matched) ctx.result.transfersMatched++;
  if (done.repoint) {
    ctx.effects.repoints.push(done.repoint);
    ctx.result.entriesRepointed++;
  }
  if (done.needsCorrection) ctx.result.needsCorrection.push(done.needsCorrection);
}

/** A row the close date caught since staging is stored as held, so the batch shows what happened to it. */
async function keepHeld(ctx: PostContext, row: RowRecord, wasHeld: boolean): Promise<void> {
  ctx.result.held++;
  if (wasHeld) return;
  await ctx.tx.update(importRows).set({ status: "held", decision: row.decision }).where(eq(importRows.id, row.id));
}

/** Posts the rows decided `post`; held rows (stored, newly locked, or already handled by the user) never post. */
async function postRows(ctx: PostContext): Promise<void> {
  const stored = await loadRows(ctx.tx, ctx.batch.id);
  const wasHeld = new Set(stored.filter((r) => r.status === "held").map((r) => r.id));
  const { rows, newlyHeld } = rowsAsOfNow(stored, ctx.locked);
  ctx.result.warnings.push(...newlyHeldWarnings(newlyHeld));
  ctx.fingerprints = occurrences(ctx.batch.sourceAccountId, stored);
  for (const row of rows) {
    if (row.excluded) continue;
    if (row.status === "held") await keepHeld(ctx, row, wasHeld.has(row.id));
    else if (row.decision === "post" && row.amountCents !== 0n) {
      const { bankTransactionId } = await postRow(ctx, row);
      ctx.result.posted++;
      await settle(ctx, row, bankTransactionId);
    } else ctx.result.skipped++;
  }
}

/**
 * Posts a reviewed batch in one transaction: each row decided `post` becomes a bank transaction and an unreviewed
 * bank-feed entry; held rows never post. `ImportGateError` unless the review allows it (`canPost`). Audited
 * `import.post`; the cleanup detectors run afterwards in the same transaction.
 */
export async function postBatch(db: BooksDb, companyId: string, batchId: string, actor: string): Promise<PostResult> {
  return db.transaction(async (tx) => {
    const batch = await assertCanPost(tx, companyId, batchId);
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const ctx: PostContext = {
      tx,
      companyId,
      batch,
      account: await loadImportAccount(tx, companyId, batch.sourceAccountId),
      actor,
      locked: await lockedThrough(tx, companyId),
      fingerprints: new Map(),
      settle: { tx, companyId, batchId: batch.id, closeDate, actor },
      rules: new Map((await listRules(tx, companyId)).map((r) => [r.id, r])),
      result: {
        posted: 0,
        skipped: 0,
        held: 0,
        transfersMatched: 0,
        entriesRepointed: 0,
        needsCorrection: [],
        warnings: [],
      },
      effects: { repoints: [], ruleHits: {} },
    };
    await postRows(ctx);
    await addRuleHits(tx, ctx.effects.ruleHits ?? {}, 1);
    await tx
      .update(importBatches)
      .set({ status: "posted", postedAt: new Date(), effects: ctx.effects })
      .where(eq(importBatches.id, batch.id));
    const { needsCorrection, warnings: _warnings, ...counts } = ctx.result;
    await writeAudit(tx, companyId, {
      actor,
      action: "import.post",
      entityType: "import_batch",
      entityId: batch.id,
      after: { ...counts, needsCorrection: needsCorrection.map((n) => n.entryId) },
    });
    await refreshOtherBatches(tx, companyId, batch.id);
    await detectInTransaction(tx, companyId, localToday());
    return ctx.result;
  });
}
