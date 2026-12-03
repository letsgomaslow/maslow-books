// Which periods the owner unmarked, and at what balance: auto-mark leaves them alone until their books change.
import { and, asc, eq } from "drizzle-orm";
import { auditLog } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";

/** A cents string field of an audit row's jsonb, or null. */
function centsField(json: unknown, field: string): string | null {
  if (typeof json !== "object" || json === null) return null;
  const value = (json as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
}

/**
 * The ledger balance at each period's latest `reconcile.unmark` (only `entityId`'s, when given), keyed by the audit
 * entity id `${sourceAccountId}:${endDate}`. An unmark audited before `ledgerAtUnmarkCents` existed gives the balance its mark
 * agreed at. Audit ids only grow, so the last row read for a key is the latest.
 */
export async function unmarkedLedgers(
  db: DbOrTx,
  companyId: string,
  entityId?: string,
): Promise<Map<string, string | null>> {
  const rows = await db
    .select({ entityId: auditLog.entityId, before: auditLog.before })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.companyId, companyId),
        eq(auditLog.action, "reconcile.unmark"),
        eq(auditLog.entityType, "reconciliation"),
        entityId === undefined ? undefined : eq(auditLog.entityId, entityId),
      ),
    )
    .orderBy(asc(auditLog.id));
  const out = new Map<string, string | null>();
  for (const r of rows) {
    if (r.entityId === null) continue;
    out.set(r.entityId, centsField(r.before, "ledgerAtUnmarkCents") ?? centsField(r.before, "ledgerCents"));
  }
  return out;
}
