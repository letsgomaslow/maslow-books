// The demo's statements go through the real import pipeline: rendered files, staged, reviewed and posted.
import type { BooksDb } from "../db/client.ts";
import type { FileStore } from "../files/store.ts";
import { csvExtractor } from "../import/csv/profiles.ts";
import { acknowledgeSkipped, categorizeGroup, editRow, setBalances, setTransfer } from "../import/edits.ts";
import { localPdfExtract } from "../import/pdf/registry.ts";
import { postBatch } from "../import/post.ts";
import { type BatchReview, getBatchReview } from "../import/review.ts";
import { stageStatement } from "../import/stage.ts";
import { payeeKey } from "../rules/suggest.ts";
import { SUMMIT } from "../synth/banks.ts";
import { renderCsv } from "../synth/csv.ts";
import type { SynthStatement } from "../synth/ledger.ts";
import { renderPdf } from "../synth/pdf.ts";

export interface DemoContext {
  db: BooksDb;
  store: FileStore;
  companyId: string;
  actor: string;
  /** Ledger id by sort code. */
  ledger: (code: string) => string;
}

/**
 * What a bookkeeper would have chosen for the demo's merchants (the first months only; the last month is left for the
 * visitor to review). Matched on the start of a row's text, ignoring case; a refund books where the spend did.
 */
const CATEGORY_BY_PAYEE: [string, string][] = [
  ["ada contracting", "53180"],
  ["copperline telecom", "53930"],
  ["maplewood print shop", "53810"],
  ["riverbend coworking", "53910"],
  ["tidewater shipping", "55660"],
  ["granite peak software", "54020"],
  ["saffron lane catering", "55500"],
  ["old mill hardware", "53950"],
  ["lumen desk lighting", "55620"],
  ["orchard street parking", "55400"],
  ["kestrel analytics", "54020"],
  ["fernhill florist", "55600"],
  ["blue heron travel", "55400"],
  ["café rouge", "55500"],
  ["deposit", "41200"],
  ["client payment", "41200"],
  ["mobile deposit", "41200"],
  ["wire in", "41200"],
];

/**
 * The payees the last month leaves for the visitor to categorize: a modest, realistic backlog for the review story
 * (Café Rouge is in every month), not the whole month (final review C I4).
 */
const LEFT_FOR_REVIEW = [
  "café rouge",
  "fernhill florist",
  "orchard street parking",
  "old mill hardware",
  "tidewater shipping",
];

function payeeCode(label: string): string | null {
  const text = label.toLowerCase().replace(/^refund /, "");
  return CATEGORY_BY_PAYEE.find(([start]) => text.startsWith(start))?.[1] ?? null;
}

const month = (s: SynthStatement): string => s.periodEnd.slice(0, 7);

/** Stages one statement file: checking as a CSV (layout 1), the card as a PDF (layout 3, the Summit layout). */
async function stage(ctx: DemoContext, accountId: string, s: SynthStatement): Promise<string> {
  const bank = s.kind === "bank";
  const input = {
    sourceAccountId: accountId,
    statementKind: s.kind,
    fileName: bank ? `everyday-checking-${month(s)}.csv` : `summit-rewards-card-${month(s)}.pdf`,
    mediaType: bank ? "text/csv" : "application/pdf",
    bytes: bank ? renderCsv(s, "chase-like") : await renderPdf(s, { ...SUMMIT, accountMask: "••2222" }),
  };
  const extract = bank ? csvExtractor(ctx.db, ctx.companyId, accountId) : localPdfExtract;
  const { batchId } = await stageStatement(ctx.db, ctx.store, ctx.companyId, input, extract, ctx.actor);
  return batchId;
}

const review = (ctx: DemoContext, batchId: string): Promise<BatchReview> =>
  getBatchReview(ctx.db, ctx.companyId, batchId);

/** What the owner would do in the review: the statement's own balances, keep every row, note skipped lines. */
async function settleReview(ctx: DemoContext, batchId: string, truth: SynthStatement): Promise<void> {
  const { db, companyId, actor } = ctx;
  const r = await review(ctx, batchId);
  if (!r.parse.ok) throw new Error(`The demo's ${month(truth)} statement didn't read: ${r.parse.message}`);
  if (r.blockers.includes("NEEDS_BALANCES")) {
    const { periodStart, periodEnd, beginningCents, endingCents } = truth;
    await setBalances(db, companyId, batchId, { periodStart, periodEnd, beginningCents, endingCents }, actor);
  }
  for (const row of r.rows) {
    if (row.decision === null && !row.excluded)
      await editRow(db, companyId, batchId, row.id, { decision: "post" }, actor);
  }
  if (r.acknowledge.items.length > 0 && r.acknowledge.acknowledgedAt === null) {
    await acknowledgeSkipped(db, companyId, batchId, actor);
  }
}

/** Confirms each card payment the pipeline proposes, so both sides meet on the clearing ledger. */
async function confirmTransfers(ctx: DemoContext, batchId: string): Promise<void> {
  for (const row of (await review(ctx, batchId)).rows) {
    if (!row.transfer || row.transfer.confirmed) continue;
    const choice = { counterpartId: row.transfer.counterpart.id };
    await setTransfer(ctx.db, ctx.companyId, batchId, row.id, choice, ctx.actor);
  }
}

/**
 * Categorizes the payee groups a rule didn't, by a row's full text: every one in a month the owner has been through,
 * all but `LEFT_FOR_REVIEW` in the last.
 */
async function categorize(ctx: DemoContext, batchId: string, lastMonth: boolean): Promise<void> {
  const r = await review(ctx, batchId);
  for (const group of r.groups) {
    const row = r.rows.find((x) => x.category.ledgerId === null && payeeKey(x.description) === group.payeeKey);
    const code = row ? payeeCode(row.description) : null;
    const left = lastMonth && LEFT_FOR_REVIEW.some((p) => row?.description.toLowerCase().startsWith(p));
    if (code === null || left) continue;
    const input = { payeeKey: group.payeeKey, ledgerId: ctx.ledger(code), saveRule: false };
    await categorizeGroup(ctx.db, ctx.companyId, batchId, input, ctx.actor);
  }
}

async function post(ctx: DemoContext, batchId: string): Promise<void> {
  const r = await review(ctx, batchId);
  if (!r.canPost) throw new Error(`The demo's statement can't post: ${r.blockers.join(", ")}`);
  await postBatch(ctx.db, ctx.companyId, batchId, ctx.actor);
}

export interface DemoMonth {
  checking: { accountId: string; statement: SynthStatement };
  card: { accountId: string; statement: SynthStatement };
  /** The last month leaves a few payees uncategorized (and every entry unreviewed), so the review flow has work. */
  categorized: boolean;
}

/** One month: both statements staged, reviewed and posted, checking first (its card payment waits on clearing). */
export async function importMonth(ctx: DemoContext, m: DemoMonth): Promise<void> {
  const sides = [m.checking, m.card];
  const batches: string[] = [];
  for (const side of sides) batches.push(await stage(ctx, side.accountId, side.statement));
  for (const [i, batchId] of batches.entries()) {
    await settleReview(ctx, batchId, sides[i]?.statement ?? m.checking.statement);
  }
  for (const batchId of batches) {
    await confirmTransfers(ctx, batchId);
    await categorize(ctx, batchId, !m.categorized);
  }
  for (const batchId of batches) await post(ctx, batchId);
}
