import type { BooksDb } from "../db/client.ts";
import { auditLog } from "../db/schema.ts";
import type { Role } from "../members/roles.ts";

/** A Drizzle transaction handle, as passed to `db.transaction` callbacks. */
export type Tx = Parameters<Parameters<BooksDb["transaction"]>[0]>[0];

/** The database, or an open transaction (services then run inside it as a savepoint). */
export type DbOrTx = BooksDb | Tx;

/**
 * An actor that carries the role they acted with: `user_abc#accountant`. Core's functions pass it on as their `actor`,
 * and only what stores it takes it apart: `writeAudit`, and `actorId` for any other column.
 */
export const withRole = (userId: string, role: Role): string => `${userId}#${role}`;

/** Who the actor is, without a role: the part before `#`, or all of a plain one (`local-user`, `mercury-sync`). */
export const actorId = (actor: string): string => actor.split("#", 1)[0] ?? actor;

const actorRole = (actor: string): string | null => actor.slice(actorId(actor).length + 1) || null;

export interface AuditInput {
  /** A plain name, or one with a role (`withRole`). */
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
    actor: actorId(input.actor),
    actorRole: actorRole(input.actor),
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
  });
}
