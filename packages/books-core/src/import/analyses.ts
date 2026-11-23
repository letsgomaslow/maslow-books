// Internal: the row analyses that run when a batch is staged or edited.
import { eq } from "drizzle-orm";
import { importRows } from "../db/schema.ts";
import type { Tx } from "../ledger/audit.ts";
import { rulesAnalysis } from "../rules/apply.ts";
import { type BatchRecord, defaultDecision, loadRows, type RowRecord } from "./batch-data.ts";
import { dedupeAnalysis } from "./dedupe.ts";
import { heldDecision, holdAnalysis } from "./held.ts";
import { transferAnalysis } from "./transfers.ts";

/**
 * One analysis over a batch's rows: it updates the rows in place (status, duplicate pointers, transfer, category);
 * the pipeline then saves what changed. `crossBatch` analyses also re-run on the company's other staged batches
 * when a batch is staged or edited (a new batch can complete a transfer pair in another one).
 */
export interface RowAnalysis {
  name: string;
  crossBatch: boolean;
  run(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void>;
}

/** In order: closed-period hold, dedupe (Task 5), transfers (Task 6), rules (Task 7). */
export const ROW_ANALYSES: RowAnalysis[] = [
  { name: "hold", crossBatch: false, run: holdAnalysis },
  { name: "dedupe", crossBatch: false, run: dedupeAnalysis },
  { name: "transfers", crossBatch: true, run: transferAnalysis },
  // Rules follow transfers (a row with a transfer proposal is never rule-categorized), so they re-run with them.
  { name: "rules", crossBatch: true, run: rulesAnalysis },
];

const ANALYZED = [
  "status",
  "decision",
  "duplicateOfBankTransactionId",
  "duplicateOfImportRowId",
  "ledgerId",
  "categorySource",
  "ruleId",
  "transfer",
] as const;

type Analyzed = Pick<RowRecord, (typeof ANALYZED)[number]>;
const snapshot = (r: RowRecord): string => JSON.stringify(ANALYZED.map((k) => r[k]));
const analyzed = (r: RowRecord): Analyzed => Object.fromEntries(ANALYZED.map((k) => [k, r[k]])) as Analyzed;

/**
 * Runs the analyses over the batch's rows and saves the rows that changed. A row whose status changed gets that
 * status's default decision; otherwise the user's decision stands.
 */
export async function analyzeBatch(tx: Tx, batch: BatchRecord, opts: { crossBatchOnly?: boolean } = {}): Promise<void> {
  const rows = await loadRows(tx, batch.id);
  const before = new Map(rows.map((r) => [r.id, { key: snapshot(r), status: r.status }]));
  for (const analysis of ROW_ANALYSES) {
    if (opts.crossBatchOnly && !analysis.crossBatch) continue;
    await analysis.run(tx, batch, rows);
  }
  for (const r of rows) {
    const was = before.get(r.id);
    if (r.status === "held") r.decision = heldDecision(r);
    else if (was && was.status !== r.status) r.decision = defaultDecision(r.status);
    if (was?.key === snapshot(r)) continue;
    await tx.update(importRows).set(analyzed(r)).where(eq(importRows.id, r.id));
  }
}
