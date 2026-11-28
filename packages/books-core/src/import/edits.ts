import { eq, inArray, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { importBatches, importRows } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { assertLedgersExist, validateDate } from "../ledger/entry-validation.ts";
import type { Cents } from "../money.ts";
import { type RuleView, saveRule } from "../rules/rules.ts";
import { groupKey, isPrefixWord, titleCase } from "../rules/suggest.ts";
import { analyzeBatch } from "./analyses.ts";
import { type BatchRecord, loadRow, loadRows, loadStagedBatch, type RowRecord } from "./batch-data.ts";
import { assertRowCategory } from "./category-target.ts";
import { ImportBatchError } from "./errors.ts";
import { groupable } from "./review.ts";
import { reanalyzeOtherBatches } from "./stage.ts";
import {
  candidatesOf,
  findClearingLedger,
  proposalFor,
  proposalOf,
  type StoredTransfer,
  transferGraph,
} from "./transfers.ts";

export interface BalancesPatch {
  periodStart?: string | null;
  periodEnd?: string | null;
  beginningCents?: Cents | null;
  endingCents?: Cents | null;
}

export interface RowPatch {
  date?: string;
  description?: string;
  amountCents?: Cents;
  excluded?: boolean;
  decision?: "post" | "skip";
  /** The row's category; null clears the user's choice (rules may categorize it again). */
  ledgerId?: string | null;
}

const json = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x)));

/** A staged batch of a writable company, for an edit; the edit then re-runs the analyses. */
async function editing<T>(
  db: BooksDb,
  companyId: string,
  batchId: string,
  edit: (tx: Tx, batch: BatchRecord) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const batch = await loadStagedBatch(tx, companyId, batchId);
    const result = await edit(tx, batch);
    await analyzeBatch(tx, batch);
    await reanalyzeOtherBatches(tx, companyId, batch);
    return result;
  });
}

/** Where the skipped lines were (CSV "Line N skipped…", PDF "Page N: skipped…"), never what they said (ruling F-2). */
function skippedWhere(items: readonly string[]): { count: number; lines: number[]; pages: number[] } {
  const numbers = (re: RegExp) =>
    items.flatMap((item) => {
      const n = re.exec(item)?.[1];
      return n ? [Number(n)] : [];
    });
  return { count: items.length, lines: numbers(/^Line (\d+) /), pages: numbers(/^Page (\d+):/) };
}

/**
 * The user has looked at the skipped lines the review lists and confirms none is a missing transaction (or has added
 * it by hand): the `UNACKNOWLEDGED_SKIPS` blocker lifts. Audited `import.acknowledge_skipped` with the lines' count
 * and numbers only.
 */
export async function acknowledgeSkipped(db: BooksDb, companyId: string, batchId: string, actor: string) {
  await editing(db, companyId, batchId, async (tx, batch) => {
    await tx.update(importBatches).set({ acknowledgedAt: new Date() }).where(eq(importBatches.id, batch.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "import.acknowledge_skipped",
      entityType: "import_batch",
      entityId: batch.id,
      after: skippedWhere(batch.mustAcknowledge ?? []),
    });
  });
}

/** The user types or fixes the statement's balances (source becomes `user`), audited `import.set_balances`. */
export async function setBalances(
  db: BooksDb,
  companyId: string,
  batchId: string,
  patch: BalancesPatch,
  actor: string,
): Promise<void> {
  await editing(db, companyId, batchId, async (tx, batch) => {
    for (const d of [patch.periodStart, patch.periodEnd]) if (d) validateDate(d);
    const changes = { ...patch, balanceSource: "user" as const };
    await tx.update(importBatches).set(changes).where(eq(importBatches.id, batch.id));
    const before = {
      periodStart: batch.periodStart,
      periodEnd: batch.periodEnd,
      beginningCents: batch.beginningCents,
      endingCents: batch.endingCents,
    };
    await writeAudit(tx, companyId, {
      actor,
      action: "import.set_balances",
      entityType: "import_batch",
      entityId: batch.id,
      before: json(before),
      after: json(patch),
    });
  });
}

async function rowChanges(tx: Tx, batch: BatchRecord, row: RowRecord, patch: RowPatch): Promise<Partial<RowRecord>> {
  const companyId = batch.companyId;
  const changes: Partial<RowRecord> = {};
  if (patch.date !== undefined) validateDate(patch.date);
  for (const k of ["date", "description", "amountCents"] as const) {
    if (patch[k] !== undefined && patch[k] !== row[k]) Object.assign(changes, { [k]: patch[k], edited: true });
  }
  if (patch.excluded !== undefined) changes.excluded = patch.excluded;
  if (patch.decision !== undefined) {
    if (row.status === "held" && patch.decision === "post") {
      throw new ImportBatchError("ROW_HELD", "A held row is in a locked month: dismiss it or use Fix in a later month");
    }
    changes.decision = patch.decision;
  }
  if (patch.ledgerId !== undefined) {
    if (patch.ledgerId !== null) {
      await assertLedgersExist(tx, companyId, [patch.ledgerId]);
      await assertRowCategory(tx, companyId, batch.sourceAccountId, patch.ledgerId);
    }
    changes.ledgerId = patch.ledgerId;
    changes.categorySource = patch.ledgerId === null ? null : "user";
    changes.ruleId = null;
  }
  return changes;
}

/** Fix a row, exclude junk, decide a duplicate, or set its category; audited `import.edit_row`. */
export async function editRow(
  db: BooksDb,
  companyId: string,
  batchId: string,
  rowId: string,
  patch: RowPatch,
  actor: string,
): Promise<void> {
  await editing(db, companyId, batchId, async (tx, batch) => {
    const row = await loadRow(tx, batch, rowId);
    const changes = await rowChanges(tx, batch, row, patch);
    if (Object.keys(changes).length > 0) await tx.update(importRows).set(changes).where(eq(importRows.id, row.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "import.edit_row",
      entityType: "import_row",
      entityId: row.id,
      before: json({ date: row.date, description: row.description, amountCents: row.amountCents }),
      after: json({ batchId, ...patch }),
    });
  });
}

/** Add a row the file missed (it goes after the file's rows), audited `import.edit_row`. */
export async function addRow(
  db: BooksDb,
  companyId: string,
  batchId: string,
  row: { date: string; description: string; amountCents: Cents },
  actor: string,
): Promise<{ rowId: string }> {
  validateDate(row.date);
  return editing(db, companyId, batchId, async (tx, batch) => {
    const [max] = await tx
      .select({ idx: sql<number | null>`max(${importRows.idx})` })
      .from(importRows)
      .where(eq(importRows.batchId, batch.id));
    const id = crypto.randomUUID();
    await tx.insert(importRows).values({
      id,
      batchId: batch.id,
      companyId,
      idx: (max?.idx ?? -1) + 1,
      ...row,
      added: true,
      decision: "post",
    });
    await writeAudit(tx, companyId, {
      actor,
      action: "import.edit_row",
      entityType: "import_row",
      entityId: id,
      after: json({ batchId, added: true, ...row }),
    });
    return { rowId: id };
  });
}

/**
 * The user confirms or changes a row's transfer (`counterpartId`, one of the row's candidates; NOT_A_TRANSFER_CANDIDATE
 * otherwise, MISSING_CLEARING_LEDGER when the chart can't book it) or removes it (null; it is not proposed again).
 * Audited `import.set_transfer`.
 */
export async function setTransfer(
  db: BooksDb,
  companyId: string,
  batchId: string,
  rowId: string,
  choice: { counterpartId: string | null },
  actor: string,
): Promise<void> {
  await editing(db, companyId, batchId, async (tx, batch) => {
    const row = await loadRow(tx, batch, rowId);
    const transfer = choice.counterpartId === null ? removedTransfer() : await chosenTransfer(tx, batch, row, choice);
    await tx.update(importRows).set({ transfer }).where(eq(importRows.id, row.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "import.set_transfer",
      entityType: "import_row",
      entityId: row.id,
      before: { counterpartId: proposalOf(row)?.counterpart.id ?? null },
      after: { batchId, counterpartId: choice.counterpartId },
    });
  });
}

const removedTransfer = (): StoredTransfer => ({
  userSet: true,
  proposal: null,
  clearingLedgerId: null,
  bankTransactionId: null,
  entryId: null,
});

async function chosenTransfer(
  tx: Tx,
  batch: BatchRecord,
  row: RowRecord,
  choice: { counterpartId: string | null },
): Promise<StoredTransfer> {
  const rows = await loadRows(tx, batch.id);
  const graph = await transferGraph(tx, batch, rows);
  const node = graph.nodes.get(`row:${row.id}`);
  const paired = candidatesOf(graph, row.id).find((c) => c.other.id === choice.counterpartId);
  if (!node || !paired) {
    throw new ImportBatchError("NOT_A_TRANSFER_CANDIDATE", "That transaction can't be this row's other side");
  }
  if (!graph.clearing[paired.edge.kind] && paired.other.type !== "posted") {
    await findClearingLedger(tx, batch.companyId, paired.edge.kind);
  }
  node.fixed = paired.other.key;
  return proposalFor(graph, node, { edge: { ...paired.edge, fixed: true }, other: paired.other }, new Map());
}

export interface GroupCategorizeInput {
  /** The review group's key (`groupKey` of its rows' descriptions). */
  payeeKey: string;
  ledgerId: string;
  /** Also save a rule `descriptionContains [payeeKey]` for future imports (skipped for a key of bank prefixes only). */
  saveRule: boolean;
  /** `ai` when the user applied an AI suggestion as it was offered (the comparison then counts it as AI); default `user`. */
  source?: "user" | "ai";
}

export interface GroupCategorizeResult {
  updated: number;
  rule: RuleView | null;
  /** `tooGeneral`: "Save as a rule" was asked, but the key is only bank prefixes (`WIRE IN`), so no rule was saved. */
  ruleSkipped: "tooGeneral" | null;
}

/** The group's rule, when asked for and the key names a payee; a key of bank prefixes only is `tooGeneral`. */
async function groupRule(
  tx: Tx,
  companyId: string,
  input: GroupCategorizeInput,
  actor: string,
): Promise<Pick<GroupCategorizeResult, "rule" | "ruleSkipped">> {
  if (!input.saveRule) return { rule: null, ruleSkipped: null };
  if (input.payeeKey.split(" ").filter(Boolean).every(isPrefixWord)) return { rule: null, ruleSkipped: "tooGeneral" };
  const draft = { name: titleCase(input.payeeKey), match: { descriptionContains: [input.payeeKey] } };
  return { rule: await saveRule(tx, companyId, { ...draft, ledgerId: input.ledgerId }, actor), ruleSkipped: null };
}

/**
 * Categorizes every uncategorized new row of a payee group (`category_source 'user'`, or `'ai'` for an applied AI
 * suggestion), and with `saveRule` saves the matching rule unless its key is only bank prefixes. Audited
 * `import.categorize_group` (and `rule.save`).
 */
export async function categorizeGroup(
  db: BooksDb,
  companyId: string,
  batchId: string,
  input: GroupCategorizeInput,
  actor: string,
): Promise<GroupCategorizeResult> {
  return editing(db, companyId, batchId, async (tx, batch) => {
    await assertLedgersExist(tx, companyId, [input.ledgerId]);
    await assertRowCategory(tx, companyId, batch.sourceAccountId, input.ledgerId);
    const rows = (await loadRows(tx, batch.id)).filter(
      (r) => groupable(r) && groupKey(r.description) === input.payeeKey,
    );
    if (rows.length > 0) {
      await tx
        .update(importRows)
        .set({ ledgerId: input.ledgerId, categorySource: input.source ?? "user", ruleId: null })
        .where(
          inArray(
            importRows.id,
            rows.map((r) => r.id),
          ),
        );
    }
    const { rule, ruleSkipped } = await groupRule(tx, companyId, input, actor);
    await writeAudit(tx, companyId, {
      actor,
      action: "import.categorize_group",
      entityType: "import_batch",
      entityId: batch.id,
      after: {
        payeeKey: input.payeeKey,
        ledgerId: input.ledgerId,
        source: input.source ?? "user",
        rows: rows.length,
        ruleId: rule?.id ?? null,
        ruleSkipped,
      },
    });
    return { updated: rows.length, rule, ruleSkipped };
  });
}
