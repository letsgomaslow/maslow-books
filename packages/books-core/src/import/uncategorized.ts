// Internal: the uncategorized ledgers a post books unknown money to, created on first need.
import { and, eq } from "drizzle-orm";
import { STARTER_CHART } from "../chart/starter.ts";
import { ledgers } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { ImportBatchError } from "./errors.ts";

export type UncategorizedPurpose = "uncatInflow" | "uncatOutflow";

async function existing(tx: Tx, companyId: string, purpose: UncategorizedPurpose): Promise<string | null> {
  const [hit] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.requiredPurpose, purpose)));
  return hit?.id ?? null;
}

/** The starter code, else the next free code after it (up to 99 further). */
async function freeCode(tx: Tx, companyId: string, start: string): Promise<string | null> {
  const rows = await tx.select({ code: ledgers.sortCode }).from(ledgers).where(eq(ledgers.companyId, companyId));
  const taken = new Set(rows.map((r) => r.code));
  for (let code = Number(start); code < Number(start) + 100; code++) {
    if (!taken.has(String(code))) return String(code);
  }
  return null;
}

/**
 * The company's Uncategorized Cash Inflow or Outflow ledger. A company that lacks it (a Mercury import seeds only
 * what Mercury's chart has) gets it here, inside the post's transaction, with the starter chart's code and name
 * (the next free code when that one is taken), audited `ledger.create`.
 */
export async function uncategorizedLedger(
  tx: Tx,
  companyId: string,
  purpose: UncategorizedPurpose,
  actor: string,
): Promise<string> {
  const found = await existing(tx, companyId, purpose);
  if (found) return found;
  const starter = STARTER_CHART.find((l) => l.requiredPurpose === purpose);
  const sortCode = starter ? await freeCode(tx, companyId, starter.sortCode) : null;
  if (!starter || !sortCode) {
    throw new ImportBatchError("MISSING_UNCATEGORIZED_LEDGER", `No free code for an ${purpose} ledger`);
  }
  const { parentCode: _parent, ...fields } = starter;
  const id = crypto.randomUUID();
  await tx.insert(ledgers).values({
    ...fields,
    id,
    companyId,
    sortCode,
    isRequired: true,
    reportCashFlow: fields.reportCashFlow ?? false,
  });
  await writeAudit(tx, companyId, {
    actor,
    action: "ledger.create",
    entityType: "ledger",
    entityId: id,
    after: { sortCode, name: starter.name, requiredPurpose: purpose, reason: "importPost" },
  });
  return id;
}
