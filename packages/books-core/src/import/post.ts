import { and, eq, inArray } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { bankTransactions, importBatches, importRows, ledgers } from "../db/schema.ts";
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
import { ImportBatchError, ImportGateError } from "./errors.ts";
import { getBatchReview } from "./review.ts";
import { refreshOtherBatches } from "./stage.ts";
import { type Repoint, type SettleContext, settleTransfer } from "./transfer-post.ts";

export interface PostResult {
  posted: number;
  skipped: number;
  held: number;
  transfersMatched: number;
  entriesRepointed: number;
  /** Locked existing entries a transfer matched: the user fixes each with a prior-period correction. */
  needsCorrection: { entryId: string; link: string }[];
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
  uncategorized: Map<string, string>;
  fingerprints: Map<string, Occurrence>;
  settle: SettleContext;
  rules: Map<string, RuleView>;
  result: PostResult;
  effects: BatchEffects;
}

async function uncategorizedLedgers(tx: Tx, companyId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: ledgers.id, purpose: ledgers.requiredPurpose })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), inArray(ledgers.requiredPurpose, ["uncatInflow", "uncatOutflow"])));
  return new Map(rows.map((r) => [r.purpose ?? "", r.id]));
}

/** The row's category, else Uncategorized Cash Inflow or Outflow by its sign. */
function categoryOf(ctx: PostContext, row: RowRecord): string {
  if (row.ledgerId) return row.ledgerId;
  const purpose = row.amountCents > 0n ? "uncatInflow" : "uncatOutflow";
  const id = ctx.uncategorized.get(purpose);
  if (!id) {
    const name = purpose === "uncatInflow" ? "Uncategorized Cash Inflow" : "Uncategorized Cash Outflow";
    throw new ImportBatchError(
      "MISSING_UNCATEGORIZED_LEDGER",
      `This company has no ${name} ledger; add it from the Chart of accounts or categorize "${row.description}"`,
    );
  }
  return id;
}

const METHOD: Record<NonNullable<RowRecord["categorySource"]>, string> = {
  rule: "rule",
  user: "user",
  transfer: "matched",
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
      reviewStatus: "unreviewed",
      categorizationMethod: row.categorySource ? METHOD[row.categorySource] : undefined,
      importBatchId: batch.id,
      lines: [
        { ledgerId: ctx.account.ledgerId, amountCents: row.amountCents, bankTransactionId },
        { ledgerId: categoryOf(ctx, row), amountCents: -row.amountCents },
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
    throw new ImportGateError("BATCH_NOT_STAGED", [], `Import batch ${batchId} is ${batch.status}, not staged`);
  }
  const { blockers } = await getBatchReview(tx, companyId, batchId);
  const [first] = blockers;
  if (first) throw new ImportGateError(first, blockers, `The batch can't post yet: ${blockers.join(", ")}`);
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

async function postRows(ctx: PostContext): Promise<void> {
  const rows = await loadRows(ctx.tx, ctx.batch.id);
  ctx.fingerprints = occurrences(ctx.batch.sourceAccountId, rows);
  for (const row of rows) {
    if (row.excluded) continue;
    if (row.status === "held") ctx.result.held++;
    else if (row.decision === "post") {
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
      uncategorized: await uncategorizedLedgers(tx, companyId),
      fingerprints: new Map(),
      settle: { tx, companyId, batchId: batch.id, closeDate, actor },
      rules: new Map((await listRules(tx, companyId)).map((r) => [r.id, r])),
      result: { posted: 0, skipped: 0, held: 0, transfersMatched: 0, entriesRepointed: 0, needsCorrection: [] },
      effects: { repoints: [], ruleHits: {} },
    };
    await postRows(ctx);
    await addRuleHits(tx, ctx.effects.ruleHits ?? {}, 1);
    await tx
      .update(importBatches)
      .set({ status: "posted", postedAt: new Date(), effects: ctx.effects })
      .where(eq(importBatches.id, batch.id));
    const { needsCorrection, ...counts } = ctx.result;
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
