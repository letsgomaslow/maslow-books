// Receipt links from Mercury (Task 17): a read, never stored or audited. Each `url` is a time-limited file link (not
// a token or key) that goes only to the owner's local browser; it is never logged, stored, audited or put in an error.
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { bankTransactions, journalEntries, journalLines } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";

export interface MercuryAttachment {
  /** Our `bank_transactions.id` (the bank line the file belongs to), never Mercury's id. */
  bankTransactionId: string;
  fileName: string;
  kind: "receipt" | "checkImage" | "other";
  url: string;
}

export type MercuryAttachmentsResult =
  | { status: "ok"; items: MercuryAttachment[] }
  | { status: "notConnected" | "notMercury" };

/** `GET /transaction/{id}` (docs.mercury.com/reference/gettransactionbyid): only what we read of it. */
interface MercuryTransactionAttachments {
  attachments?: unknown;
}

/** The entry's bank rows that carry a Mercury id, in line order, each Mercury id once. */
async function mercuryRowsOf(db: DbOrTx, companyId: string, entryId: string) {
  const [entry] = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
  if (!entry) throw new NotFoundError(`No entry ${entryId}`);
  const rows = await db
    .select({ id: bankTransactions.id, mercuryId: bankTransactions.extBankId })
    .from(journalLines)
    .innerJoin(bankTransactions, eq(bankTransactions.id, journalLines.bankTransactionId))
    .where(
      and(
        eq(journalLines.companyId, companyId),
        eq(journalLines.journalEntryId, entryId),
        eq(bankTransactions.companyId, companyId),
        isNotNull(bankTransactions.extBankId),
      ),
    )
    .orderBy(asc(journalLines.sortOrder), asc(journalLines.id));
  const byMercuryId = new Map<string, string>();
  for (const r of rows) if (r.mercuryId && !byMercuryId.has(r.mercuryId)) byMercuryId.set(r.mercuryId, r.id);
  return [...byMercuryId].map(([mercuryId, id]) => ({ mercuryId, id }));
}

const KINDS: Record<string, MercuryAttachment["kind"]> = { receipt: "receipt", checkImage: "checkImage" };

/** Mercury's `attachments[]`, keeping only well-formed items with an https link (nothing else reaches an href). */
function toAttachments(bankTransactionId: string, raw: unknown): MercuryAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((a: unknown) => {
    if (typeof a !== "object" || a === null) return [];
    const { fileName, url, attachmentType } = a as Record<string, unknown>;
    if (typeof fileName !== "string" || typeof url !== "string" || !url.startsWith("https://")) return [];
    const kind = (typeof attachmentType === "string" && KINDS[attachmentType]) || "other";
    return [{ bankTransactionId, fileName, kind, url }];
  });
}

/**
 * One transaction's attachments; a 404 (Mercury no longer has it) is none. Any other failure is rethrown with a fixed
 * message: the client's own holds a short response body, which could echo a file link.
 */
async function attachmentsOf(client: MercuryClient, row: { mercuryId: string; id: string }) {
  const path = `/transaction/${encodeURIComponent(row.mercuryId)}`;
  try {
    return toAttachments(row.id, (await client.get<MercuryTransactionAttachments>(path)).attachments);
  } catch (e) {
    if (!(e instanceof MercuryApiError)) throw e;
    if (e.code === "NOT_FOUND") return [];
    throw new MercuryApiError(e.status, e.code, e.path, `GET ${e.path} -> ${e.status ?? "no answer"} ${e.code}`);
  }
}

/**
 * The files Mercury holds for an entry's bank lines: `notMercury` when none has a Mercury id (nothing is called),
 * `notConnected` when there is no client. One call per Mercury id, one after another (no burst).
 */
export async function mercuryAttachments(
  db: DbOrTx,
  client: MercuryClient | null,
  companyId: string,
  entryId: string,
): Promise<MercuryAttachmentsResult> {
  const rows = await mercuryRowsOf(db, companyId, entryId);
  if (rows.length === 0) return { status: "notMercury" };
  if (!client) return { status: "notConnected" };
  const items: MercuryAttachment[] = [];
  for (const row of rows) items.push(...(await attachmentsOf(client, row)));
  return { status: "ok", items };
}
