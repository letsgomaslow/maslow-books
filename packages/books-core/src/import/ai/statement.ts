// "Read with AI": the statement provider reads a staged PDF; its answer goes through the same tie-out gate.
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AiRegistry } from "../../ai/registry.ts";
import { type AiRunContext, chosenProvider, runAiTask } from "../../ai/run.ts";
import { type AiErrorCode, AiTaskError, aiErrorMessage, refusedBeforeSending } from "../../ai/types.ts";
import { isIsoDate } from "../../dates.ts";
import type { BooksDb } from "../../db/client.ts";
import { importBatches } from "../../db/schema.ts";
import type { FileStore } from "../../files/store.ts";
import { type Tx, writeAudit } from "../../ledger/audit.ts";
import { loadWritableCompany } from "../../ledger/company-state.ts";
import type { Cents } from "../../money.ts";
import { getAiSettings } from "../../settings/app-settings.ts";
import { type BatchRecord, loadStagedBatch } from "../batch-data.ts";
import { hasExplicitSign, parseAmount } from "../csv/amounts.ts";
import { ImportBatchError } from "../errors.ts";
import type { StatementExtractor } from "../pdf/registry.ts";
import { sectionOf } from "../pdf/sections.ts";
import { type BatchReview, getBatchReview } from "../review.ts";
import { assertNothingToLose, replaceReading } from "../stage.ts";
import type { NormalizedRow, StatementBalances, StatementKind } from "../types.ts";

/** The statement as the provider reads it, figures as printed. Optional fields are nullable (strict JSON Schema). */
export const statementJsonSchema = z.object({
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  beginningBalance: z.string().nullable(),
  endingBalance: z.string().nullable(),
  transactions: z.array(
    z.object({
      /** YYYY-MM-DD. */
      date: z.string(),
      description: z.string(),
      /** As printed, e.g. "-1,234.56" or "(12.00)". */
      amount: z.string(),
      /** The heading the row is listed under ("Payments and Credits"), if any. */
      section: z.string().nullable(),
      runningBalance: z.string().nullable(),
    }),
  ),
});

export type StatementJson = z.infer<typeof statementJsonSchema>;

export const STATEMENT_PROMPT = [
  "Read the attached bank or credit card statement.",
  "Extract every transaction exactly as printed, in the order printed: its date, description and amount.",
  "Do not list summaries, subtotals, totals, or fee and interest summaries as transactions.",
  "Give the statement period's start and end dates, and the beginning and ending balances as printed (null if absent).",
  "Write every date as ISO YYYY-MM-DD.",
  'Write each amount as printed, keeping its sign, minus or parentheses, e.g. "-1,234.56" or "(12.00)".',
  "For each transaction give the heading of the section it is listed under, or null, and its running balance as",
  "printed, or null.",
  "Do not invent rows: leave out anything you can't read.",
  "Answer only with the JSON.",
].join("\n");

const invalid = (what: string): AiTaskError =>
  new AiTaskError("INVALID_OUTPUT", aiErrorMessage("INVALID_OUTPUT", `statement reading: ${what}`));

const centsOf = (text: string, what: string): Cents => {
  const cents = parseAmount(text, ".");
  if (cents === null) throw invalid(what);
  return cents;
};
const centsOrNull = (text: string | null, what: string): Cents | null => (text === null ? null : centsOf(text, what));

const isoDate = (text: string, what: string): string => {
  if (!isIsoDate(text)) throw invalid(what);
  return text;
};
const isoOrNull = (text: string | null, what: string): string | null => (text === null ? null : isoDate(text, what));

/** As the PDF reader does: a section heading signs an unsigned figure; otherwise a card's printed sign flips. */
function amountOf(t: StatementJson["transactions"][number], kind: StatementKind): Cents {
  const value = centsOf(t.amount, "an amount");
  const heading = t.section === null ? null : sectionOf(t.section);
  if (heading && "sign" in heading && !hasExplicitSign(t.amount)) {
    return BigInt(heading.sign) * (value < 0n ? -value : value);
  }
  return kind === "card" ? -value : value;
}

/**
 * The provider's answer as statement rows (account terms) and balances (statement terms). Amounts go through
 * `parseAmount`; a date that isn't a real YYYY-MM-DD, or a figure that isn't one, is `INVALID_OUTPUT` (thrown).
 */
export function parseStatementJson(
  v: StatementJson,
  kind: StatementKind,
): { rows: NormalizedRow[]; balances: StatementBalances } {
  const rows = v.transactions.map((t, index) => ({
    index,
    date: isoDate(t.date, "a date"),
    description: t.description.trim(),
    amountCents: amountOf(t, kind),
    runningBalanceCents: centsOrNull(t.runningBalance, "a running balance"),
    bankRef: null,
    page: null,
  }));
  const beginningCents = centsOrNull(v.beginningBalance, "the beginning balance");
  const endingCents = centsOrNull(v.endingBalance, "the ending balance");
  const balances: StatementBalances = {
    periodStart: isoOrNull(v.periodStart, "the period start"),
    periodEnd: isoOrNull(v.periodEnd, "the period end"),
    beginningCents,
    endingCents,
    source: beginningCents !== null || endingCents !== null ? "file" : null,
  };
  return { rows, balances };
}

/** Runs the statement task on the file; any failure (refused, failed, or an answer that can't be read) throws. */
export async function readStatementWithAi(
  ctx: AiRunContext,
  file: { path: string; mediaType: string },
  kind: StatementKind,
): Promise<{ rows: NormalizedRow[]; balances: StatementBalances }> {
  const result = await runAiTask(ctx, {
    task: "statement",
    file,
    prompt: STATEMENT_PROMPT,
    schema: statementJsonSchema,
    schemaName: "statement",
  });
  if (!result.ok) throw new AiTaskError(result.code, result.message);
  return parseStatementJson(result.value, kind);
}

export type AiStatementContext = AiRunContext & { file: { path: string; mediaType: string } };

/**
 * The AI statement extractor (offered only on request): the provider reads the stored file at `ctx.file` (the bytes
 * passed to `extract` are not sent again). A failure throws `AiTaskError`.
 */
export function aiStatementExtractor(ctx: AiStatementContext): StatementExtractor {
  return {
    id: "ai",
    label: "Read with AI",
    usesAi: true,
    async extract(_bytes, { kind }) {
      const read = await readStatementWithAi(ctx, ctx.file, kind);
      return { kind: "rows", ...read, warnings: [], extractor: "ai" };
    },
  };
}

const FAILURE_PHRASES: Partial<Record<AiErrorCode, string>> = {
  INVALID_OUTPUT: "invalid output",
  NO_STRUCTURED_OUTPUT: "no answer in the expected format",
  AUTH_FAILED: "the sign-in or key wasn't accepted",
  RATE_LIMITED: "the provider is busy or over its limit",
  TIMEOUT: "it took too long",
  REFUSED: "the provider declined",
};

/** The review's message for a failed AI reading, from the run's code only (never the provider's own text). */
export const aiReadFailure = (code: AiErrorCode): string =>
  `The AI couldn't read this file (${FAILURE_PHRASES[code] ?? "the provider failed"})`;

/**
 * What a failed AI reading changes (ruling E-6): a batch that had a good reading keeps it, rows, balances and parse,
 * and only notes the attempt; a batch with no usable reading (a scan, an unknown layout, an earlier failed AI
 * reading) gets `parse = aiFailed`.
 */
function failedReading(batch: BatchRecord, code: AiErrorCode, providerId: string | null) {
  const message = aiReadFailure(code);
  if (batch.parseReason === null) return { aiAttempt: { ok: false as const, message, providerId } };
  return { parseReason: "aiFailed" as const, parseMessage: message, aiAttempt: null };
}

/** A staged PDF batch of a writable company. */
async function stagedPdf(tx: Tx, companyId: string, batchId: string): Promise<BatchRecord & { fileId: string }> {
  await loadWritableCompany(tx, companyId);
  const batch = await loadStagedBatch(tx, companyId, batchId);
  const { fileId } = batch;
  if (batch.format !== "pdf" || fileId === null) {
    throw new ImportBatchError("NOT_A_PDF_BATCH", `Import batch ${batchId} is not a PDF file`);
  }
  return { ...batch, fileId };
}

const WITH_AI = "to read it with AI";

type Outcome = { ok: true; rows: NormalizedRow[]; balances: StatementBalances } | { ok: false; code: AiErrorCode };

/** The reading, or the code of a run that failed; a refusal before anything was sent is thrown as is. */
async function readOutcome(ctx: AiRunContext, path: string, kind: StatementKind): Promise<Outcome> {
  try {
    return { ok: true, ...(await readStatementWithAi(ctx, { path, mediaType: "application/pdf" }, kind)) };
  } catch (e) {
    if (e instanceof AiTaskError && !refusedBeforeSending(e.code)) return { ok: false, code: e.code };
    throw e;
  }
}

/**
 * "Read with <provider>": the statement provider reads a staged PDF batch's stored file. Its rows and balances replace
 * the batch's (`extractor 'ai'`, the provider id recorded), and the analyses run again; the batch still posts only if
 * it ties out. A run that fails leaves the rows as they were: a good reading stays and the review notes the attempt
 * (`aiAttempt`); a batch with no usable reading gets `parse = aiFailed`. Refused before anything
 * is sent (thrown, nothing changes): `NOT_A_PDF_BATCH`, `REMAP_WOULD_DROP_WORK`, and the AI refusals (`NO_PROVIDER`,
 * `DISABLED`, `UNSUPPORTED_INPUT`, …). Audited `import.reextract` with the provider id and outcome, never content.
 */
export async function reextractWithAi(
  db: BooksDb,
  store: FileStore,
  registry: AiRegistry,
  companyId: string,
  batchId: string,
  actor: string,
): Promise<BatchReview> {
  const batch = await db.transaction(async (tx) => {
    const staged = await stagedPdf(tx, companyId, batchId);
    await assertNothingToLose(tx, staged, WITH_AI);
    return staged;
  });
  const providerId = chosenProvider(await getAiSettings(db), registry, "statement")?.id ?? null;
  const ctx = { db, registry, companyId, fileId: batch.fileId };
  const outcome = await readOutcome(ctx, await store.pathFor(companyId, batch.fileId), batch.statementKind);
  await db.transaction(async (tx) => {
    const current = await stagedPdf(tx, companyId, batchId);
    if (outcome.ok) {
      await assertNothingToLose(tx, current, WITH_AI);
      const { rows, balances } = outcome;
      await replaceReading(tx, current, { rows, balances, extractor: "ai", aiProviderId: providerId });
    } else {
      await tx
        .update(importBatches)
        .set(failedReading(current, outcome.code, providerId))
        .where(eq(importBatches.id, current.id));
    }
    const after = outcome.ok
      ? { providerId, ok: true, rows: outcome.rows.length }
      : { providerId, ok: false, code: outcome.code };
    await writeAudit(tx, companyId, {
      actor,
      action: "import.reextract",
      entityType: "import_batch",
      entityId: batchId,
      after,
    });
  });
  return getBatchReview(db, companyId, batchId, { ai: registry });
}
