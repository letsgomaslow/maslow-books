import { asc, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import type { DbOrTx } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { applyLedgerUpserts } from "./upsert.ts";

export interface LedgerInput {
  extBooksId?: string;
  sortCode: string;
  name: string;
  type: (typeof ledgers.$inferInsert)["type"];
  /** Omitted: stored null on insert, left as is on update. */
  subType?: string;
  normalSide: "debit" | "credit";
  /**
   * Key (extBooksId, else sortCode) of the parent ledger within the same upsert batch or already stored.
   * `null` clears the parent; omitted leaves it as is.
   */
  parentKey?: string | null;
  /** `null` stores SQL null; omitted leaves it as is. */
  requiredPurpose?: string | null;
  /** `null` stores SQL null; omitted leaves it as is. */
  financialAccountType?: string | null;
  isRequired?: boolean;
  reportCashFlow?: boolean;
  openingBalanceCents?: Cents;
}

export type LedgerNode = typeof ledgers.$inferSelect & { children: LedgerNode[] };

/**
 * Insert or update ledgers, matching an existing row by extBooksId first, then sortCode.
 * Updates only touch supplied fields whose value differs, and audit each changed ledger as
 * `ledger.update` (before/after of the changed fields) by `actor`. A parent assignment that would
 * create a cycle throws, and nothing is written. The mirror is refused with READ_ONLY_COMPANY (only the
 * importer writes its chart). Returns key -> ledger id, keyed by extBooksId when present, else sortCode.
 */
export async function upsertLedgers(
  db: DbOrTx,
  companyId: string,
  inputs: LedgerInput[],
  actor = "system",
): Promise<Map<string, string>> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    return (await applyLedgerUpserts(tx, companyId, inputs, actor)).ids;
  });
}

/** Chart of accounts as a forest nested by parent_id, siblings ordered by sort_code. */
export async function ledgerTree(db: BooksDb, companyId: string): Promise<LedgerNode[]> {
  const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, companyId)).orderBy(asc(ledgers.sortCode));
  const nodes = new Map<string, LedgerNode>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const roots: LedgerNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}
