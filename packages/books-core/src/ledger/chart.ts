import { asc, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import type { DbOrTx } from "./audit.ts";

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

/** Fields the caller supplied; undefined ones are left untouched on update. */
function suppliedFields(input: LedgerInput) {
  const fields = {
    sortCode: input.sortCode,
    name: input.name,
    type: input.type,
    subType: input.subType,
    normalSide: input.normalSide,
    requiredPurpose: input.requiredPurpose,
    financialAccountType: input.financialAccountType,
    isRequired: input.isRequired,
    reportCashFlow: input.reportCashFlow,
    extBooksId: input.extBooksId,
    openingBalanceCents: input.openingBalanceCents,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<typeof fields>;
}

/**
 * Insert or update ledgers, matching an existing row by extBooksId first, then sortCode.
 * Updates only touch fields the caller supplied. Returns key -> ledger id, keyed by
 * extBooksId when present, else sortCode.
 */
export async function upsertLedgers(
  db: DbOrTx,
  companyId: string,
  inputs: LedgerInput[],
): Promise<Map<string, string>> {
  return db.transaction(async (tx) => {
    const existing = await tx.select().from(ledgers).where(eq(ledgers.companyId, companyId));
    const byExt = new Map<string, string>();
    const bySort = new Map<string, string>();
    const register = (id: string, ext: string | null | undefined, sortCode: string) => {
      if (ext) byExt.set(ext, id);
      bySort.set(sortCode, id);
    };
    for (const e of existing) register(e.id, e.extBooksId, e.sortCode);
    const find = (ext: string | undefined, sortCode: string) =>
      (ext ? byExt.get(ext) : undefined) ?? bySort.get(sortCode);

    const result = new Map<string, string>();
    for (const input of inputs) {
      const fields = suppliedFields(input);
      let id = find(input.extBooksId, input.sortCode);
      if (id) {
        await tx.update(ledgers).set(fields).where(eq(ledgers.id, id));
      } else {
        id = crypto.randomUUID();
        await tx.insert(ledgers).values({ ...input, ...fields, id, companyId, extBooksId: input.extBooksId ?? null });
      }
      register(id, input.extBooksId, input.sortCode);
      result.set(keyOf(input), id);
    }

    for (const input of inputs) {
      if (input.parentKey === undefined) continue;
      const parentId = byExt.get(input.parentKey) ?? bySort.get(input.parentKey);
      if (!parentId) throw new Error(`Unknown parentKey "${input.parentKey}" for ledger ${input.sortCode}`);
      await tx
        .update(ledgers)
        .set({ parentId })
        .where(eq(ledgers.id, result.get(keyOf(input))!));
    }
    return result;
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
