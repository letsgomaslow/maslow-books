import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { autocatResults, journalEntries, ledgers } from "../db/schema.ts";
import type { BatchRecord, RowRecord } from "../import/batch-data.ts";
import { normalizeDescription } from "../import/dedupe.ts";
import { storedTransfer } from "../import/transfers.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { recategorizeEntry } from "../ledger/edit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { listTransactions, type TransactionRow } from "../queries/transactions.ts";
import { addRuleHits, listRules, type RuleMatch, type RuleView } from "./rules.ts";

export interface RuleSubject {
  description: string;
  amountCents: Cents;
  sourceAccountId?: string;
}

/** `Café` → `Cafe`: accents dropped, the letters kept. */
export const foldAccents = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "");

/** A description's text two ways: normalized as saved rules always were, and with accents folded first. */
const textsOf = (description: string): [string, string] => [
  ` ${normalizeDescription(description)} `,
  ` ${normalizeDescription(foldAccents(description))} `,
];

/**
 * Whether `term` is in the text as whole words, under the old normalization (`CAF ROUGE` still matches "Café Rouge")
 * or with accents folded on both sides (`CAFE ROUGE` matches it too).
 */
function containsTerm([plain, folded]: [string, string], term: string): boolean {
  const has = (text: string, t: string) => t !== "" && text.includes(` ${t} `);
  return has(plain, normalizeDescription(term)) || has(folded, normalizeDescription(foldAccents(term)));
}

/** The term of `rule` that `row` matches, or null (a disabled rule never matches). */
export function matchRule(rule: Pick<RuleView, "enabled" | "match">, row: RuleSubject): string | null {
  const m = rule.match;
  if (!rule.enabled) return null;
  if (m.direction === "in" && row.amountCents <= 0n) return null;
  if (m.direction === "out" && row.amountCents >= 0n) return null;
  if (m.sourceAccountId && m.sourceAccountId !== row.sourceAccountId) return null;
  const abs = row.amountCents < 0n ? -row.amountCents : row.amountCents;
  if ((m.minCents !== undefined && abs < m.minCents) || (m.maxCents !== undefined && abs > m.maxCents)) return null;
  const texts = textsOf(row.description);
  return m.descriptionContains.find((t) => containsTerm(texts, t)) ?? null;
}

const byPriority = (a: RuleView, b: RuleView): number =>
  a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/** The first enabled rule (priority ascending, then oldest) that matches `row`. */
export function firstMatchingRule(rules: readonly RuleView[], row: RuleSubject): RuleView | null {
  return [...rules].sort(byPriority).find((r) => matchRule(r, row) !== null) ?? null;
}

/**
 * Categorizes the batch's `new` rows by the first matching rule (`category_source 'rule'`). Rows with a transfer
 * proposal or a category the user chose are left alone; a rule category that no longer applies is cleared.
 */
export async function rulesAnalysis(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void> {
  const rules = await listRules(tx, batch.companyId);
  for (const r of rows) {
    if (r.categorySource === "rule") {
      r.ledgerId = null;
      r.ruleId = null;
      r.categorySource = null;
    }
    if (r.excluded || r.status !== "new" || r.categorySource !== null || storedTransfer(r)?.proposal) continue;
    const hit = firstMatchingRule(rules, { ...r, sourceAccountId: batch.sourceAccountId });
    if (!hit) continue;
    r.ledgerId = hit.ledgerId;
    r.categorySource = "rule";
    r.ruleId = hit.id;
  }
}

/** The autocat row behind the "Rule" badge. */
export async function recordRuleCategory(
  tx: Tx,
  companyId: string,
  entryId: string,
  rule: RuleView,
  matched: string | null,
) {
  await tx.insert(autocatResults).values({
    companyId,
    journalEntryId: entryId,
    method: "rule",
    confidence: "1",
    ledgerId: rule.ledgerId,
    source: "rule",
    evidence: { ruleId: rule.id, ruleName: rule.name, matched },
  });
}

async function uncategorizedLedgerIds(db: DbOrTx, companyId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), inArray(ledgers.requiredPurpose, ["uncatInflow", "uncatOutflow"])));
  return new Set(rows.map((r) => r.id));
}

/** Entries of the company that another entry corrects (a Mercury reversal points back at its original). */
async function correctedEntryIds(db: DbOrTx, companyId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: journalEntries.correctsEntryId })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), isNotNull(journalEntries.correctsEntryId)));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}

/**
 * Unreviewed, open-period bank entries whose every category line is uncategorized, matching `match`. A deposit that
 * pays an invoice (unmatch it first) and an entry another entry corrects (a reversal) are never offered.
 */
async function matchingExisting(db: BooksDb, companyId: string, match: RuleMatch): Promise<TransactionRow[]> {
  const uncategorized = await uncategorizedLedgerIds(db, companyId);
  const corrected = await correctedEntryIds(db, companyId);
  const rule = { enabled: true, match };
  const out: TransactionRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const filter = { review: "unreviewed" as const, badges: ["uncategorized" as const], limit: 500, offset };
    const { rows } = await listTransactions(db, companyId, { ...filter, sourceAccountId: match.sourceAccountId });
    for (const t of rows) {
      if (t.locked || t.paidInvoice || corrected.has(t.entryId)) continue;
      if (!t.categories.every((c) => uncategorized.has(c.ledgerId))) continue;
      const subject = { amountCents: t.amountCents, sourceAccountId: t.sourceAccountId };
      if (
        matchRule(rule, { ...subject, description: t.description }) ??
        matchRule(rule, { ...subject, description: t.counterparty ?? "" })
      ) {
        out.push(t);
      }
    }
    if (rows.length < 500) return out;
  }
}

/** What a rule would change: the unreviewed, open-period, uncategorized bank entries it matches (10 shown). */
export async function previewRule(
  db: BooksDb,
  companyId: string,
  match: RuleMatch,
): Promise<{ count: number; sample: TransactionRow[] }> {
  const hits = await matchingExisting(db, companyId, match);
  return { count: hits.length, sample: hits.slice(0, 10) };
}

/**
 * Recategorizes exactly the entries `previewRule` counts (never reviewed, locked or already-categorized ones) to the
 * rule's ledger, as `rule` categorizations with their "Rule" evidence. Audited `rule.apply` (and `entry.recategorize`).
 */
export async function applyRuleToExisting(
  db: BooksDb,
  companyId: string,
  ruleId: string,
  actor: string,
): Promise<{ updated: number }> {
  const rule = (await listRules(db, companyId)).find((r) => r.id === ruleId);
  if (!rule) throw new NotFoundError(`Rule ${ruleId} not found`);
  const hits = await matchingExisting(db, companyId, rule.match);
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const ids = hits.map((h) => h.entryId);
    const still =
      ids.length === 0
        ? []
        : await tx
            .select({ id: journalEntries.id })
            .from(journalEntries)
            .where(and(inArray(journalEntries.id, ids), eq(journalEntries.reviewStatus, "unreviewed")));
    const open = new Set(still.map((s) => s.id));
    let updated = 0;
    for (const t of hits.filter((h) => open.has(h.entryId))) {
      const splits = [{ ledgerId: rule.ledgerId, amountCents: -t.amountCents }];
      await recategorizeEntry(tx, companyId, t.entryId, splits, actor, { method: "rule", reason: "ruleApply" });
      await recordRuleCategory(
        tx,
        companyId,
        t.entryId,
        rule,
        matchRule(rule, t) ?? rule.match.descriptionContains[0] ?? null,
      );
      updated++;
    }
    if (updated > 0) await addRuleHits(tx, { [rule.id]: updated }, 1);
    await writeAudit(tx, companyId, {
      actor,
      action: "rule.apply",
      entityType: "rule",
      entityId: rule.id,
      after: { updated },
    });
    return { updated };
  });
}
