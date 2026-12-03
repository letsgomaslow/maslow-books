import { and, asc, eq, sql } from "drizzle-orm";
import { ledgers, rules, sourceAccounts } from "../db/schema.ts";
import { assertRuleCategory } from "../import/category-target.ts";
import { normalizeDescription } from "../import/dedupe.ts";
import { refreshOtherBatches } from "../import/stage.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { assertLedgersExist } from "../ledger/entry-validation.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";

export interface RuleMatch {
  /** Any of these, case-insensitive, compared as whole words after `normalizeDescription`. */
  descriptionContains: string[];
  direction?: "in" | "out";
  sourceAccountId?: string;
  /** Bounds on the absolute amount. */
  minCents?: Cents;
  maxCents?: Cents;
}

export interface RuleView {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  match: RuleMatch;
  ledgerId: string;
  ledgerName: string;
  hitCount: number;
  lastAppliedAt: Date | null;
  createdAt: Date;
}

export interface RuleInput {
  id?: string;
  name: string;
  priority?: number;
  enabled?: boolean;
  match: RuleMatch;
  ledgerId: string;
}

/** A rule the caller got wrong (HTTP 422). */
export class RuleError extends Error {
  readonly code: "RULE_EMPTY";
  constructor(code: "RULE_EMPTY", message: string) {
    super(message);
    this.name = "RuleError";
    this.code = code;
  }
}

type StoredMatch = Omit<RuleMatch, "minCents" | "maxCents"> & { minCents?: string; maxCents?: string };
type RuleRow = typeof rules.$inferSelect;

function toStored(m: RuleMatch): StoredMatch {
  const { minCents, maxCents, ...rest } = m;
  return {
    ...rest,
    ...(minCents === undefined ? {} : { minCents: minCents.toString() }),
    ...(maxCents === undefined ? {} : { maxCents: maxCents.toString() }),
  };
}

function fromStored(m: StoredMatch): RuleMatch {
  const { minCents, maxCents, ...rest } = m;
  return {
    ...rest,
    ...(minCents === undefined ? {} : { minCents: BigInt(minCents) }),
    ...(maxCents === undefined ? {} : { maxCents: BigInt(maxCents) }),
  };
}

/** Trimmed, de-duplicated terms (RULE_EMPTY when none says anything after normalizing). */
function cleanMatch(m: RuleMatch): RuleMatch {
  const terms = [...new Set(m.descriptionContains.map((t) => t.trim()).filter((t) => normalizeDescription(t) !== ""))];
  if (terms.length === 0) throw new RuleError("RULE_EMPTY", "A rule needs at least one word to look for");
  const clean: RuleMatch = { descriptionContains: terms };
  if (m.direction) clean.direction = m.direction;
  if (m.sourceAccountId) clean.sourceAccountId = m.sourceAccountId;
  if (m.minCents !== undefined) clean.minCents = m.minCents;
  if (m.maxCents !== undefined) clean.maxCents = m.maxCents;
  return clean;
}

const toView = (r: RuleRow, ledgerName: string | null): RuleView => ({
  id: r.id,
  name: r.name,
  priority: r.priority,
  enabled: r.enabled,
  match: fromStored(r.match as StoredMatch),
  ledgerId: r.ledgerId,
  ledgerName: ledgerName ?? "",
  hitCount: r.hitCount,
  lastAppliedAt: r.lastAppliedAt,
  createdAt: r.createdAt,
});

/** The company's rules in the order they are tried: priority, then age. */
export async function listRules(db: DbOrTx, companyId: string): Promise<RuleView[]> {
  const rows = await db
    .select({ rule: rules, ledgerName: ledgers.name })
    .from(rules)
    .leftJoin(ledgers, eq(ledgers.id, rules.ledgerId))
    .where(eq(rules.companyId, companyId))
    .orderBy(asc(rules.priority), asc(rules.createdAt), asc(rules.id));
  return rows.map((r) => toView(r.rule, r.ledgerName));
}

async function loadRuleRow(tx: DbOrTx, companyId: string, id: string): Promise<RuleRow> {
  const [row] = await tx
    .select()
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id)));
  if (!row) throw new NotFoundError(`Rule ${id} not found`);
  return row;
}

async function viewOf(tx: DbOrTx, companyId: string, id: string): Promise<RuleView> {
  const view = (await listRules(tx, companyId)).find((r) => r.id === id);
  if (!view) throw new NotFoundError(`Rule ${id} not found`);
  return view;
}

/** JSON-safe for the audit log (bigint cents become strings). */
const auditable = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x)));

/** Staged statements pick up the change: their rule categories are worked out again. */
const restage = (tx: Tx, companyId: string) => refreshOtherBatches(tx, companyId, "");

/** The account a rule is limited to must be one of the company's. */
async function assertOwnAccount(tx: Tx, companyId: string, id: string | undefined): Promise<void> {
  if (id === undefined) return;
  const [found] = await tx
    .select({ id: sourceAccounts.id })
    .from(sourceAccounts)
    .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, id)));
  if (!found) throw new NotFoundError(`Source account ${id} not found`);
}

/**
 * Add a rule (it goes after the last: `max(priority) + 10`) or change one (`id`). Checks READ_ONLY_COMPANY,
 * RULE_EMPTY, UNKNOWN_LEDGER and NOT_FOUND (the account to match, then the rule); audited `rule.save`; staged
 * statements are re-categorized.
 */
export async function saveRule(db: DbOrTx, companyId: string, input: RuleInput, actor: string): Promise<RuleView> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const match = cleanMatch(input.match);
    await assertLedgersExist(tx, companyId, [input.ledgerId]);
    await assertRuleCategory(tx, companyId, input.ledgerId);
    await assertOwnAccount(tx, companyId, match.sourceAccountId);
    const before = input.id ? await loadRuleRow(tx, companyId, input.id) : null;
    const [last] = await tx
      .select({ max: sql<number | null>`max(${rules.priority})` })
      .from(rules)
      .where(eq(rules.companyId, companyId));
    const values = {
      name: input.name.trim() || (match.descriptionContains[0] ?? ""),
      priority: input.priority ?? before?.priority ?? (last?.max ?? 0) + 10,
      enabled: input.enabled ?? before?.enabled ?? true,
      match: toStored(match),
      ledgerId: input.ledgerId,
    };
    const id = before?.id ?? crypto.randomUUID();
    if (before) await tx.update(rules).set(values).where(eq(rules.id, id));
    else await tx.insert(rules).values({ ...values, id, companyId });
    const view = await viewOf(tx, companyId, id);
    const audit = { actor, action: "rule.save", entityType: "rule", entityId: id };
    await writeAudit(tx, companyId, { ...audit, before: before ? auditable(before) : null, after: auditable(view) });
    await restage(tx, companyId);
    return view;
  });
}

/** Remove a rule (NOT_FOUND), audited `rule.delete`; staged rows it categorized are worked out again. */
export async function deleteRule(db: DbOrTx, companyId: string, id: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const before = await loadRuleRow(tx, companyId, id);
    await tx.delete(rules).where(eq(rules.id, id));
    await writeAudit(tx, companyId, {
      actor,
      action: "rule.delete",
      entityType: "rule",
      entityId: id,
      before: auditable(before),
    });
    await restage(tx, companyId);
  });
}

/** Put `ids` first, in that order (rules not listed keep their order after them); audited `rule.reorder`. */
export async function reorderRules(db: DbOrTx, companyId: string, ids: string[], actor: string): Promise<RuleView[]> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const current = await listRules(tx, companyId);
    const known = new Set(current.map((r) => r.id));
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) throw new NotFoundError(`Rule ${unknown} not found`);
    const order = [...new Set(ids), ...current.map((r) => r.id).filter((id) => !ids.includes(id))];
    for (const [i, id] of order.entries())
      await tx
        .update(rules)
        .set({ priority: (i + 1) * 10 })
        .where(eq(rules.id, id));
    await writeAudit(tx, companyId, {
      actor,
      action: "rule.reorder",
      entityType: "company",
      entityId: companyId,
      before: current.map((r) => r.id),
      after: order,
    });
    await restage(tx, companyId);
    return listRules(tx, companyId);
  });
}

/** Counts rule hits from a post (or takes them back on undo). */
export async function addRuleHits(tx: Tx, hits: Record<string, number>, sign: 1 | -1): Promise<void> {
  for (const [id, n] of Object.entries(hits)) {
    await tx
      .update(rules)
      .set({
        hitCount: sql`greatest(${rules.hitCount} + ${sign * n}, 0)`,
        ...(sign === 1 ? { lastAppliedAt: new Date() } : {}),
      })
      .where(eq(rules.id, id));
  }
}
