// Internal (not re-exported from the package): the ledger upsert behind `upsertLedgers`, with change counts
// the importer needs to tell a no-op re-run from one that would change the chart.
import { eq } from "drizzle-orm";
import { journalLines, ledgers } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import type { LedgerInput } from "./chart.ts";
import { EntryValidationError, LedgerEditError } from "./errors.ts";

type LedgerRow = typeof ledgers.$inferSelect;

export interface LedgerUpsertResult {
  /** key (extBooksId, else sortCode) -> ledger id */
  ids: Map<string, string>;
  inserted: number;
  /** Existing ledgers with at least one changed field (parent included). */
  updated: number;
}

const keyOf = (l: { extBooksId?: string | null; sortCode: string }) => l.extBooksId ?? l.sortCode;

/** Fields the caller supplied; undefined ones are left untouched on update, null ones are cleared. */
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
  /** A seeded ledger (no external id) holding `purpose`, the one an imported ledger with that purpose replaces. */
  seededWithPurpose(purpose: string): LedgerRow | undefined {
    for (const row of this.byId.values()) {
      if (row.requiredPurpose === purpose && !row.extBooksId) return row;
    }
    return undefined;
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

/**
 * ledger id -> wanted parent id (null: no parent), for every input with a parentKey (null included). UNKNOWN_LEDGER
 * for one the chart doesn't have.
 */
function wantedParents(inputs: LedgerInput[], chart: Chart, ids: Map<string, string>): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  for (const input of inputs) {
    if (input.parentKey === undefined) continue;
    const parent = input.parentKey === null ? null : chart.find(input.parentKey, input.parentKey);
    const id = ids.get(keyOf(input));
    if (parent === undefined) {
      const message = `Unknown parentKey "${input.parentKey}" for ledger ${input.sortCode}`;
      throw new EntryValidationError("UNKNOWN_LEDGER", message);
    }
    if (!id) throw new Error(`Ledger ${input.sortCode} was not upserted`);
    parents.set(id, parent?.id ?? null);
  }
  return parents;
}

/** LEDGER_PARENT_LOOP if giving ledgers their `wanted` parents would put any of them in a parent cycle. */
function assertNoParentCycle(chart: Chart, wanted: Map<string, string | null>): void {
  const parentOf = (id: string): string | null =>
    wanted.has(id) ? (wanted.get(id) ?? null) : (chart.byId.get(id)?.parentId ?? null);
  for (const start of wanted.keys()) {
    const seen = new Set<string>();
    for (let id: string | null = start; id !== null && !seen.has(id); id = parentOf(id)) {
      seen.add(id);
      if (parentOf(id) === start) {
        const name = chart.byId.get(start)?.sortCode ?? start;
        const message = `Ledger ${name}: that parent would create a parent cycle`;
        throw new EntryValidationError("LEDGER_PARENT_LOOP", message);
      }
    }
  }
}

/** The structure-lock trigger's message when `e` (or the driver error it is wrapped in) is that error. */
function structureLockMessage(e: unknown): string | undefined {
  for (let err: unknown = e; err instanceof Error; err = err.cause) {
    if (err.message.startsWith("closed period: ledger")) return err.message;
  }
  return undefined;
}

/** The seeded ledger an imported ledger replaces: same purpose, no external id, no journal lines. */
async function adoptableSeed(tx: Tx, chart: Chart, input: LedgerInput): Promise<LedgerRow | undefined> {
  if (!input.extBooksId || !input.requiredPurpose || chart.find(input.extBooksId, "")) return undefined;
  const seed = chart.seededWithPurpose(input.requiredPurpose);
  if (!seed) return undefined;
  const lines = await tx
    .select({ id: journalLines.id })
    .from(journalLines)
    .where(eq(journalLines.ledgerId, seed.id))
    .limit(1);
  return lines.length === 0 ? seed : undefined;
}

/** Take over a seeded ledger with the imported ledger's fields (not audited: it counts as the import's insert). */
async function adopt(tx: Tx, seed: LedgerRow, fields: Fields): Promise<LedgerRow> {
  await tx.update(ledgers).set(fields).where(eq(ledgers.id, seed.id));
  Object.assign(seed, fields);
  return seed;
}

/**
 * Insert or update ledgers, matching an existing row by extBooksId first, then sortCode. An imported
 * ledger (with an extBooksId and a requiredPurpose) adopts a line-free seeded ledger holding that purpose
 * instead of adding a second one. Updates write only supplied fields that differ, each audited as
 * `ledger.update`; a parent cycle throws and the whole upsert rolls back. A change the structure lock
 * refuses surfaces as `LedgerEditError` `LEDGER_LOCKED`.
 */
export async function applyLedgerUpserts(
  db: DbOrTx,
  companyId: string,
  inputs: LedgerInput[],
  actor: string,
): Promise<LedgerUpsertResult> {
  try {
    return await db.transaction((tx) => upsertInTransaction(tx, companyId, inputs, actor));
  } catch (e) {
    const locked = structureLockMessage(e);
    throw locked === undefined ? e : new LedgerEditError("LEDGER_LOCKED", locked);
  }
}

interface UpsertRun {
  companyId: string;
  actor: string;
  created: Set<string>;
  changed: Set<string>;
}

/** Adopt, update or insert one input, recording what happened in the run's created/changed sets. */
async function upsertOne(tx: Tx, chart: Chart, input: LedgerInput, run: UpsertRun): Promise<LedgerRow> {
  const fields = suppliedFields(input);
  const seed = await adoptableSeed(tx, chart, input);
  if (seed) {
    run.created.add(seed.id);
    return adopt(tx, seed, fields);
  }
  const existing = chart.find(input.extBooksId, input.sortCode);
  if (existing) {
    if (await updateChanged(tx, existing, fields, run.actor)) run.changed.add(existing.id);
    return existing;
  }
  const values = {
    ...input,
    ...fields,
    id: crypto.randomUUID(),
    companyId: run.companyId,
    extBooksId: input.extBooksId ?? null,
  };
  const [row] = await tx.insert(ledgers).values(values).returning();
  if (!row) throw new Error(`Ledger ${input.sortCode} was not inserted`);
  run.created.add(row.id);
  return row;
}

async function upsertInTransaction(
  tx: Tx,
  companyId: string,
  inputs: LedgerInput[],
  actor: string,
): Promise<LedgerUpsertResult> {
  const chart = new Chart(await tx.select().from(ledgers).where(eq(ledgers.companyId, companyId)));
  const ids = new Map<string, string>();
  const created = new Set<string>();
  const changed = new Set<string>();
  for (const input of inputs) {
    const row = await upsertOne(tx, chart, input, { companyId, actor, created, changed });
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
}

/** Set (or clear) a parent; a new ledger's first parent is part of its creation and is not audited as an update. */
async function updateParent(tx: Tx, row: LedgerRow, parentId: string | null, isNew: boolean, actor: string) {
  if (!isNew) return updateChanged(tx, row, { parentId }, actor);
  if (row.parentId === parentId) return false;
  await tx.update(ledgers).set({ parentId }).where(eq(ledgers.id, row.id));
  row.parentId = parentId;
  return false;
}
