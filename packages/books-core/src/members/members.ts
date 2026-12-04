// Who belongs to a business. Access comes only from an active row: bound to a user and not revoked (`activeMember`). An
// invite becomes one only in `bindInBusiness`, and a revoked row never comes back. Every write locks the business first,
// and nothing here calls the network: the caller sends the invitation after the row is stored.
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companyMembers } from "../db/schema.ts";
import { actorId, type DbOrTx, type Tx, withRole, writeAudit } from "../ledger/audit.ts";
import { lockCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { normalizeEmail, normalizeEmails } from "./email.ts";
import type { Role } from "./roles.ts";

const INVITE_DAYS = 30;
/** Who revokes an invite that binding finds spare or out of date. */
const SYSTEM = "system";

export type MemberErrorCode =
  /** The address has a waiting invite, or the person has joined. */
  | "ALREADY_MEMBER"
  /** The business would be left without an owner who has joined. */
  | "LAST_OWNER"
  /** No such person in this business, or they were removed. */
  | "NOT_FOUND";

const MESSAGES: Record<MemberErrorCode, string> = {
  ALREADY_MEMBER: "That person is already in this business, or has an invitation waiting.",
  LAST_OWNER: "A business needs an owner. Make someone else an owner first.",
  NOT_FOUND: "That person isn't in this business.",
};

/** A change to the people in a business that is refused (HTTP 409, or 404 for NOT_FOUND). */
export class MemberError extends Error {
  readonly code: MemberErrorCode;
  constructor(code: MemberErrorCode, message = MESSAGES[code]) {
    super(message);
    this.name = "MemberError";
    this.code = code;
  }
}

export interface MemberView {
  id: string;
  email: string;
  displayName: string | null;
  role: Role;
  /** `expired`: an invite nobody accepted in time. Only `active` gives access. */
  status: "invited" | "expired" | "active" | "revoked";
  userId: string | null;
  invitedAt: Date;
  joinedAt: Date | null;
  revokedAt: Date | null;
  inviteSentAt: Date | null;
}

const VIEW = {
  id: companyMembers.id,
  email: companyMembers.email,
  displayName: companyMembers.displayName,
  role: companyMembers.role,
  status: sql<MemberView["status"]>`case
    when ${companyMembers.revokedAt} is not null then 'revoked'
    when ${companyMembers.clerkUserId} is not null then 'active'
    when ${companyMembers.inviteExpiresAt} > clock_timestamp() then 'invited'
    else 'expired' end`,
  userId: companyMembers.clerkUserId,
  invitedAt: companyMembers.invitedAt,
  joinedAt: companyMembers.joinedAt,
  revokedAt: companyMembers.revokedAt,
  inviteSentAt: companyMembers.inviteSentAt,
};

const notRevoked = isNull(companyMembers.revokedAt);
/** An invite that may still bind: the same rows as status `invited`. */
const isOpen = and(
  notRevoked,
  isNull(companyMembers.clerkUserId),
  gt(companyMembers.inviteExpiresAt, sql`clock_timestamp()`),
);

const inBusiness = (companyId: string, where: SQL | undefined) => and(eq(companyMembers.companyId, companyId), where);

/** The person's active row in the business, or null. This, and nothing else, gives access. */
export async function activeMember(
  db: DbOrTx,
  companyId: string,
  userId: string,
): Promise<{ id: string; role: Role } | null> {
  const [row] = await db
    .select({ id: companyMembers.id, role: companyMembers.role })
    .from(companyMembers)
    .where(inBusiness(companyId, and(eq(companyMembers.clerkUserId, userId), notRevoked)));
  return row ?? null;
}

/** Everyone who is or was in the business, revoked ones included (History needs their names), in invite order. */
export async function listMembers(db: DbOrTx, companyId: string): Promise<MemberView[]> {
  return db
    .select(VIEW)
    .from(companyMembers)
    .where(eq(companyMembers.companyId, companyId))
    .orderBy(asc(companyMembers.invitedAt), asc(companyMembers.id));
}

/** Whether any business has an invite that could still bind. */
export async function hasOpenInvites(db: DbOrTx): Promise<boolean> {
  const rows = await db.select({ id: companyMembers.id }).from(companyMembers).where(isOpen).limit(1);
  return rows.length > 0;
}

/**
 * The time to write on this business's member rows, read after the lock: never `now()`, which is when the transaction
 * began, so a removal that waited would look older than an invite it came after. Always later than every time already
 * there, even if the clock isn't, and in whole milliseconds, so a `Date` holds it exactly.
 */
async function nextMoment(tx: Tx, companyId: string): Promise<Date> {
  const { invitedAt, joinedAt, revokedAt } = companyMembers;
  const last = sql`greatest(max(${invitedAt}), max(${joinedAt}), max(${revokedAt}))`;
  const next = sql`date_trunc('milliseconds', greatest(clock_timestamp(), ${last} + interval '1 millisecond'))`;
  const [row] = await tx
    .select({ at: next.mapWith(invitedAt) })
    .from(companyMembers)
    .where(eq(companyMembers.companyId, companyId));
  if (!row) throw new Error("The database gave no time");
  return row.at;
}

async function viewOf(tx: Tx, companyId: string, memberId: string): Promise<MemberView> {
  const [row] = await tx
    .select(VIEW)
    .from(companyMembers)
    .where(inBusiness(companyId, eq(companyMembers.id, memberId)));
  if (!row) throw new MemberError("NOT_FOUND");
  return row;
}

/** The member, to change: NOT_FOUND for a revoked one too, so nothing brings a row back. */
async function currentMember(tx: Tx, companyId: string, memberId: string): Promise<MemberView> {
  const member = await viewOf(tx, companyId, memberId);
  if (member.status === "revoked") throw new MemberError("NOT_FOUND");
  return member;
}

type Changes = Partial<typeof companyMembers.$inferInsert>;

const update = (tx: Tx, companyId: string, memberId: string, changes: Changes) =>
  tx
    .update(companyMembers)
    .set(changes)
    .where(inBusiness(companyId, eq(companyMembers.id, memberId)));

async function audit(
  tx: Tx,
  companyId: string,
  memberId: string,
  entry: { actor: string; action: `member.${string}`; before?: unknown; after?: unknown },
): Promise<void> {
  await writeAudit(tx, companyId, { ...entry, entityType: "member", entityId: memberId });
}

/** Marks the row revoked; audited `member.revoke`. */
async function revoke(tx: Tx, companyId: string, member: MemberView, at: Date, actor: string): Promise<void> {
  await update(tx, companyId, member.id, { revokedAt: at, revokedBy: actorId(actor) });
  const before = { email: member.email, role: member.role, status: member.status };
  await audit(tx, companyId, member.id, { actor, action: "member.revoke", before });
}

const expiryOf = (invitedAt: Date): Date => new Date(invitedAt.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000);

/**
 * Invite `email` as `role`, for 30 days; audited `member.invite`. ALREADY_MEMBER when the address has a waiting invite
 * or has joined. One that expired is revoked first, as the unique index doesn't know about expiry.
 */
export async function inviteMember(
  db: BooksDb,
  companyId: string,
  input: { email: string; role: Role; displayName?: string | null },
  actor: string,
): Promise<MemberView> {
  const { role, displayName = null } = input;
  const email = normalizeEmail(input.email);
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    const [known] = await tx
      .select(VIEW)
      .from(companyMembers)
      .where(inBusiness(companyId, and(eq(companyMembers.email, email), notRevoked)));
    if (known && known.status !== "expired") throw new MemberError("ALREADY_MEMBER");
    if (known) await revoke(tx, companyId, known, await nextMoment(tx, companyId), actor);
    const id = crypto.randomUUID();
    const invitedAt = await nextMoment(tx, companyId);
    const invite = { invitedBy: actorId(actor), invitedAt, inviteExpiresAt: expiryOf(invitedAt) };
    await tx.insert(companyMembers).values({ id, companyId, email, role, displayName, ...invite });
    await audit(tx, companyId, id, { actor, action: "member.invite", after: { email, role } });
    return viewOf(tx, companyId, id);
  });
}

/**
 * Invite again on the same row, expired or not: 30 days from now, and not sent yet. Audited `member.invite`.
 * ALREADY_MEMBER once they joined.
 */
export async function renewInvite(
  db: BooksDb,
  companyId: string,
  memberId: string,
  actor: string,
): Promise<MemberView> {
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    const { status, email, role } = await currentMember(tx, companyId, memberId);
    if (status === "active") throw new MemberError("ALREADY_MEMBER");
    const invitedAt = await nextMoment(tx, companyId);
    await update(tx, companyId, memberId, { invitedAt, inviteExpiresAt: expiryOf(invitedAt), inviteSentAt: null });
    await audit(tx, companyId, memberId, { actor, action: "member.invite", after: { email, role, renewed: true } });
    return viewOf(tx, companyId, memberId);
  });
}

/**
 * Records that the invitation went out, and Clerk's id for it. On any row of the business, as the person may have joined
 * or been removed while it was being sent; it changes nothing about their access, so it isn't audited.
 */
export async function markInviteSent(
  db: BooksDb,
  companyId: string,
  memberId: string,
  clerkInvitationId: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    await viewOf(tx, companyId, memberId);
    await update(tx, companyId, memberId, { inviteSentAt: new Date(), clerkInvitationId });
  });
}

/** Clerk's id for the invitation that last went out, to withdraw it; null when none did. For a revoked row too. */
export async function invitationIdOf(db: DbOrTx, companyId: string, memberId: string): Promise<string | null> {
  const [row] = await db
    .select({ invitationId: companyMembers.clerkInvitationId })
    .from(companyMembers)
    .where(inBusiness(companyId, eq(companyMembers.id, memberId)));
  return row?.invitationId ?? null;
}

/** LAST_OWNER when `member` is the only owner who has joined: one who was only invited doesn't count. */
async function assertNotLastOwner(tx: Tx, companyId: string, member: MemberView): Promise<void> {
  if (member.role !== "owner" || member.status !== "active") return;
  const others = and(
    eq(companyMembers.role, "owner"),
    isNotNull(companyMembers.clerkUserId),
    notRevoked,
    ne(companyMembers.id, member.id),
  );
  if ((await tx.$count(companyMembers, inBusiness(companyId, others))) === 0) throw new MemberError("LAST_OWNER");
}

/** Change what the person may do, joined or only invited; audited `member.role`. LAST_OWNER. */
export async function changeRole(
  db: BooksDb,
  companyId: string,
  memberId: string,
  role: Role,
  actor: string,
): Promise<MemberView> {
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    const member = await currentMember(tx, companyId, memberId);
    if (member.role === role) return member;
    await assertNotLastOwner(tx, companyId, member);
    await update(tx, companyId, memberId, { role });
    const change = { before: { role: member.role }, after: { role } };
    await audit(tx, companyId, memberId, { actor, action: "member.role", ...change });
    return { ...member, role };
  });
}

/** Remove the person, or withdraw their invite, for good; audited `member.revoke`. LAST_OWNER. */
export async function revokeMember(
  db: BooksDb,
  companyId: string,
  memberId: string,
  actor: string,
): Promise<MemberView> {
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    const member = await currentMember(tx, companyId, memberId);
    await assertNotLastOwner(tx, companyId, member);
    await revoke(tx, companyId, member, await nextMoment(tx, companyId), actor);
    return viewOf(tx, companyId, memberId);
  });
}

/**
 * Gives a signed-in person the rows their waiting invites promised, in every business; returns how many. The addresses
 * must be verified. Each business is its own transaction, as one locks at most one business, and one that fails doesn't
 * stop the rest: one that is gone counts as nothing bound, and the first other failure is thrown at the end.
 */
export async function bindInvites(
  db: BooksDb,
  who: { userId: string; verifiedEmails: string[]; displayName: string | null },
): Promise<number> {
  const { userId, displayName } = who;
  const emails = normalizeEmails(who.verifiedEmails);
  if (emails.length === 0) return 0;
  const waiting = await db
    .selectDistinct({ companyId: companyMembers.companyId })
    .from(companyMembers)
    .where(and(isOpen, inArray(companyMembers.email, emails)))
    .orderBy(companyMembers.companyId);
  let bound = 0;
  const failures: unknown[] = [];
  for (const { companyId } of waiting) {
    try {
      if (await bindInBusiness(db, companyId, { userId, emails, displayName })) bound += 1;
    } catch (e) {
      if (!(e instanceof NotFoundError)) failures.push(e);
    }
  }
  if (failures.length > 0) throw failures[0];
  return bound;
}

/**
 * The person's invites made up to this time no longer bind; null when none are shut out. A removal shuts out every
 * invite from before it. An invite that was revoked before anyone joined through it shuts out only itself and older
 * ones, so withdrawing one leaves the newer one that replaced it. A row is theirs by its user or by its address, so a
 * new account with the same address doesn't start afresh.
 */
async function inviteCutoff(tx: Tx, companyId: string, userId: string, emails: string[]): Promise<Date | null> {
  const { clerkUserId, email, invitedAt, revokedAt } = companyMembers;
  const theirs = or(eq(clerkUserId, userId), inArray(email, emails));
  const cutoff = sql`case when ${clerkUserId} is not null then ${revokedAt} else ${invitedAt} end`;
  const [row] = await tx
    .select({ at: cutoff.mapWith(invitedAt) })
    .from(companyMembers)
    .where(inBusiness(companyId, and(theirs, isNotNull(revokedAt))))
    .orderBy(desc(cutoff))
    .limit(1);
  return row?.at ?? null;
}

/**
 * Binds at most one of the person's open invites in this business: the newest, or only `memberId` when given. `emails`
 * must be verified. It revokes, as `system`: their other open invites once they are in; every open one when they were in
 * already (their role stays); and any from before they were last removed, or older than an invite of theirs that was
 * withdrawn (`inviteCutoff`). Audited `member.join` and `member.revoke`.
 */
export async function bindInBusiness(
  db: BooksDb,
  companyId: string,
  who: { userId: string; emails: string[]; displayName: string | null; memberId?: string },
): Promise<boolean> {
  const { userId, memberId } = who;
  const emails = normalizeEmails(who.emails);
  if (userId === "" || emails.length === 0) return false;
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId);
    const open = await tx
      .select(VIEW)
      .from(companyMembers)
      .where(inBusiness(companyId, and(isOpen, inArray(companyMembers.email, emails))))
      .orderBy(desc(companyMembers.invitedAt), desc(companyMembers.id));
    if (open.length === 0) return false;
    const cutoff = await inviteCutoff(tx, companyId, userId, emails);
    const isStale = (invite: MemberView) => cutoff !== null && invite.invitedAt <= cutoff;
    const already = await activeMember(tx, companyId, userId);
    const chosen = already ? undefined : open.find((i) => !isStale(i) && (memberId === undefined || i.id === memberId));
    const isIn = already !== null || chosen !== undefined;
    const at = await nextMoment(tx, companyId);
    for (const invite of open) {
      if (invite !== chosen && (isIn || isStale(invite))) await revoke(tx, companyId, invite, at, SYSTEM);
    }
    if (!chosen) return false;
    const { id, role, email } = chosen;
    const displayName = who.displayName ?? chosen.displayName;
    await update(tx, companyId, id, { clerkUserId: userId, displayName, joinedAt: at });
    await audit(tx, companyId, id, { actor: withRole(userId, role), action: "member.join", after: { email, role } });
    return true;
  });
}
