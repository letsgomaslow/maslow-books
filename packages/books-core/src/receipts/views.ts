// Receipts as the inbox and the entry panel show them.
import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import type { ProviderId } from "../ai/types.ts";
import { files, ledgers, receipts } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { candidatesFor, type ReceiptMatch } from "./match.ts";

export type ReceiptStatus = "extracting" | "needsReview" | "matched" | "dismissed";

/** Who read the receipt, and when; `label` names the provider as the owner saw it then. */
export interface Extraction {
  by: "ai" | "user";
  providerId: ProviderId | null;
  at: string;
  label: string | null;
}

export interface ReceiptLineItem {
  description: string;
  amountCents: Cents;
}

export interface ReceiptView {
  id: string;
  fileId: string;
  fileName: string;
  mediaType: string;
  status: ReceiptStatus;
  merchant: string | null;
  date: string | null;
  totalCents: Cents | null;
  taxCents: Cents | null;
  lineItems: ReceiptLineItem[];
  suggestedLedger: { id: string; name: string } | null;
  /** The bank line as stored (negative: money out). */
  matchedEntry: { id: string; date: string; description: string; amountCents: Cents } | null;
  /** Only while the receipt needs a match: the best five, best first. */
  candidates: ReceiptMatch[];
  extractedBy: "ai" | "user" | null;
  providerLabel: string | null;
  /** Why nothing was read (no provider is on, or the run failed): fixed text, never the provider's own. */
  extractionMessage: string | null;
}

/** `uploadReceipt`: the receipt, and whether these bytes had been uploaded before. */
export type ReceiptUpload = ReceiptView & { duplicate: boolean };

export type ReceiptErrorCode =
  | "RECEIPT_INVALID"
  | "RECEIPT_ATTACHED"
  | "RECEIPT_NOT_MATCHED"
  | "NO_SUGGESTION"
  | "ENTRY_IS_SPLIT"
  | "UNSUPPORTED_FILE";

/** A receipt request the books refuse (HTTP 409/422/415 by code). */
export class ReceiptError extends Error {
  readonly code: ReceiptErrorCode;
  constructor(code: ReceiptErrorCode, message: string) {
    super(message);
    this.name = "ReceiptError";
    this.code = code;
  }
}

export type ReceiptRow = typeof receipts.$inferSelect;

export async function loadReceiptRow(db: DbOrTx, companyId: string, id: string): Promise<ReceiptRow> {
  const [row] = await db
    .select()
    .from(receipts)
    .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)));
  if (!row) throw new NotFoundError(`Receipt ${id} not found`);
  return row;
}

type StoredLineItem = { description: string; amountCents: string };

/** The entry a receipt is matched to: its date, bank description and bank amount. */
async function entrySummary(db: DbOrTx, companyId: string, entryId: string): Promise<ReceiptView["matchedEntry"]> {
  const res = await db.execute<{ id: string; date: string; description: string; amount_cents: string }>(sql`
    select e.id, e.entry_date::text as date, coalesce(min(bt.description), e.description, '') as description,
      coalesce(sum(${bookedCentsSql(sql.raw("bt"))}), 0)::text as amount_cents
    from journal_entries e
      left join journal_lines l on l.journal_entry_id = e.id and l.bank_transaction_id is not null
      left join bank_transactions bt on bt.id = l.bank_transaction_id
    where e.company_id = ${companyId} and e.id = ${entryId}
    group by e.id`);
  const r = res.rows[0];
  return r ? { id: r.id, date: r.date, description: r.description, amountCents: BigInt(r.amount_cents) } : null;
}

type Joined = { r: ReceiptRow; fileName: string; mediaType: string; ledgerName: string | null };

async function toView(db: DbOrTx, companyId: string, j: Joined): Promise<ReceiptView> {
  const { r } = j;
  const extraction = r.extraction as Extraction | null;
  const facts = { id: r.id, merchant: r.merchant, date: r.receiptDate, totalCents: r.totalCents };
  return {
    id: r.id,
    fileId: r.fileId,
    fileName: j.fileName,
    mediaType: j.mediaType,
    status: r.status,
    merchant: r.merchant,
    date: r.receiptDate,
    totalCents: r.totalCents,
    taxCents: r.taxCents,
    lineItems: (r.lineItems as StoredLineItem[]).map((i) => ({ ...i, amountCents: BigInt(i.amountCents) })),
    suggestedLedger: r.suggestedLedgerId && j.ledgerName ? { id: r.suggestedLedgerId, name: j.ledgerName } : null,
    matchedEntry: r.matchedEntryId ? await entrySummary(db, companyId, r.matchedEntryId) : null,
    candidates: r.status === "needsReview" ? await candidatesFor(db, companyId, facts) : [],
    extractedBy: extraction?.by ?? null,
    providerLabel: extraction?.label ?? null,
    extractionMessage: r.extractionMessage,
  };
}

async function viewsWhere(db: DbOrTx, companyId: string, where: SQL | undefined): Promise<ReceiptView[]> {
  const rows = await db
    .select({ r: receipts, fileName: files.fileName, mediaType: files.mediaType, ledgerName: ledgers.name })
    .from(receipts)
    .innerJoin(files, eq(files.id, receipts.fileId))
    .leftJoin(ledgers, eq(ledgers.id, receipts.suggestedLedgerId))
    .where(and(eq(receipts.companyId, companyId), where))
    .orderBy(desc(receipts.createdAt), desc(receipts.id));
  const out: ReceiptView[] = [];
  for (const row of rows) out.push(await toView(db, companyId, row));
  return out;
}

/** One receipt (NOT_FOUND for an unknown id or another company's). */
export async function getReceipt(db: DbOrTx, companyId: string, id: string): Promise<ReceiptView> {
  const [view] = await viewsWhere(db, companyId, eq(receipts.id, id));
  if (!view) throw new NotFoundError(`Receipt ${id} not found`);
  return view;
}

/** The company's receipts, newest first; `status` narrows them (the inbox is `needsReview`). */
export async function listReceipts(
  db: DbOrTx,
  companyId: string,
  filter: { status?: ReceiptStatus },
): Promise<ReceiptView[]> {
  return viewsWhere(db, companyId, filter.status ? eq(receipts.status, filter.status) : undefined);
}

/** Line items as stored (cents as integer strings). */
export const storedLineItems = (items: readonly ReceiptLineItem[]): StoredLineItem[] =>
  items.map((i) => ({ description: i.description, amountCents: i.amountCents.toString() }));
