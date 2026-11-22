// Internal (not re-exported from the package): the ledger upsert behind `upsertLedgers`, with change counts
// the importer needs to tell a no-op re-run from one that would change the chart.
import { eq } from "drizzle-orm";
import { ledgers } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import type { LedgerInput } from "./chart.ts";

type LedgerRow = typeof ledgers.$inferSelect;

export interface LedgerUpsertResult {
  /** key (extBooksId, else sortCode) -> ledger id */
  ids: Map<string, string>;
  inserted: number;
  /** Existing ledgers with at least one changed field (parent included). */
  updated: number;
}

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

type Fields = Partial<LedgerRow>;

/** JSON-safe copy for the audit log (bigint cents become strings). */
const auditable = (fields: Fields) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));

/** Stored ledgers of one company, findable by ext id, sort code or id, kept current as the upsert runs. */
class Chart {
  private readonly byExt = new Map<string, LedgerRow>();
  private readonly bySort = new Map<string, LedgerRow>();
  readonly byId = new Map<string, LedgerRow>();
  constructor(rows: LedgerRow[]) {
    for (const row of rows) this.register(row);
  }
  register(row: LedgerRow): void {
    if (row.extBooksId) this.byExt.set(row.extBooksId, row);
    this.bySort.set(row.sortCode, row);
    this.byId.set(row.id, row);
  }
  find(ext: string | null | undefined, sortCode: string): LedgerRow | undefined {
    return (ext ? this.byExt.get(ext) : undefined) ?? this.bySort.get(sortCode);
  }
}

/** Write the fields of `row` that differ from `wanted`, auditing before/after; returns whether any did. */
async function updateChanged(tx: Tx, row: LedgerRow, wanted: Fields, actor: string): Promise<boolean> {
  const after = Object.fromEntries(
    Object.entries(wanted).filter(([k, v]) => row[k as keyof LedgerRow] !== v),
  ) as Fields;
  const keys = Object.keys(after) as (keyof LedgerRow)[];
  if (keys.length === 0) return false;
  const before = Object.fromEntries(keys.map((k) => [k, row[k]])) as Fields;
  await tx.update(ledgers).set(after).where(eq(ledgers.id, row.id));
  Object.assign(row, after);
  await writeAudit(tx, row.companyId, {
    actor,
    action: "ledger.update",
    entityType: "ledger",
    entityId: row.id,
    before: auditable(before),
    after: auditable(after),
  });
  return true;
}

/** ledger id -> wanted parent id, for every input with a parentKey. */
function wantedParents(inputs: LedgerInput[], chart: Chart, ids: Map<string, string>): Map<string, string> {
  const parents = new Map<string, string>();
  for (const input of inputs) {
    if (input.parentKey === undefined) continue;
    const parent = chart.find(input.parentKey, input.parentKey);
    const id = ids.get(keyOf(input));
    if (!parent || !id) throw new Error(`Unknown parentKey "${input.parentKey}" for ledger ${input.sortCode}`);
    parents.set(id, parent.id);
  }
  return parents;
}

/** Throws if giving ledgers their `wanted` parents would put any of them in a parent cycle. */
function assertNoParentCycle(chart: Chart, wanted: Map<string, string>): void {
  const parentOf = (id: string) => wanted.get(id) ?? chart.byId.get(id)?.parentId ?? null;
  for (const start of wanted.keys()) {
    const seen = new Set<string>();
    for (let id: string | null = start; id !== null && !seen.has(id); id = parentOf(id)) {
      seen.add(id);
      if (parentOf(id) === start) {
        const name = chart.byId.get(start)?.sortCode ?? start;
        throw new Error(`Ledger ${name}: that parent would create a parent cycle`);
      }
    }
  }
}

/**
 * Insert or update ledgers, matching an existing row by extBooksId first, then sortCode. Updates write
 * only supplied fields that differ, each audited as `ledger.update`; a parent cycle throws and the whole
 * upsert rolls back.
 */
export async function applyLedgerUpserts(
  db: DbOrTx,
  companyId: string,
  inputs: LedgerInput[],
  actor: string,
): Promise<LedgerUpsertResult> {
  return db.transaction(async (tx) => {
    const chart = new Chart(await tx.select().from(ledgers).where(eq(ledgers.companyId, companyId)));
    const ids = new Map<string, string>();
    const created = new Set<string>();
    const changed = new Set<string>();
    for (const input of inputs) {
      const fields = suppliedFields(input);
      let row = chart.find(input.extBooksId, input.sortCode);
      if (row) {
        if (await updateChanged(tx, row, fields, actor)) changed.add(row.id);
      } else {
        const values = {
          ...input,
          ...fields,
          id: crypto.randomUUID(),
          companyId,
          extBooksId: input.extBooksId ?? null,
        };
        [row] = await tx.insert(ledgers).values(values).returning();
        if (!row) throw new Error(`Ledger ${input.sortCode} was not inserted`);
        created.add(row.id);
      }
      chart.register(row);
      ids.set(keyOf(input), row.id);
    }
    const parents = wantedParents(inputs, chart, ids);
    assertNoParentCycle(chart, parents);
    for (const [id, parentId] of parents) {
      const row = chart.byId.get(id);
      if (row && (await updateParent(tx, row, parentId, created.has(id), actor))) changed.add(id);
    }
    return { ids, inserted: created.size, updated: [...changed].filter((id) => !created.has(id)).length };
  });
}

/** Set a parent; a new ledger's first parent is part of its creation and is not audited as an update. */
async function updateParent(tx: Tx, row: LedgerRow, parentId: string, isNew: boolean, actor: string) {
  if (!isNew) return updateChanged(tx, row, { parentId }, actor);
  await tx.update(ledgers).set({ parentId }).where(eq(ledgers.id, row.id));
  row.parentId = parentId;
  return false;
}
