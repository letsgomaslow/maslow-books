import { and, asc, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";

export interface LedgerInput {
  extBooksId?: string;
  sortCode: string;
  name: string;
  type: (typeof ledgers.$inferInsert)["type"];
  subType: string;
  normalSide: "debit" | "credit";
  /** Key (extBooksId, else sortCode) of the parent ledger within the same upsert batch or already stored. */
  parentKey?: string;
  requiredPurpose?: string;
  financialAccountType?: string;
  isRequired?: boolean;
  reportCashFlow?: boolean;
  openingBalanceCents?: Cents;
}

export type LedgerNode = typeof ledgers.$inferSelect & { children: LedgerNode[] };

const keyOf = (l: { extBooksId?: string | null; sortCode: string }) => l.extBooksId ?? l.sortCode;

/**
 * Insert or update ledgers (matched on extBooksId when given, else sortCode).
 * Returns key -> ledger id, keyed by extBooksId when present, else sortCode.
 */
export async function upsertLedgers(
  db: BooksDb,
  companyId: string,
  inputs: LedgerInput[],
): Promise<Map<string, string>> {
  return db.transaction(async (tx) => {
    const existing = await tx.select().from(ledgers).where(eq(ledgers.companyId, companyId));
    const ids = new Map<string, string>();
    for (const e of existing) ids.set(keyOf(e), e.id);

    for (const input of inputs) {
      const key = keyOf(input);
      const values = {
        sortCode: input.sortCode,
        name: input.name,
        type: input.type,
        subType: input.subType,
        normalSide: input.normalSide,
        requiredPurpose: input.requiredPurpose ?? null,
        financialAccountType: input.financialAccountType ?? null,
        isRequired: input.isRequired ?? false,
        reportCashFlow: input.reportCashFlow ?? false,
        extBooksId: input.extBooksId ?? null,
        openingBalanceCents: input.openingBalanceCents ?? 0n,
      };
      const existingId = ids.get(key);
      if (existingId) {
        await tx.update(ledgers).set(values).where(eq(ledgers.id, existingId));
      } else {
        const id = crypto.randomUUID();
        await tx.insert(ledgers).values({ id, companyId, ...values });
        ids.set(key, id);
      }
    }

    for (const input of inputs) {
      if (input.parentKey === undefined) continue;
      const parentId = ids.get(input.parentKey);
      if (!parentId) throw new Error(`Unknown parentKey "${input.parentKey}" for ledger ${input.sortCode}`);
      await tx
        .update(ledgers)
        .set({ parentId })
        .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ids.get(keyOf(input))!)));
    }

    const result = new Map<string, string>();
    for (const input of inputs) result.set(keyOf(input), ids.get(keyOf(input))!);
    return result;
  });
}

/** Chart of accounts as a forest nested by parent_id, siblings ordered by sort_code. */
export async function ledgerTree(db: BooksDb, companyId: string): Promise<LedgerNode[]> {
  const rows = await db
    .select()
    .from(ledgers)
    .where(eq(ledgers.companyId, companyId))
    .orderBy(asc(ledgers.sortCode));
  const nodes = new Map<string, LedgerNode>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const roots: LedgerNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}
