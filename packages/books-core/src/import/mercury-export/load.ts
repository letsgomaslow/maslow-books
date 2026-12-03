import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { BooksDb } from "../../db/client.ts";
import {
  autocatResults,
  bankTransactions,
  customers,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  lineTags,
  paymentApplications,
  sourceAccounts,
  tagGroups,
  tags,
} from "../../db/schema.ts";
import { inInvoiceOrder } from "../../invoices/line-order.ts";
import { type Tx, writeAudit } from "../../ledger/audit.ts";
import type { LedgerInput } from "../../ledger/chart.ts";
import { lockCompany, writeCloseDate } from "../../ledger/company-state.ts";
import { applyLedgerUpserts } from "../../ledger/upsert.ts";
import { toCents } from "../../money.ts";
import { compareWithExport, type MercuryChangeReport } from "./changes.ts";
import { ImportError, utcDate, WORKING_CLOSE_DATE } from "./common.ts";
import {
  type CashBalanceNode,
  type MercuryExport,
  type MercuryInvoice,
  type MercuryJournalEntry,
  type MercuryLedger,
  readMercuryExport,
} from "./read.ts";
import { clearMirror, removeDroppedLedgers } from "./replace.ts";

export type ImportMode = "mirror" | "working";

export interface ImportOptions {
  exportDir: string;
  companyId: string;
  mode: ImportMode;
  actor: string;
}

/** References in the export that could not be resolved and were left out (undocumented shapes). */
export interface ImportSkips {
  /** Invoice payment applications whose journal line is unknown. */
  paymentApplications: number;
  /** Line tag references to tags not in tags.json. */
  lineTags: number;
  /** Invoice lines without an amount. */
  invoiceLines: number;
  /** Lines referencing a bank transaction that is not in transactions/. */
  unlinkedBankLines: number;
}

/**
 * Rows inserted by this run; `skippedExisting` counts entries already present by ext id. A mirror refresh
 * (`replacedExisting`) re-inserts every row, and `insertedIntoLockedPeriod` then counts only entries whose
 * ext id the mirror did not hold before.
 */
export interface ImportSummary {
  ledgers: number;
  sourceAccounts: number;
  entries: number;
  lines: number;
  bankTransactions: number;
  invoices: number;
  skippedExisting: number;
  /** New entries dated on or before the close date the company had before this run. */
  insertedIntoLockedPeriod: number;
  /** The company's close date after the import. */
  closeDate: string | null;
  skipped: ImportSkips;
  /** A mirror that already held data was cleared and re-imported (entry counts are then all rows). */
  replacedExisting: boolean;
}

export { ImportError, type ImportErrorCode, WORKING_CLOSE_DATE } from "./common.ts";

const CASH_ACCOUNT_TYPES = new Set(["bankAccount", "treasury"]);
const CHUNK = 500;

interface Ctx {
  tx: Tx;
  companyId: string;
  data: MercuryExport;
  mode: ImportMode;
  actor: string;
  /** Close date this import targets (mirror: export end; working: 2025-12-31). */
  closeDate: string;
  /** The company's close date before this run. */
  priorCloseDate: string | null;
  /** Mirror refresh: ext ids of the entries the mirror held before it was cleared. */
  replacedEntries: Set<string> | null;
  skipped: ImportSkips;
}

type IdMap = Map<string, string>;

/**
 * Load a Mercury Books export into `companyId` in one transaction (period lock bypassed); the company's
 * kind must equal `mode` (`COMPANY_KIND_MISMATCH`). Mirror mode keeps Mercury's review status and closes
 * at the export end; a mirror that already holds data is replaced by the export (ledgers upserted so
 * their ids stay stable, ledgers the export dropped removed once unused). Working mode closes at
 * 2025-12-31 and marks closed-period entries reviewed, later ones unreviewed. Records already present by
 * `ext_books_id` are skipped, and the close date only ever moves forward. The working books are never
 * overwritten: once they hold imported entries, a working run must be a pure no-op, and one that would
 * insert any row or change any ledger, or whose export recategorized or dropped a 2026 entry (see
 * `reportMercuryChanges`), throws `WORKING_REIMPORT_WOULD_CHANGE` with nothing written and the change report
 * in `details.report`. Entries the owner edited here and Mercury changed too do not refuse on their own.
 */
export async function importMercuryExport(db: BooksDb, opts: ImportOptions): Promise<ImportSummary> {
  const data = await readMercuryExport(opts.exportDir);
  const target = opts.mode === "mirror" ? data.manifest.range.end : WORKING_CLOSE_DATE;
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local books.bypass_lock = 'on'`);
    const { companyId, mode, actor } = opts;
    const priorCloseDate = await companyCloseDate(tx, companyId, mode);
    const workingRerun = mode === "working" && (await hasImportedEntries(tx, companyId));
    // Before any write: rows this run inserts must not count as already in the working books.
    const report = workingRerun ? await compareWithExport(tx, companyId, opts.exportDir, data) : null;
    const replacedEntries = mode === "mirror" ? await clearMirror(tx, companyId) : null;
    const skipped = { paymentApplications: 0, lineTags: 0, invoiceLines: 0, unlinkedBankLines: 0 };
    const ctx: Ctx = { tx, companyId, data, mode, actor, closeDate: target, priorCloseDate, replacedEntries, skipped };
    const writes = await withReport(report, () => loadExport(ctx));
    const exportLedgerIds = data.ledgers.map((l) => l.id);
    const removedLedgers = replacedEntries ? await removeDroppedLedgers(tx, companyId, exportLedgerIds) : 0;
    // Never move a close date backwards (that would unlock a closed period).
    const closeDate = priorCloseDate !== null && priorCloseDate >= target ? priorCloseDate : target;
    const closeChanged = priorCloseDate !== closeDate;
    if (report) assertNoChange(writes, closeChanged, report);
    const summary = summarize(writes, closeDate, skipped, replacedEntries !== null);
    if (closeChanged) await writeCloseDate(tx, companyId, closeDate, actor);
    // A no-op re-run leaves every table, audit_log included, unchanged.
    if (closeChanged || replacedEntries || changeCount(writes) > 0) {
      await writeAudit(tx, companyId, {
        actor,
        action: "import.mercury_export",
        entityType: "company",
        entityId: companyId,
        after: { mode, exportDir: opts.exportDir, ...summary, removedLedgers },
      });
    }
    return summary;
  });
}

/** What one run wrote (or, before an `assertNoChange` throw, would have written). */
interface ImportWrites {
  ledgers: number;
  changedLedgers: number;
  sourceAccounts: number;
  bankTransactions: number;
  tagsAndGroups: number;
  entries: number;
  lines: number;
  invoices: number;
  skippedExisting: number;
  insertedIntoLockedPeriod: number;
}

async function loadExport(ctx: Ctx): Promise<ImportWrites> {
  const ledger = await importLedgers(ctx);
  const accounts = await importSourceAccounts(ctx, ledger.ids);
  const bank = await importBankTransactions(ctx, accounts.ids);
  const tagRows = await importTags(ctx);
  const entries = await importEntries(ctx, { ledgers: ledger.ids, bank: bank.ids, tags: tagRows.ids });
  return {
    ledgers: ledger.inserted,
    changedLedgers: ledger.updated,
    sourceAccounts: accounts.inserted,
    bankTransactions: bank.inserted,
    tagsAndGroups: tagRows.inserted,
    entries: entries.inserted,
    lines: entries.lines,
    invoices: await importInvoices(ctx, ledger.ids),
    skippedExisting: entries.skipped,
    insertedIntoLockedPeriod: entries.locked,
  };
}

const CHANGE_KEYS = [
  "ledgers",
  "changedLedgers",
  "sourceAccounts",
  "bankTransactions",
  "tagsAndGroups",
  "entries",
  "invoices",
] as const;

const changeCount = (w: ImportWrites): number => CHANGE_KEYS.reduce((n, k) => n + w[k], 0);

/** Mercury-side differences that refuse a working re-run (the owner's own edits alone do not). */
const REFUSING_KINDS = ["recategorized", "missingFromExport"] as const;

/**
 * A working re-run may not change anything, nor run on an export that recategorized or dropped one of its
 * entries; the transaction rolls back what it wrote. The refusal carries the change report.
 */
function assertNoChange(writes: ImportWrites, closeChanged: boolean, report: MercuryChangeReport): void {
  const parts = CHANGE_KEYS.filter((k) => writes[k] > 0).map((k) => `${k}: ${writes[k]}`);
  if (closeChanged) parts.push("close date");
  for (const kind of REFUSING_KINDS) {
    const n = report.changes.filter((c) => c.kind === kind).length;
    if (n > 0) parts.push(`${kind}: ${n}`);
  }
  if (parts.length === 0) return;
  throw new ImportError(
    "WORKING_REIMPORT_WOULD_CHANGE",
    `The working books already hold imported history and are never overwritten; this export differs from them (${parts.join(", ")}). Nothing was written.`,
    { report },
  );
}

/** Runs `load`; a working re-run's refusal from inside it gets the change report attached. */
async function withReport<T>(report: MercuryChangeReport | null, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (e) {
    if (report && e instanceof ImportError && e.code === "WORKING_REIMPORT_WOULD_CHANGE" && !e.details) {
      throw new ImportError(e.code, e.message, { report });
    }
    throw e;
  }
}

function summarize(w: ImportWrites, closeDate: string, skipped: ImportSkips, replaced: boolean): ImportSummary {
  return {
    ledgers: w.ledgers,
    sourceAccounts: w.sourceAccounts,
    entries: w.entries,
    lines: w.lines,
    bankTransactions: w.bankTransactions,
    invoices: w.invoices,
    skippedExisting: w.skippedExisting,
    insertedIntoLockedPeriod: w.insertedIntoLockedPeriod,
    closeDate,
    skipped,
    replacedExisting: replaced,
  };
}

async function hasImportedEntries(tx: Tx, companyId: string): Promise<boolean> {
  const result = await tx.execute<{ found: boolean }>(
    sql`select exists (select 1 from journal_entries where company_id = ${companyId} and ext_books_id is not null) as found`,
  );
  return result.rows[0]?.found === true;
}

function required(map: IdMap, key: string, what: string): string {
  const id = map.get(key);
  if (!id) throw new Error(`Mercury export: unknown ${what} ${key}`);
  return id;
}

async function inChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

type ExtTable =
  | typeof sourceAccounts
  | typeof bankTransactions
  | typeof journalEntries
  | typeof tagGroups
  | typeof tags
  | typeof customers
  | typeof invoices;

/** ext_books_id -> id for rows of `table` already in this company. */
async function existingExtIds(ctx: Ctx, table: ExtTable): Promise<IdMap> {
  const result = await ctx.tx.execute<{ id: string; ext: string }>(
    sql`select id, ext_books_id as ext from ${table} where company_id = ${ctx.companyId} and ext_books_id is not null`,
  );
  return new Map(result.rows.map((r) => [r.ext, r.id]));
}

/** Ledgers listed in any cash-flow report's startingBalances (with children), plus bank/treasury accounts. */
function cashLedgerIds(data: MercuryExport): Set<string> {
  const ids = new Set<string>();
  const walk = (nodes: CashBalanceNode[]) => {
    for (const n of nodes) {
      ids.add(n.ledgerId);
      walk(n.children ?? []);
    }
  };
  for (const report of data.cashFlowReports) walk(report.startingBalances);
  for (const l of data.ledgers) {
    if (l.financialAccountType && CASH_ACCOUNT_TYPES.has(l.financialAccountType)) ids.add(l.id);
  }
  return ids;
}

/**
 * The ledger fields Mercury may null. The mirror mirrors Mercury, so its nulls clear the stored values
 * (`isRequired` is NOT NULL: null means false). The working books stop following Mercury's chart after the
 * first import, so there a null leaves the stored value alone.
 */
function nullableLedgerFields(mode: ImportMode, l: MercuryLedger) {
  if (mode === "mirror") {
    return {
      parentKey: l.parentId ?? null,
      requiredPurpose: l.requiredLedgerPurpose ?? null,
      financialAccountType: l.financialAccountType ?? null,
      isRequired: l.isRequired ?? false,
    };
  }
  return {
    parentKey: l.parentId ?? undefined,
    requiredPurpose: l.requiredLedgerPurpose ?? undefined,
    financialAccountType: l.financialAccountType ?? undefined,
    isRequired: l.isRequired ?? undefined,
  };
}

async function importLedgers(ctx: Ctx): Promise<{ ids: IdMap; inserted: number; updated: number }> {
  const cash = cashLedgerIds(ctx.data);
  const inputs: LedgerInput[] = ctx.data.ledgers.map((l) => ({
    extBooksId: l.id,
    sortCode: l.sortCode,
    name: l.name,
    type: l.type,
    subType: l.subType,
    normalSide: l.debitCredit,
    ...nullableLedgerFields(ctx.mode, l),
    reportCashFlow: cash.has(l.id),
    // Informational only: opening balances are already journal entries in the export.
    openingBalanceCents: toCents(l.openingBalance ?? 0),
  }));
  return applyLedgerUpserts(ctx.tx, ctx.companyId, inputs, ctx.actor);
}

async function importSourceAccounts(ctx: Ctx, ledgerIds: IdMap): Promise<{ ids: IdMap; inserted: number }> {
  const ids = await existingExtIds(ctx, sourceAccounts);
  const rows = ctx.data.sourceAccounts
    .filter((a) => !ids.has(a.id))
    .map((a) => ({
      id: crypto.randomUUID(),
      companyId: ctx.companyId,
      name: a.name,
      ledgerId: a.ledgerId ? required(ledgerIds, a.ledgerId, `ledger on source account ${a.id}:`) : null,
      origin: a.origin,
      normalSide: a.debitCredit ?? "debit",
      businessPersonal: a.businessPersonal ?? null,
      extBooksId: a.id,
    }));
  await inChunks(rows, (chunk) => ctx.tx.insert(sourceAccounts).values(chunk));
  for (const r of rows) ids.set(r.extBooksId, r.id);
  return { ids, inserted: rows.length };
}

/** Bank-feed details that live only on the journal line's embedded `transaction`, by transaction id. */
function lineTransactionRefs(entries: MercuryJournalEntry[]) {
  const refs = new Map<string, { externalMetadataId: string | null; customCategoryName: string | null }>();
  for (const e of entries) {
    for (const l of e.lineEntries) {
      if (!l.transaction) continue;
      refs.set(l.transaction.id, {
        externalMetadataId: l.transaction.externalMetadataId ?? null,
        customCategoryName: l.transaction.customCategoryName ?? null,
      });
    }
  }
  return refs;
}

async function importBankTransactions(ctx: Ctx, accountIds: IdMap): Promise<{ ids: IdMap; inserted: number }> {
  const ids = await existingExtIds(ctx, bankTransactions);
  const refs = lineTransactionRefs(ctx.data.journalEntries);
  const rows = ctx.data.transactions
    .filter((t) => !ids.has(t.id))
    .map((t) => ({
      id: crypto.randomUUID(),
      companyId: ctx.companyId,
      sourceAccountId: required(accountIds, t.sourceAccountId, `source account on transaction ${t.id}:`),
      extBooksId: t.id,
      extBankId: refs.get(t.id)?.externalMetadataId ?? null,
      amountCents: toCents(t.amount),
      postedAt: new Date(t.datetime),
      postedStatus: t.postedStatus ?? null,
      description: t.description ?? null,
      counterparty: t.counterpartyName ?? null,
      merchantType: t.merchantType ?? null,
      methodKind: t.transactionMethodKind ?? null,
      cardLast4: t.cardLastFourDigits ?? null,
      teamMember: t.teamMemberName ?? null,
      mercuryCategory: refs.get(t.id)?.customCategoryName ?? null,
      note: t.note ?? null,
      personal: t.personal ?? false,
      raw: t.raw,
    }));
  await inChunks(rows, (chunk) => ctx.tx.insert(bankTransactions).values(chunk));
  for (const r of rows) ids.set(r.extBooksId, r.id);
  return { ids, inserted: rows.length };
}

/** Tag groups and tags; returns tag ext id -> id and how many groups and tags were new. */
async function importTags(ctx: Ctx): Promise<{ ids: IdMap; inserted: number }> {
  const groupIds = await existingExtIds(ctx, tagGroups);
  const groups = ctx.data.tagGroups
    .filter((g) => !groupIds.has(g.id))
    .map((g) => ({ id: crypto.randomUUID(), companyId: ctx.companyId, name: g.name, extBooksId: g.id }));
  await inChunks(groups, (chunk) => ctx.tx.insert(tagGroups).values(chunk));
  for (const g of groups) groupIds.set(g.extBooksId, g.id);

  const tagIds = await existingExtIds(ctx, tags);
  const rows = ctx.data.tags
    .filter((t) => !tagIds.has(t.id))
    .map((t) => ({
      id: crypto.randomUUID(),
      companyId: ctx.companyId,
      tagGroupId: t.tagGroupId ? (groupIds.get(t.tagGroupId) ?? null) : null,
      name: t.name,
      enabled: t.enabled ?? true,
      extBooksId: t.id,
    }));
  await inChunks(rows, (chunk) => ctx.tx.insert(tags).values(chunk));
  for (const t of rows) tagIds.set(t.extBooksId, t.id);
  return { ids: tagIds, inserted: groups.length + rows.length };
}

interface EntryMaps {
  ledgers: IdMap;
  bank: IdMap;
  tags: IdMap;
}

interface EntryRows {
  entries: (typeof journalEntries.$inferInsert)[];
  lines: (typeof journalLines.$inferInsert)[];
  autocat: (typeof autocatResults.$inferInsert)[];
  lineTags: (typeof lineTags.$inferInsert)[];
}

async function importEntries(
  ctx: Ctx,
  maps: EntryMaps,
): Promise<{ inserted: number; lines: number; skipped: number; locked: number }> {
  const existing = await existingExtIds(ctx, journalEntries);
  const methods = new Map(ctx.data.transactions.map((t) => [t.id, t.categorizationMethod ?? null]));
  const rows: EntryRows = { entries: [], lines: [], autocat: [], lineTags: [] };
  let skipped = 0;
  for (const e of ctx.data.journalEntries) {
    if (existing.has(e.id)) skipped++;
    else addEntry(ctx, e, maps, methods, rows);
  }
  const locked = lockedPeriodCount(ctx, rows.entries);
  const { tx } = ctx;
  await inChunks(rows.entries, (chunk) => tx.insert(journalEntries).values(chunk));
  await inChunks(rows.lines, (chunk) => tx.insert(journalLines).values(chunk));
  await inChunks(rows.autocat, (chunk) => tx.insert(autocatResults).values(chunk));
  await inChunks(rows.lineTags, (chunk) => tx.insert(lineTags).values(chunk));
  return { inserted: rows.entries.length, lines: rows.lines.length, skipped, locked };
}

/** New entries dated on or before the prior close date (on a mirror refresh, new by ext id); working runs may add none. */
function lockedPeriodCount(ctx: Ctx, entries: { entryDate: string; extBooksId?: string | null }[]): number {
  const prior = ctx.priorCloseDate;
  if (prior === null) return 0;
  const known = ctx.replacedEntries;
  const locked = entries.filter((e) => e.entryDate <= prior && !known?.has(e.extBooksId ?? ""));
  if (ctx.mode === "working" && locked.length > 0) {
    const sample = locked
      .slice(0, 5)
      .map((e) => `${e.extBooksId} (${e.entryDate})`)
      .join(", ");
    throw new ImportError(
      "WORKING_REIMPORT_WOULD_CHANGE",
      `Working books are closed through ${prior}; this export would add ${locked.length} entries there: ${sample}`,
    );
  }
  return locked.length;
}

function addEntry(
  ctx: Ctx,
  e: MercuryJournalEntry,
  maps: EntryMaps,
  methods: Map<string, string | null>,
  rows: EntryRows,
): void {
  const id = crypto.randomUUID();
  const entryDate = utcDate(e.datetime);
  const lines = entryLines(ctx, e, id, maps, rows);
  const txId = e.lineEntries.map((l) => l.transactionId ?? l.transaction?.id).find((t) => t && methods.has(t));
  rows.entries.push({
    id,
    companyId: ctx.companyId,
    entryDate,
    entryAt: new Date(e.datetime),
    description: e.description ?? null,
    creationSource: e.creationSource,
    isOpeningBalance: e.isOpeningBalance ?? false,
    reviewStatus: reviewStatus(ctx, e, entryDate),
    categorizationMethod: txId ? (methods.get(txId) ?? null) : null,
    extBooksId: e.id,
  });
  rows.lines.push(...lines);
  const ac = e.autocatResult;
  if (ac && (ac.method || ac.ledgerId)) {
    rows.autocat.push({
      companyId: ctx.companyId,
      journalEntryId: id,
      method: ac.method ?? null,
      confidence: ac.confidence == null ? null : String(ac.confidence),
      ledgerId: ac.ledgerId ? (maps.ledgers.get(ac.ledgerId) ?? null) : null,
      source: "mercury",
      evidence: { mercuryAutocatId: ac.id ?? null, createdAt: ac.createdAt ?? null },
      ...(ac.createdAt ? { createdAt: new Date(ac.createdAt) } : {}),
    });
  }
}

function reviewStatus(ctx: Ctx, e: MercuryJournalEntry, entryDate: string): "reviewed" | "unreviewed" {
  if (ctx.mode === "working") return entryDate <= ctx.closeDate ? "reviewed" : "unreviewed";
  return e.reviewStatus ?? "unreviewed";
}

/** Debit-positive lines for one entry (zero-amount lines dropped), validated to balance. */
function entryLines(
  ctx: Ctx,
  e: MercuryJournalEntry,
  entryId: string,
  maps: EntryMaps,
  rows: EntryRows,
): (typeof journalLines.$inferInsert)[] {
  const lines: (typeof journalLines.$inferInsert)[] = [];
  e.lineEntries.forEach((l, i) => {
    const amountCents = toCents(l.amount) * (l.debitCredit === "debit" ? 1n : -1n);
    if (amountCents === 0n) return;
    const id = crypto.randomUUID();
    lines.push({
      id,
      companyId: ctx.companyId,
      journalEntryId: entryId,
      ledgerId: required(maps.ledgers, l.ledgerId, `ledger on line ${l.id}:`),
      amountCents,
      memo: l.description ?? null,
      bankTransactionId: bankLink(ctx, maps, l.transactionId ?? l.transaction?.id),
      sortOrder: l.sortOrder ?? i,
      extBooksId: l.id,
    });
    // Line tag shapes are undocumented; references to tags not in tags.json are skipped and counted.
    const refs = (l.tags ?? []).map((t) => maps.tags.get(t));
    ctx.skipped.lineTags += refs.filter((t) => t === undefined).length;
    const tagIds = new Set(refs.filter((t) => t !== undefined));
    for (const tagId of tagIds) rows.lineTags.push({ companyId: ctx.companyId, journalLineId: id, tagId });
  });
  const sum = lines.reduce((acc, l) => acc + l.amountCents, 0n);
  if (lines.length < 2 || sum !== 0n) {
    throw new Error(`Mercury export: entry ${e.id} has ${lines.length} non-zero lines summing to ${sum} cents`);
  }
  return lines;
}

/** Our bank transaction id for a line's Mercury transaction reference; unknown references are counted. */
function bankLink(ctx: Ctx, maps: EntryMaps, transactionId: string | null | undefined): string | null {
  if (!transactionId) return null;
  const id = maps.bank.get(transactionId);
  if (!id) ctx.skipped.unlinkedBankLines++;
  return id ?? null;
}

/** Mercury line ext id -> our line id, for lines already stored (this run included). */
async function lineIdsByExt(ctx: Ctx, extIds: string[]): Promise<IdMap> {
  if (extIds.length === 0) return new Map();
  const rows = await ctx.tx
    .select({ id: journalLines.id, ext: journalLines.extBooksId })
    .from(journalLines)
    .where(
      and(
        eq(journalLines.companyId, ctx.companyId),
        isNotNull(journalLines.extBooksId),
        inArray(journalLines.extBooksId, extIds),
      ),
    );
  return new Map(rows.map((r) => [r.ext ?? "", r.id]));
}

/** An invoice's payment application: linked by `lineEntryId`, else by its id via the lines' own applications. */
type InvoiceApplication = { id?: string | null | undefined; lineEntryId?: string | null | undefined };

/** Payment application id -> line ext id, from the lines' own `paymentApplications[]`. */
function applicationLines(entries: MercuryJournalEntry[]): IdMap {
  const map: IdMap = new Map();
  for (const e of entries) {
    for (const l of e.lineEntries) {
      for (const a of l.paymentApplications ?? []) if (a.id) map.set(a.id, l.id);
    }
  }
  return map;
}

async function importInvoices(ctx: Ctx, ledgerIds: IdMap): Promise<number> {
  const existing = await existingExtIds(ctx, invoices);
  const fresh = ctx.data.invoices.filter((inv) => !existing.has(inv.id));
  if (fresh.length === 0) return 0;
  const customerIds = await importCustomers(ctx, fresh);
  const appLines = applicationLines(ctx.data.journalEntries);
  const lineExt = (a: InvoiceApplication) => a.lineEntryId ?? (a.id ? appLines.get(a.id) : undefined);
  const wanted = fresh.flatMap((inv) => (inv.paymentApplications ?? []).map(lineExt)).filter((x) => x !== undefined);
  const lineIds = await lineIdsByExt(ctx, [...new Set(wanted)]);

  for (const inv of fresh) {
    const id = crypto.randomUUID();
    await ctx.tx.insert(invoices).values({
      id,
      companyId: ctx.companyId,
      referenceNumber: inv.referenceNumber ?? null,
      customerId: inv.customer?.id ? (customerIds.get(inv.customer.id) ?? null) : null,
      effectiveDate: inv.effectiveDate ? inv.effectiveDate.slice(0, 10) : null,
      dueDate: inv.dueDate ? inv.dueDate.slice(0, 10) : null,
      status: inv.status ?? null,
      grossCents: toCents(inv.grossAmount ?? 0),
      remainingCents: toCents(inv.amountRemaining ?? 0),
      extBooksId: inv.id,
    });
    await insertInvoiceChildren(ctx, inv, id, ledgerIds, (a) => {
      const ext = lineExt(a);
      return ext ? lineIds.get(ext) : undefined;
    });
  }
  return fresh.length;
}

/** Invoice lines with an amount, and payment applications whose journal line is known (others skipped). */
async function insertInvoiceChildren(
  ctx: Ctx,
  inv: MercuryInvoice,
  invoiceId: string,
  ledgerIds: IdMap,
  lineFor: (a: InvoiceApplication) => string | undefined,
): Promise<void> {
  ctx.skipped.invoiceLines += (inv.lines ?? []).filter((l) => l.amount == null).length;
  const lines = inInvoiceOrder(
    (inv.lines ?? [])
      .filter((l) => l.amount != null)
      .map((l) => ({
        companyId: ctx.companyId,
        invoiceId,
        ledgerId: l.ledgerId ? (ledgerIds.get(l.ledgerId) ?? null) : null,
        description: l.description ?? null,
        amountCents: toCents(l.amount ?? 0),
      })),
  );
  const apps = (inv.paymentApplications ?? []).flatMap((a) => {
    const journalLineId = lineFor(a);
    if (!journalLineId) {
      ctx.skipped.paymentApplications++;
      return [];
    }
    const matchedCents = toCents(a.amount ?? 0);
    return [{ companyId: ctx.companyId, invoiceId, journalLineId, matchedCents, status: a.status ?? null }];
  });
  if (lines.length > 0) await ctx.tx.insert(invoiceLines).values(lines);
  if (apps.length > 0) await ctx.tx.insert(paymentApplications).values(apps);
}

/** Customers of new invoices, matched by Mercury customer id; returns customer ext id -> id. */
async function importCustomers(ctx: Ctx, list: MercuryInvoice[]): Promise<IdMap> {
  const ids = await existingExtIds(ctx, customers);
  for (const inv of list) {
    const c = inv.customer;
    if (!c?.id || ids.has(c.id)) continue;
    const id = crypto.randomUUID();
    const name = c.name ?? inv.referenceNumber ?? c.id;
    const email = c.email ?? null;
    await ctx.tx.insert(customers).values({ id, companyId: ctx.companyId, name, email, extBooksId: c.id });
    ids.set(c.id, id);
  }
  return ids;
}

/**
 * The company's close date, with the company locked for the whole import; its kind must match the import mode (a mirror
 * import never touches working books).
 */
async function companyCloseDate(tx: Tx, companyId: string, mode: ImportMode): Promise<string | null> {
  const company = await lockCompany(tx, companyId);
  if (company.kind !== mode) {
    throw new ImportError(
      "COMPANY_KIND_MISMATCH",
      `Company ${companyId} is a ${company.kind} company; it cannot take a ${mode} import`,
    );
  }
  return company.closeDate;
}
