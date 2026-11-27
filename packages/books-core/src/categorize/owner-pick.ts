// The owner's pick from Home's "Needs you" (spec §5.2 "Approving" and "Teaching", §5.3): one category for a payee
// group, which approves every row in the same write, optionally with an "Always do this" rule; and its Undo.
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalLines } from "../db/schema.ts";
import { normalizeDescription } from "../import/dedupe.ts";
import type { Tx } from "../ledger/audit.ts";
import { type CategorizationSnapshot, recategorizeEntry, restoreCategorization } from "../ledger/edit.ts";
import { deleteRule, saveRule } from "../rules/rules.ts";
import { ruleFromCategorization } from "../rules/suggest.ts";

export interface CategorizeEntriesInput {
  entryIds: string[];
  ledgerId: string;
  /** "Always do this": also save a rule from the first entry (its payee and direction) to `ledgerId`. */
  makeRule: boolean;
}

export interface CategorizeEntriesResult {
  /** Each entry's categorization before the pick, in the order written: what Undo puts back. */
  prior: CategorizationSnapshot[];
  /** The rule "Always do this" saved; null when none was asked for or none can be formed for the payee. */
  ruleId: string | null;
}

/** Each entry's bank total (the sum of its bank-linked lines); an entry with none is left out. */
async function bankTotals(tx: Tx, companyId: string, entryIds: readonly string[]): Promise<Map<string, bigint>> {
  const rows = await tx
    .select({ entryId: journalLines.journalEntryId, cents: sql<string>`sum(${journalLines.amountCents})::text` })
    .from(journalLines)
    .where(
      and(
        eq(journalLines.companyId, companyId),
        inArray(journalLines.journalEntryId, [...entryIds]),
        isNotNull(journalLines.bankTransactionId),
      ),
    )
    .groupBy(journalLines.journalEntryId);
  return new Map(rows.map((r) => [r.entryId, BigInt(r.cents)]));
}

/**
 * The rule "Always do this" saves: the payee and direction suggested from `entryId`, booking to `ledgerId`. Null when
 * the payee leaves no word to look for (a rule would be RULE_EMPTY): the pick still stands.
 */
async function ruleFromPick(tx: Tx, companyId: string, entryId: string, ledgerId: string, actor: string) {
  const { suggested } = await ruleFromCategorization(tx, companyId, entryId);
  if (!suggested.match.descriptionContains.some((t) => normalizeDescription(t) !== "")) return null;
  const rule = await saveRule(tx, companyId, { name: suggested.name, match: suggested.match, ledgerId }, actor);
  return rule.id;
}

/**
 * Puts each entry wholly on `ledgerId` (one split, the negative of its bank total) and marks it reviewed: the owner's
 * pick approves (decision 3). With `makeRule`, also saves a rule from the first entry. One transaction: any refusal
 * (CLOSED_PERIOD for a row in a locked month, NOT_FOUND, MATCHED_TO_INVOICE, ...) leaves every row and rule as it was.
 */
export async function categorizeEntries(
  db: BooksDb,
  companyId: string,
  input: CategorizeEntriesInput,
  actor: string,
): Promise<CategorizeEntriesResult> {
  const ids = [...new Set(input.entryIds)];
  return db.transaction(async (tx) => {
    const totals = await bankTotals(tx, companyId, ids);
    const prior: CategorizationSnapshot[] = [];
    for (const id of ids) {
      const splits = [{ ledgerId: input.ledgerId, amountCents: -(totals.get(id) ?? 0n) }];
      prior.push(await recategorizeEntry(tx, companyId, id, splits, actor, { reviewed: true }));
    }
    const first = ids[0];
    const ruleId = input.makeRule && first ? await ruleFromPick(tx, companyId, first, input.ledgerId, actor) : null;
    return { prior, ruleId };
  });
}

/** Undo of `categorizeEntries`: puts every snapshot back and removes the rule it saved, all or nothing. */
export async function undoCategorizeEntries(
  db: BooksDb,
  companyId: string,
  input: CategorizeEntriesResult,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const snapshot of [...input.prior].reverse()) await restoreCategorization(tx, companyId, snapshot, actor);
    if (input.ruleId) await deleteRule(tx, companyId, input.ruleId, actor);
  });
}
