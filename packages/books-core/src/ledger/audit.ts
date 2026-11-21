import type { BooksDb } from "../db/client.ts";
import { auditLog } from "../db/schema.ts";

/** A Drizzle transaction handle, as passed to `db.transaction` callbacks. */
export type Tx = Parameters<Parameters<BooksDb["transaction"]>[0]>[0];

/** The database, or an open transaction (services then run inside it as a savepoint). */
export type DbOrTx = BooksDb | Tx;

export interface AuditInput {
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

/** Append an audit row; call inside the same transaction as the change it records. */
export async function writeAudit(tx: Tx, companyId: string, input: AuditInput): Promise<void> {
  await tx.insert(auditLog).values({
    companyId,
    actor: input.actor,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
  });
}
