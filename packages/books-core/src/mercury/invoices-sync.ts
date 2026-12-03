// The read-only invoice sync from Mercury Invoicing (Plan 5 approach G): customers, invoices, their lines and Mercury's
// payments into the existing `customers`, `invoices` and `invoice_lines` tables. Mercury's payments are kept beside the
// invoice and never lower `remaining_cents` or post anything: only the owner's match books a deposit.
//
// Endpoints and fields, as documented (checked 2026-11-24; they agree with the plan):
// - GET /ar/customers   https://docs.mercury.com/reference/listcustomers   (cursor: limit ≤ 1000, start_after)
// - GET /ar/invoices    https://docs.mercury.com/reference/listinvoices    (no lines or payments in the list)
// - GET /ar/invoices/{id}           https://docs.mercury.com/reference/getinvoice           (`lineItems`)
// - GET /ar/invoices/{id}/payments  https://docs.mercury.com/reference/listinvoicepayments  (no paging)
// Mercury documents no token scopes for `/ar/*`: a refusal (401/403 on any read) or a business without Invoicing
// (404 on a list) returns `unavailable` and writes nothing, because every read happens before the one write
// transaction. A 404 on one listed invoice's detail or payments only skips that invoice (`notFound`).
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { type ArPayment, customers, invoiceLines, invoices, ledgers, paymentApplications } from "../db/schema.ts";
import { inInvoiceOrder } from "../invoices/line-order.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { type Cents, toCents } from "../money.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { assertMercuryCompany, loadMercuryCompany } from "./errors.ts";
import { BANK_CONNECTION_NAME } from "./name.ts";

export interface InvoiceSyncCounts {
  customers: { created: number; updated: number };
  invoices: {
    created: number;
    updated: number;
    /** Invoices added Nov 21 (from the earlier export) that now carry their Mercury id (never copied). */
    adopted: number;
    unchanged: number;
    skipped: { invoiceNumber: string; reason: InvoiceSkipReason }[];
  };
}

/**
 * Why an invoice was left out (nothing is written for it, and an existing row stays as it was):
 * - `currency`: not USD;
 * - `numberConflict`: an exported invoice has its number but a different amount (never a second copy);
 * - `notFound`: Mercury listed it but answered 404 for its detail or payments;
 * - `malformed`: no invoice or due date, or no line items.
 */
export type InvoiceSkipReason = "currency" | "numberConflict" | "notFound" | "malformed";

export type InvoiceSyncResult =
  | ({ status: "ok" } & InvoiceSyncCounts)
  | { status: "unavailable"; reason: "forbidden" | "notFound"; message: string };

export const INVOICES_FORBIDDEN_MESSAGE = `${BANK_CONNECTION_NAME} didn't share invoices with this token. Invoices added Nov 21 still work.`;
export const INVOICES_NOT_FOUND_MESSAGE = `${BANK_CONNECTION_NAME} Invoicing isn't available for this business.`;

interface ArCustomer {
  id: string;
  name: string;
  email: string | null;
}

/** An invoice as listed; the dates are documented as required, but a missing one skips the invoice (`malformed`). */
interface ListedInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  dueDate: string | null;
  amount: number;
  currencyCode: string;
  status: string;
  customerId: string;
  updatedAt: string;
}

type ArInvoice = ListedInvoice & { invoiceDate: string; dueDate: string };

interface ArDetail {
  lineItems?: { name: string; unitPrice: number; quantity: number }[] | null;
}

interface ArPaymentIn {
  id: string;
  amount: number;
  appliedDate: string;
  type: string;
  transaction?: { id: string } | null;
}

interface InvoiceRead {
  lines: NonNullable<ArDetail["lineItems"]>;
  payments: ArPayment[];
}

interface Fetched {
  customers: ArCustomer[];
  /** The USD invoices; those whose detail was read carry it. */
  invoices: { inv: ArInvoice; read: InvoiceRead | null }[];
  skipped: InvoiceSyncCounts["invoices"]["skipped"];
}

/**
 * Syncs the company's Mercury Invoicing (see the module note), for the Invoices "Sync invoices" button: an
 * `unavailable` outcome is audited. Refuses the mirror (`READ_ONLY_COMPANY`) and a demo (`NOT_A_WORKING_COMPANY`).
 */
export async function syncMercuryInvoices(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  actor: string,
): Promise<InvoiceSyncResult> {
  const result = await runInvoiceSync(db, client, companyId, actor);
  if (result.status === "unavailable") {
    await db.transaction((tx) =>
      writeAudit(tx, companyId, {
        actor,
        action: "invoice.sync_unavailable",
        entityType: "company",
        entityId: companyId,
        after: { reason: result.reason },
      }),
    );
  }
  return result;
}

/** The sync without auditing an `unavailable` outcome (the daily sync records it in its run's counts instead). */
export async function runInvoiceSync(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  actor: string,
): Promise<InvoiceSyncResult> {
  await assertMercuryCompany(db, companyId);
  let fetched: Fetched;
  try {
    fetched = await fetchInvoicing(db, client, companyId);
  } catch (e) {
    const unavailable = unavailableOf(e);
    if (unavailable) return unavailable;
    throw e;
  }
  const counts = await db.transaction((tx) => applyInvoicing(tx, companyId, fetched, actor));
  return { status: "ok", ...counts };
}

function unavailableOf(e: unknown): InvoiceSyncResult | null {
  if (!(e instanceof MercuryApiError)) return null;
  if (e.code === "UNAUTHORIZED" || e.code === "FORBIDDEN") {
    return { status: "unavailable", reason: "forbidden", message: INVOICES_FORBIDDEN_MESSAGE };
  }
  if (e.code === "NOT_FOUND") return { status: "unavailable", reason: "notFound", message: INVOICES_NOT_FOUND_MESSAGE };
  return null;
}

// ---- Reading Mercury (every read before any write) ----

const SETTLED = new Set(["Paid", "Cancelled"]);

/** Every customer and invoice; detail and payments only for invoices that are new, changed, or not yet settled. */
async function fetchInvoicing(db: BooksDb, client: MercuryClient, companyId: string): Promise<Fetched> {
  const customerList = await client.getAllCursor<ArCustomer>("/ar/customers", {}, "customers");
  const listed = await client.getAllCursor<ListedInvoice>("/ar/invoices", {}, "invoices");
  const known = await syncedState(db, companyId);
  const out: Fetched = { customers: customerList, invoices: [], skipped: [] };
  const skip = (inv: ListedInvoice, reason: InvoiceSkipReason) =>
    out.skipped.push({ invoiceNumber: inv.invoiceNumber, reason });
  for (const inv of listed) {
    if (inv.currencyCode !== "USD") skip(inv, "currency");
    else if (!isDated(inv)) skip(inv, "malformed");
    else {
      const was = known.get(inv.id);
      const fresh = !was || was.arStatus !== inv.status || was.arUpdatedAt?.getTime() !== Date.parse(inv.updatedAt);
      const read = fresh || !SETTLED.has(inv.status) ? await readInvoice(client, inv.id) : null;
      if (read === "notFound" || read === "malformed") skip(inv, read);
      else out.invoices.push({ inv, read });
    }
  }
  return out;
}

const isDated = (inv: ListedInvoice): inv is ArInvoice => Boolean(inv.invoiceDate && inv.dueDate);

/**
 * The invoice's lines and payments. A 404 on either read skips this invoice only (Mercury listed it, so Invoicing
 * is available); any other failure, a 401 or 403 included, still ends the whole run.
 */
async function readInvoice(client: MercuryClient, id: string): Promise<InvoiceRead | "notFound" | "malformed"> {
  const path = `/ar/invoices/${encodeURIComponent(id)}`;
  try {
    const detail = await client.get<ArDetail>(path);
    const { payments } = await client.get<{ payments: ArPaymentIn[] }>(`${path}/payments`);
    if (!Array.isArray(detail.lineItems)) return "malformed";
    return { lines: detail.lineItems, payments: (payments ?? []).map(paymentOf) };
  } catch (e) {
    if (e instanceof MercuryApiError && e.code === "NOT_FOUND") return "notFound";
    throw e;
  }
}

const paymentOf = (p: ArPaymentIn): ArPayment => ({
  id: p.id,
  amountCents: toCents(p.amount).toString(),
  appliedDate: p.appliedDate,
  type: p.type,
  transactionId: p.type === "transaction" ? (p.transaction?.id ?? null) : null,
});

async function syncedState(db: BooksDb, companyId: string) {
  const rows = await db
    .select({ extArId: invoices.extArId, arStatus: invoices.arStatus, arUpdatedAt: invoices.arUpdatedAt })
    .from(invoices)
    .where(and(eq(invoices.companyId, companyId), isNotNull(invoices.extArId)));
  return new Map(rows.map((r) => [r.extArId ?? "", r]));
}

// ---- Money ----

/** A JS number as exact decimal digits (its shortest round-trip text, which may be in exponent form). */
function decimalOf(n: number): { digits: bigint; scale: number } {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n));
  if (!m) throw new Error(`Invalid number: ${n}`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = m;
  const scale = fraction.length - Number(exp);
  const digits = BigInt(`${sign}${whole}${fraction}`);
  return scale < 0 ? { digits: digits * 10n ** BigInt(-scale), scale: 0 } : { digits, scale };
}

/** `quantity × unitPrice` in cents, rounded half away from zero, in bigint math (no float product). */
export function lineCents(quantity: number, unitPrice: number): Cents {
  const q = decimalOf(quantity);
  const p = decimalOf(unitPrice);
  const product = q.digits * p.digits;
  const scale = q.scale + p.scale - 2;
  if (scale <= 0) return product * 10n ** BigInt(-scale);
  const unit = 10n ** BigInt(scale);
  const magnitude = ((product < 0n ? -product : product) + unit / 2n) / unit;
  return product < 0n ? -magnitude : magnitude;
}

// ---- Writing (one transaction) ----

interface Ctx {
  tx: Tx;
  companyId: string;
  actor: string;
  counts: InvoiceSyncCounts;
  /** Mercury customer id -> the books' customer id. */
  customerIds: Map<string, string>;
  revenueLedgerId: string | null;
}

async function applyInvoicing(tx: Tx, companyId: string, f: Fetched, actor: string): Promise<InvoiceSyncCounts> {
  await loadMercuryCompany(tx, companyId);
  const counts: InvoiceSyncCounts = {
    customers: { created: 0, updated: 0 },
    invoices: { created: 0, updated: 0, adopted: 0, unchanged: 0, skipped: f.skipped },
  };
  const ctx: Ctx = { tx, companyId, actor, counts, customerIds: new Map(), revenueLedgerId: null };
  await upsertCustomers(ctx, f.customers);
  ctx.revenueLedgerId = await defaultRevenueLedger(tx, companyId);
  const rows = await tx.select().from(invoices).where(eq(invoices.companyId, companyId));
  for (const { inv, read } of f.invoices) {
    if (read) await upsertInvoice(ctx, rows, inv, read);
    else counts.invoices.unchanged++;
  }
  return counts;
}

type CustomerRow = typeof customers.$inferSelect;

const customerView = (c: Pick<CustomerRow, "name" | "email" | "extArId">) => ({
  name: c.name,
  email: c.email,
  extArId: c.extArId,
});

/** Adopt by Mercury id, then by the export's id, then by equal name and email; else create. */
async function upsertCustomers(ctx: Ctx, list: ArCustomer[]): Promise<void> {
  const { tx, companyId, actor, counts } = ctx;
  const rows = await tx.select().from(customers).where(eq(customers.companyId, companyId));
  const audit = { actor, action: "customer.sync", entityType: "customer" };
  for (const c of list) {
    const free = rows.filter((r) => r.extArId === null);
    const want = { name: c.name, email: c.email ?? null, extArId: c.id };
    const hit =
      rows.find((r) => r.extArId === c.id) ??
      free.find((r) => r.extBooksId === c.id) ??
      free.find((r) => r.name === want.name && r.email === want.email);
    if (!hit) {
      const id = crypto.randomUUID();
      await tx.insert(customers).values({ id, companyId, ...want });
      rows.push({ id, companyId, extBooksId: null, ...want });
      await writeAudit(tx, companyId, { ...audit, entityId: id, after: want });
      ctx.customerIds.set(c.id, id);
      counts.customers.created++;
      continue;
    }
    ctx.customerIds.set(c.id, hit.id);
    if (JSON.stringify(customerView(hit)) === JSON.stringify(want)) continue;
    await tx.update(customers).set(want).where(eq(customers.id, hit.id));
    await writeAudit(tx, companyId, { ...audit, entityId: hit.id, before: customerView(hit), after: want });
    Object.assign(hit, want);
    counts.customers.updated++;
  }
}

/** The revenue ledger most used by exported invoice lines, else the first open revenue ledger by sort code. */
async function defaultRevenueLedger(tx: DbOrTx, companyId: string): Promise<string | null> {
  const [used] = await tx
    .select({ id: ledgers.id })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(ledgers, eq(ledgers.id, invoiceLines.ledgerId))
    .where(
      and(
        eq(invoiceLines.companyId, companyId),
        isNotNull(invoices.extBooksId),
        eq(ledgers.type, "revenue"),
        eq(ledgers.archived, false),
      ),
    )
    .groupBy(ledgers.id, ledgers.sortCode)
    .orderBy(desc(count()), asc(ledgers.sortCode))
    .limit(1);
  if (used) return used.id;
  const [first] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(
      and(
        eq(ledgers.companyId, companyId),
        eq(ledgers.type, "revenue"),
        eq(ledgers.archived, false),
        isNull(ledgers.requiredPurpose),
      ),
    )
    .orderBy(asc(ledgers.sortCode))
    .limit(1);
  return first?.id ?? null;
}

type InvoiceRow = typeof invoices.$inferSelect;
type Read = InvoiceRead;
type Fields = Omit<InvoiceRow, "id" | "companyId" | "extBooksId">;

/** What Mercury says of the invoice, in the books' columns (remaining and status are the books' own, set later). */
function mercuryFields(ctx: Ctx, inv: ArInvoice, read: Read): Omit<Fields, "remainingCents" | "status"> {
  return {
    referenceNumber: inv.invoiceNumber,
    customerId: ctx.customerIds.get(inv.customerId) ?? null,
    effectiveDate: inv.invoiceDate.slice(0, 10),
    dueDate: inv.dueDate.slice(0, 10),
    grossCents: toCents(inv.amount),
    extArId: inv.id,
    arStatus: inv.status,
    arPayments: read.payments,
    arUpdatedAt: new Date(inv.updatedAt),
  };
}

/** Cents as strings, the timestamp as ISO text, payments in one key order: for audit rows and comparing. */
function viewOf(f: Partial<Fields>) {
  return {
    ...f,
    grossCents: f.grossCents?.toString(),
    remainingCents: f.remainingCents?.toString(),
    arPayments: f.arPayments?.map((p) => ({
      id: p.id,
      amountCents: p.amountCents,
      appliedDate: p.appliedDate,
      type: p.type,
      transactionId: p.transactionId,
    })),
    arUpdatedAt: f.arUpdatedAt?.toISOString(),
  };
}

type ArFields = Pick<Fields, "extArId" | "arStatus" | "arPayments" | "arUpdatedAt">;

/** The Mercury columns: all an exported (adopted) invoice takes from the sync. */
const arOf = (f: ArFields): ArFields => ({
  extArId: f.extArId,
  arStatus: f.arStatus,
  arPayments: f.arPayments,
  arUpdatedAt: f.arUpdatedAt,
});

/** Every synced column of an invoice the sync created. */
const allOf = (f: Fields): Fields => ({
  referenceNumber: f.referenceNumber,
  customerId: f.customerId,
  effectiveDate: f.effectiveDate,
  dueDate: f.dueDate,
  status: f.status,
  grossCents: f.grossCents,
  remainingCents: f.remainingCents,
  ...arOf(f),
});

/** An exported invoice not yet adopted carries this number (with another amount, or it would have been adopted). */
const hasNumberConflict = (rows: InvoiceRow[], inv: ArInvoice) =>
  rows.some((r) => r.extArId === null && r.extBooksId !== null && r.referenceNumber === inv.invoiceNumber);

async function upsertInvoice(ctx: Ctx, rows: InvoiceRow[], inv: ArInvoice, read: Read): Promise<void> {
  const fields = mercuryFields(ctx, inv, read);
  const mine = rows.find((r) => r.extArId === inv.id);
  const exported = rows.find(
    (r) =>
      r.extArId === null &&
      r.extBooksId !== null &&
      r.referenceNumber === inv.invoiceNumber &&
      r.grossCents === fields.grossCents,
  );
  const target = mine ?? exported;
  // Review Focus 5: an exported number with another amount is never copied (it could take a second payment).
  if (!target && hasNumberConflict(rows, inv)) {
    ctx.counts.invoices.skipped.push({ invoiceNumber: inv.invoiceNumber, reason: "numberConflict" });
    return;
  }
  if (!target) return createInvoice(ctx, rows, fields, read);
  // An exported invoice (adopted now or before) keeps its own lines, remaining and status (ruling G2).
  if (target.extBooksId !== null) {
    const changed = await updateIfChanged(ctx, target, arOf, arOf(fields));
    if (!mine) ctx.counts.invoices.adopted++;
    else ctx.counts.invoices[changed ? "updated" : "unchanged"]++;
    return;
  }
  const own = { ...fields, ...(await booksFigures(ctx.tx, target.id, fields.grossCents, inv.status)) };
  const lines = await replaceLinesIfChanged(ctx, target.id, linesOf(ctx, fields.grossCents, read));
  const changed = await updateIfChanged(ctx, target, allOf, allOf(own), lines);
  ctx.counts.invoices[changed ? "updated" : "unchanged"]++;
}

interface LinesChange {
  before: ReturnType<typeof lineView>[];
  after: ReturnType<typeof lineView>[];
}

/** Updates and audits the row when `next` differs from it or its lines changed; returns whether anything changed. */
async function updateIfChanged<T extends Partial<Fields>>(
  ctx: Ctx,
  row: InvoiceRow,
  columns: (f: InvoiceRow) => T,
  next: T,
  lines: LinesChange | null = null,
): Promise<boolean> {
  const before = viewOf(columns(row));
  const after = viewOf(next);
  const fieldsChanged = JSON.stringify(before) !== JSON.stringify(after);
  if (!fieldsChanged && !lines) return false;
  if (fieldsChanged) await ctx.tx.update(invoices).set(next).where(eq(invoices.id, row.id));
  await writeAudit(ctx.tx, ctx.companyId, {
    actor: ctx.actor,
    action: "invoice.sync",
    entityType: "invoice",
    entityId: row.id,
    before: lines ? { ...before, lines: lines.before } : before,
    after: lines ? { ...after, lines: lines.after } : after,
  });
  Object.assign(row, next);
  return true;
}

/**
 * `remaining = gross − the books' own applications`, `paid` at 0, else `open`; a Mercury-cancelled invoice owes
 * nothing (`cancelled`, remaining 0).
 */
async function booksFigures(tx: Tx, invoiceId: string | null, gross: Cents, arStatus: string) {
  const [applied] = invoiceId
    ? await tx
        .select({ cents: sql<string>`coalesce(sum(${paymentApplications.matchedCents}), 0)::text` })
        .from(paymentApplications)
        .where(eq(paymentApplications.invoiceId, invoiceId))
    : [];
  if (arStatus === "Cancelled") return { remainingCents: 0n, status: "cancelled" };
  const remainingCents = gross - BigInt(applied?.cents ?? "0");
  return { remainingCents, status: remainingCents <= 0n ? "paid" : "open" };
}

interface LineInput {
  ledgerId: string | null;
  description: string;
  amountCents: Cents;
}

/** Mercury's line items (`quantity × unitPrice`), plus one "Sales tax" line (no ledger) for the rest of the amount. */
function linesOf(ctx: Ctx, gross: Cents, read: Read): LineInput[] {
  const lines = read.lines.map((l) => ({
    ledgerId: ctx.revenueLedgerId,
    description: l.name,
    amountCents: lineCents(l.quantity, l.unitPrice),
  }));
  const tax = gross - lines.reduce((sum, l) => sum + l.amountCents, 0n);
  if (tax !== 0n) lines.push({ ledgerId: null, description: "Sales tax", amountCents: tax });
  return lines;
}

async function createInvoice(ctx: Ctx, rows: InvoiceRow[], fields: ReturnType<typeof mercuryFields>, read: Read) {
  const { tx, companyId } = ctx;
  const id = crypto.randomUUID();
  const own = { ...fields, ...(await booksFigures(tx, null, fields.grossCents, fields.arStatus ?? "")) };
  const [row] = await tx
    .insert(invoices)
    .values({ id, companyId, ...own })
    .returning();
  if (row) rows.push(row);
  const lines = linesOf(ctx, fields.grossCents, read);
  if (lines.length > 0) {
    await tx.insert(invoiceLines).values(inInvoiceOrder(lines).map((l) => ({ companyId, invoiceId: id, ...l })));
  }
  await writeAudit(tx, companyId, {
    actor: ctx.actor,
    action: "invoice.sync",
    entityType: "invoice",
    entityId: id,
    after: { ...viewOf(own), lines: lines.map(lineView) },
  });
  ctx.counts.invoices.created++;
}

const lineView = (l: { description: string | null; amountCents: Cents }) => ({
  description: l.description,
  amountCents: l.amountCents.toString(),
});

const lineKey = (ls: { description: string | null; amountCents: Cents }[]) =>
  JSON.stringify(ls.map((l) => `${l.description}|${l.amountCents}`).sort());

/**
 * Updates a synced invoice's lines in place when Mercury's descriptions or amounts changed, and returns the change
 * for the invoice's audit row (null when nothing changed). A line keeps its id and its ledger (the owner's pick for
 * the "Sales tax" line included) when Mercury still has a line of that description; only lines Mercury dropped go.
 */
async function replaceLinesIfChanged(ctx: Ctx, invoiceId: string, next: LineInput[]): Promise<LinesChange | null> {
  const { tx, companyId } = ctx;
  const current = await tx
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(asc(invoiceLines.sortOrder), asc(invoiceLines.id));
  if (lineKey(current) === lineKey(next)) return null;
  const free = [...current];
  const paired = next.map((l) => {
    const at = free.findIndex((c) => c.description === l.description);
    const [kept] = at >= 0 ? free.splice(at, 1) : [];
    return { ...l, keptId: kept?.id ?? null, ledgerId: kept?.ledgerId ?? l.ledgerId };
  });
  for (const { keptId, ...l } of inInvoiceOrder(paired)) {
    if (keptId === null) await tx.insert(invoiceLines).values({ companyId, invoiceId, ...l });
    else await tx.update(invoiceLines).set(l).where(eq(invoiceLines.id, keptId));
  }
  const dropped = free.map((l) => l.id);
  if (dropped.length > 0) await tx.delete(invoiceLines).where(inArray(invoiceLines.id, dropped));
  return { before: current.map(lineView), after: next.map(lineView) };
}
