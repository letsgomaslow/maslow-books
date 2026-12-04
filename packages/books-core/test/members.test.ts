import { and, asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  approvedCreators,
  auditLog,
  companyMembers,
  journalEntries,
  reconciliations,
  shadowDecisions,
} from "../src/db/schema.ts";
import {
  activeMember,
  actorId,
  approveCreator,
  bindInBusiness,
  bindInvites,
  changeRole,
  createCompany,
  hasOpenInvites,
  invitationIdOf,
  inviteMember,
  isApprovedCreator,
  keepOurs,
  listCompaniesFor,
  listMembers,
  markInviteSent,
  markReconciled,
  postBatch,
  type Role,
  recategorizeEntry,
  renewInvite,
  revokeMember,
  setTypedStatementBalance,
  withRole,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { row, starterBooks } from "./import-helpers.ts";

const OWNER = withRole("user_owner", "owner");
const DAY_MS = 24 * 60 * 60 * 1000;

let db: BooksDb;
let companyId: string;

const newBusiness = async (name: string, userId = "user_owner") => {
  const owner = { userId, email: `${userId}@example.com`, displayName: "Olive Owner" };
  return (await createCompany(db, { name, booksStartDate: "2026-01-01", owner }, withRole(userId, "owner"))).id;
};

beforeEach(async () => {
  db = await newTestDb();
  companyId = await newBusiness("Acme");
});

const invite = (email: string, role: Role = "viewer", to = companyId) => inviteMember(db, to, { email, role }, OWNER);

const pat = (...verifiedEmails: string[]) => ({ userId: "user_pat", verifiedEmails, displayName: "Pat Lee" });

const joins = async (userId: string, email: string, role: Role) => {
  const member = await invite(email, role);
  expect(await bindInvites(db, { userId, verifiedEmails: [email], displayName: null })).toBe(1);
  return member.id;
};

const member = async (id: string, of = companyId) => (await listMembers(db, of)).find((m) => m.id === id);
const ownerId = async () => (await listMembers(db, companyId)).find((m) => m.userId === "user_owner")?.id ?? "";

const expire = (id: string) =>
  db.update(companyMembers).set({ inviteExpiresAt: sql`now() - interval '1 second'` }).where(eq(companyMembers.id, id));

const auditOf = (action: string) =>
  db
    .select({ actor: auditLog.actor, role: auditLog.actorRole, entityId: auditLog.entityId, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, action)))
    .orderBy(asc(auditLog.id));

describe("an invite", () => {
  it("to Pat@Example.com binds to a user whose verified email is pat@example.com, once", async () => {
    const invited = await invite("  Pat@Example.com ", "bookkeeper");
    expect(invited).toMatchObject({ email: "pat@example.com", role: "bookkeeper", status: "invited", userId: null });
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();

    expect(await bindInvites(db, pat("pat@example.com"))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: invited.id, role: "bookkeeper" });
    expect(await member(invited.id)).toMatchObject({ status: "active", userId: "user_pat", displayName: "Pat Lee" });
    expect((await member(invited.id))?.joinedAt).toBeInstanceOf(Date);

    expect(await bindInvites(db, pat("PAT@example.com"))).toBe(0);
    expect(await listMembers(db, companyId)).toHaveLength(2);
  });

  it("expires after 30 days", async () => {
    const { id } = await invite("pat@example.com");
    const [stored] = await db.select().from(companyMembers).where(eq(companyMembers.id, id));
    expect(Number(stored?.inviteExpiresAt) - Number(stored?.invitedAt)).toBe(30 * DAY_MS);
  });

  it("binds to nobody without an identity or a verified email that matches exactly", async () => {
    await invite("kate@example.com", "owner");
    expect(await bindInvites(db, pat())).toBe(0);
    expect(await bindInvites(db, pat("", "pat@example.com"))).toBe(0);
    // U+212A, the Kelvin sign: `toLowerCase` would make it a plain k, and let another mailbox in.
    expect(await bindInvites(db, pat("Kate@example.com"))).toBe(0);
    expect(await bindInvites(db, { ...pat("kate@example.com"), userId: "" })).toBe(0);
    expect(await db.$count(companyMembers, sql`${companyMembers.clerkUserId} is not null`)).toBe(1);
  });

  it.each([
    ["expired", (id: string) => expire(id)],
    [
      "without an expiry",
      (id: string) => db.update(companyMembers).set({ inviteExpiresAt: null }).where(eq(companyMembers.id, id)),
    ],
    ["withdrawn", (id: string) => revokeMember(db, companyId, id, OWNER)],
  ])("%s doesn't bind; inviting that address again makes a new row", async (_name, end) => {
    const old = await invite("pat@example.com", "accountant");
    await end(old.id);
    expect(await hasOpenInvites(db)).toBe(false);
    expect(await bindInvites(db, pat("pat@example.com"))).toBe(0);
    expect(await bindInBusiness(db, companyId, { ...pat(), emails: ["pat@example.com"], memberId: old.id })).toBe(
      false,
    );
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();

    const again = await invite("pat@example.com", "viewer");
    expect(again.id).not.toBe(old.id);
    expect(await member(old.id)).toMatchObject({ status: "revoked", userId: null });
    expect(await hasOpenInvites(db)).toBe(true);
    expect(await bindInvites(db, pat("pat@example.com"))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: again.id, role: "viewer" });
  });

  it("twice for one address is ALREADY_MEMBER, whether they joined or not", async () => {
    await invite("pat@example.com");
    await expect(invite("PAT@example.com ")).rejects.toMatchObject({ name: "MemberError", code: "ALREADY_MEMBER" });
    await bindInvites(db, pat("pat@example.com"));
    await expect(invite("pat@example.com", "owner")).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
    expect(await activeMember(db, companyId, "user_pat")).toMatchObject({ role: "viewer" });
  });

  it("shows as expired, can be renewed, and then binds", async () => {
    const { id, invitedAt } = await invite("pat@example.com");
    await expire(id);
    expect(await member(id)).toMatchObject({ status: "expired" });
    const renewed = await renewInvite(db, companyId, id, OWNER);
    expect(renewed).toMatchObject({ id, status: "invited" });
    expect(Number(renewed.invitedAt)).toBeGreaterThan(Number(invitedAt));
    expect(await bindInvites(db, pat("pat@example.com"))).toBe(1);
  });

  it("can't be renewed once they joined, and a withdrawn one never comes back", async () => {
    const joined = await joins("user_pat", "pat@example.com", "viewer");
    await expect(renewInvite(db, companyId, joined, OWNER)).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
    await revokeMember(db, companyId, joined, OWNER);
    const gone = { name: "MemberError", code: "NOT_FOUND" };
    await expect(renewInvite(db, companyId, joined, OWNER)).rejects.toMatchObject(gone);
    await expect(changeRole(db, companyId, joined, "owner", OWNER)).rejects.toMatchObject(gone);
    await expect(revokeMember(db, companyId, joined, OWNER)).rejects.toMatchObject(gone);
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
  });

  it("records when it was sent and Clerk's id for it, and sending changes nothing else", async () => {
    const { id } = await invite("pat@example.com");
    expect((await member(id))?.inviteSentAt).toBeNull();
    await markInviteSent(db, companyId, id, "orginv_1");
    expect((await member(id))?.inviteSentAt).toBeInstanceOf(Date);
    const [stored] = await db.select().from(companyMembers).where(eq(companyMembers.id, id));
    expect(stored).toMatchObject({ clerkInvitationId: "orginv_1", clerkUserId: null, joinedAt: null });
    expect(await invitationIdOf(db, companyId, id)).toBe("orginv_1");
    expect(await invitationIdOf(db, await newBusiness("Other"), id)).toBeNull();
    // Renewed and not yet sent again.
    expect((await renewInvite(db, companyId, id, OWNER)).inviteSentAt).toBeNull();
    await revokeMember(db, companyId, id, OWNER);
    await markInviteSent(db, companyId, id, "orginv_2"); // withdrawn while it was being sent
    expect(await member(id)).toMatchObject({ status: "revoked" });
    expect(await invitationIdOf(db, companyId, id)).toBe("orginv_2"); // still there to withdraw
    expect(await invitationIdOf(db, companyId, (await invite("pat@example.com")).id)).toBeNull();
  });
});

describe("the last owner", () => {
  it("can't be removed or demoted; with two owners either can", async () => {
    const first = await ownerId();
    const refused = { name: "MemberError", code: "LAST_OWNER" };
    await expect(revokeMember(db, companyId, first, OWNER)).rejects.toMatchObject(refused);
    await expect(changeRole(db, companyId, first, "accountant", OWNER)).rejects.toMatchObject(refused);
    const second = await joins("user_pat", "pat@example.com", "owner");
    await changeRole(db, companyId, first, "accountant", OWNER);
    expect(await activeMember(db, companyId, "user_owner")).toMatchObject({ role: "accountant" });
    await expect(revokeMember(db, companyId, second, OWNER)).rejects.toMatchObject(refused);
    await changeRole(db, companyId, first, "owner", OWNER);
    await revokeMember(db, companyId, second, OWNER);
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
    // A removed owner doesn't count either.
    await expect(revokeMember(db, companyId, first, OWNER)).rejects.toMatchObject(refused);
  });

  it("isn't someone who was invited as an owner and hasn't joined, nor another business's owner", async () => {
    await newBusiness("Other", "user_other");
    const { id } = await invite("pat@example.com", "owner");
    await expect(revokeMember(db, companyId, await ownerId(), OWNER)).rejects.toMatchObject({ code: "LAST_OWNER" });
    await expect(changeRole(db, companyId, await ownerId(), "viewer", OWNER)).rejects.toMatchObject({
      code: "LAST_OWNER",
    });
    expect(await changeRole(db, companyId, id, "viewer", OWNER)).toMatchObject({ role: "viewer", status: "invited" });
    await revokeMember(db, companyId, id, OWNER);
  });

  it("keeping the owner's role as it is writes nothing", async () => {
    expect(await changeRole(db, companyId, await ownerId(), "owner", OWNER)).toMatchObject({ role: "owner" });
    expect(await auditOf("member.role")).toEqual([]);
  });
});

describe("one business", () => {
  it("activeMember is null for an unbound row, a revoked row and another business", async () => {
    const other = await newBusiness("Other", "user_other");
    const { id } = await invite("pat@example.com");
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
    await bindInvites(db, pat("pat@example.com"));
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id, role: "viewer" });
    expect(await activeMember(db, other, "user_pat")).toBeNull();
    await revokeMember(db, companyId, id, OWNER);
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
  });

  it("another business's member id is NOT_FOUND, and nothing changes", async () => {
    const other = await newBusiness("Other", "user_other");
    const { id } = await invite("pat@example.com", "viewer");
    const before = await listMembers(db, companyId);
    const refused = { name: "MemberError", code: "NOT_FOUND" };
    await expect(renewInvite(db, other, id, OWNER)).rejects.toMatchObject(refused);
    await expect(markInviteSent(db, other, id, "orginv_1")).rejects.toMatchObject(refused);
    await expect(changeRole(db, other, id, "owner", OWNER)).rejects.toMatchObject(refused);
    await expect(revokeMember(db, other, id, OWNER)).rejects.toMatchObject(refused);
    const who = { ...pat(), emails: ["pat@example.com"] };
    expect(await bindInBusiness(db, other, { ...who, memberId: id })).toBe(false);
    expect(await listMembers(db, companyId)).toEqual(before);
    expect(await listMembers(db, other)).toHaveLength(1);
  });

  it("lists only the caller's businesses, each with their role", async () => {
    const other = await newBusiness("Beta", "user_other");
    await newBusiness("Nobody's", "user_other");
    await invite("pat@example.com", "accountant");
    await invite("pat@example.com", "viewer", other);
    expect(await listCompaniesFor(db, "user_pat")).toEqual([]);
    expect(await bindInvites(db, pat("pat@example.com"))).toBe(2); // both businesses' invites bind
    const mine = await listCompaniesFor(db, "user_pat");
    expect(mine.map((c) => [c.name, c.role])).toEqual([
      ["Acme", "accountant"],
      ["Beta", "viewer"],
    ]);
    expect(mine[0]).toMatchObject({ id: companyId, kind: "working", isDemo: false, booksStartDate: "2026-01-01" });
    const left = (await listMembers(db, other)).find((m) => m.userId === "user_pat");
    await revokeMember(db, other, left?.id ?? "", OWNER);
    expect((await listCompaniesFor(db, "user_pat")).map((c) => c.name)).toEqual(["Acme"]);
  });

  it("starts with its owner, written with the business; without one it has nobody", async () => {
    expect(await listMembers(db, companyId)).toMatchObject([
      {
        userId: "user_owner",
        email: "user_owner@example.com",
        displayName: "Olive Owner",
        role: "owner",
        status: "active",
      },
    ]);
    const { id } = await createCompany(db, { name: "Local", booksStartDate: "2026-01-01" });
    expect(await listMembers(db, id)).toEqual([]);
  });

  it("the database refuses a role that isn't one, and a second active row for an address or a person", async () => {
    const base = { companyId, email: "x@example.com", role: "viewer" as const };
    await expect(db.insert(companyMembers).values({ ...base, role: sql`'admin'` })).rejects.toThrow();
    await expect(db.insert(companyMembers).values({ ...base, email: "user_owner@example.com" })).rejects.toThrow();
    await expect(db.insert(companyMembers).values({ ...base, clerkUserId: "user_owner" })).rejects.toThrow();
  });
});

describe("someone with two addresses", () => {
  const [home, work] = ["pat@home.example", "pat@work.example"];

  it("invited at both: the newest binds, the other is revoked, and again changes nothing", async () => {
    const older = await invite(home, "owner");
    const newest = await invite(work, "viewer");
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: newest.id, role: "viewer" });
    expect(await member(older.id)).toMatchObject({ status: "revoked", userId: null });
    expect(await auditOf("member.revoke")).toMatchObject([{ actor: "system", role: null, entityId: older.id }]);
    expect(await bindInvites(db, pat(home, work))).toBe(0);
  });

  it("a renewed invite is the newest", async () => {
    const renewed = await invite(home, "accountant");
    await invite(work, "viewer");
    await renewInvite(db, companyId, renewed.id, OWNER);
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: renewed.id, role: "accountant" });
  });

  it("accepting one by its id binds that one and revokes the other", async () => {
    const accepted = await invite(home, "viewer");
    const newest = await invite(work, "owner");
    const who = { userId: "user_pat", emails: [home, work], displayName: null, memberId: accepted.id };
    expect(await bindInBusiness(db, companyId, who)).toBe(true);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: accepted.id, role: "viewer" });
    expect(await member(newest.id)).toMatchObject({ status: "revoked" });
    expect(await bindInBusiness(db, companyId, who)).toBe(false);
  });

  it("an id that isn't their open invite binds nothing and leaves their own alone", async () => {
    const mine = await invite(home, "viewer");
    const theirs = await invite("sam@example.com", "owner");
    const who = { userId: "user_pat", emails: [home], displayName: null, memberId: theirs.id };
    expect(await bindInBusiness(db, companyId, who)).toBe(false);
    expect(await member(mine.id)).toMatchObject({ status: "invited" });
    expect(await member(theirs.id)).toMatchObject({ status: "invited" });
  });

  it("the older withdrawn: the newer, meant to replace it, binds with its own role", async () => {
    const older = await invite(home, "owner");
    const newer = await invite(work, "viewer");
    await revokeMember(db, companyId, older.id, OWNER);
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: newer.id, role: "viewer" });
  });

  it.each<[Role, Role]>([
    ["viewer", "bookkeeper"],
    ["owner", "viewer"],
  ])("the newer withdrawn: the older doesn't come back (%s, then %s)", async (olderRole, newerRole) => {
    const older = await invite(home, olderRole);
    const newer = await invite(work, newerRole);
    await revokeMember(db, companyId, newer.id, OWNER);
    expect(await bindInvites(db, pat(home, work))).toBe(0);
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
    expect(await member(older.id)).toMatchObject({ status: "revoked", userId: null });
  });

  it("the newer withdrawn, then the older renewed: it binds", async () => {
    const older = await invite(home, "accountant");
    const newer = await invite(work, "viewer");
    await revokeMember(db, companyId, newer.id, OWNER);
    await renewInvite(db, companyId, older.id, OWNER);
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: older.id, role: "accountant" });
  });

  it("removed while an invite to the other waited: they don't get back in, until invited or renewed again", async () => {
    const joined = await joins("user_pat", home, "bookkeeper");
    const waiting = await invite(work, "owner");
    await revokeMember(db, companyId, joined, OWNER);
    const who = { userId: "user_pat", emails: [work], displayName: null, memberId: waiting.id };
    expect(await bindInBusiness(db, companyId, who)).toBe(false);
    expect(await activeMember(db, companyId, "user_pat")).toBeNull();
    expect(await member(waiting.id)).toMatchObject({ status: "revoked", userId: null });
    expect(await bindInvites(db, pat(home, work))).toBe(0);

    const again = await invite(work, "viewer");
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: again.id, role: "viewer" });
  });

  it("removed, then the waiting invite is renewed: it binds", async () => {
    const joined = await joins("user_pat", home, "bookkeeper");
    const waiting = await invite(work, "viewer");
    await revokeMember(db, companyId, joined, OWNER);
    await renewInvite(db, companyId, waiting.id, OWNER);
    expect(await bindInvites(db, pat(home, work))).toBe(1);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: waiting.id, role: "viewer" });
  });

  it("removed, then back with a new account: the same addresses are the same person", async () => {
    const joined = await joins("user_pat", home, "bookkeeper");
    await invite(work, "owner");
    await revokeMember(db, companyId, joined, OWNER);
    const renamed = { ...pat(home, work), userId: "user_pat_2" };
    expect(await bindInvites(db, renamed)).toBe(0);
    expect(await activeMember(db, companyId, "user_pat_2")).toBeNull();
  });

  it("a member invited again at the other: nothing binds, the spare is revoked, the role stays", async () => {
    const joined = await joins("user_pat", home, "viewer");
    const spare = await invite(work, "owner");
    expect(await bindInvites(db, pat(home, work))).toBe(0);
    expect(await activeMember(db, companyId, "user_pat")).toEqual({ id: joined, role: "viewer" });
    expect(await member(spare.id)).toMatchObject({ status: "revoked", userId: null });
    const [stored] = await db.select().from(companyMembers).where(eq(companyMembers.id, spare.id));
    expect(stored?.revokedBy).toBe("system");
  });
});

describe("binding in several businesses when one of them fails", () => {
  /** Three businesses with an invite for Pat, in the order `bindInvites` takes them. */
  const invitedToThree = async () => {
    const ids = [companyId, await newBusiness("Beta"), await newBusiness("Gamma")].sort();
    for (const id of ids) await invite("pat@example.com", "viewer", id);
    return ids;
  };
  const joinedTo = async () => (await listCompaniesFor(db, "user_pat")).map((c) => c.id).sort();

  it("a business that is gone counts as nothing bound, and the others bind", async () => {
    const ids = await invitedToThree();
    // As if it were deleted between finding the invite and locking the business. "0" comes first.
    await db.execute(sql`alter table company_members drop constraint company_members_company_id_companies_id_fk`);
    const inviteExpiresAt = new Date(Date.now() + DAY_MS);
    await db
      .insert(companyMembers)
      .values({ companyId: "0", email: "pat@example.com", role: "viewer", inviteExpiresAt });
    expect(await bindInvites(db, pat("pat@example.com"))).toBe(3);
    expect(await joinedTo()).toEqual(ids);
  });

  it("any other failure is thrown once the others have bound, the first if there are several", async () => {
    const [first = "", second = "", third = ""] = await invitedToThree();
    await db.execute(sql`create function refuse() returns trigger language plpgsql as
      $$ begin raise exception 'refused %', new.company_id; end $$`);
    await db.execute(
      sql.raw(`create trigger refuse before update on company_members for each row
        when (new.company_id in ('${first}', '${second}')) execute function refuse()`),
    );
    await expect(bindInvites(db, pat("pat@example.com"))).rejects.toMatchObject({
      cause: { message: `refused ${first}` },
    });
    expect(await joinedTo()).toEqual([third]);
  });
});

describe("who did it", () => {
  it("each change to a member writes an audit row, the actor and their role apart", async () => {
    const { id } = await invite("pat@example.com", "viewer");
    const by = { actor: "user_owner", role: "owner", entityId: id };
    expect(await auditOf("member.invite")).toEqual([{ ...by, after: { email: "pat@example.com", role: "viewer" } }]);
    await bindInvites(db, pat("pat@example.com"));
    expect((await auditOf("member.join")).at(-1)).toMatchObject({ actor: "user_pat", role: "viewer", entityId: id });
    await changeRole(db, companyId, id, "bookkeeper", OWNER);
    expect(await auditOf("member.role")).toEqual([{ ...by, after: { role: "bookkeeper" } }]);
    await revokeMember(db, companyId, id, OWNER);
    expect(await auditOf("member.revoke")).toMatchObject([by]);
    const [stored] = await db.select().from(companyMembers).where(eq(companyMembers.id, id));
    expect(stored).toMatchObject({ invitedBy: "user_owner", revokedBy: "user_owner" });
  });

  it("a plain actor keeps its name and has no role", async () => {
    expect([actorId("local-user"), actorId(withRole("user_a", "owner"))]).toEqual(["local-user", "user_a"]);
    await inviteMember(db, companyId, { email: "pat@example.com", role: "viewer" }, "local-user");
    expect(await auditOf("member.invite")).toMatchObject([{ actor: "local-user", role: null }]);
  });

  it("recategorizing as an accountant audits the person and the role; other columns store only the person", async () => {
    const accountant = withRole("user_a", "accountant");
    const books = await starterBooks(db);
    const checking = await books.account("Checking", "checking");
    const batchId = await books.stage(checking.id, [row("2026-03-03", "CORNER BISTRO", -4218n)]);
    await postBatch(db, books.companyId, batchId, "test");
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.companyId, books.companyId));
    const splits = [{ ledgerId: await books.ledger("55500"), amountCents: 4218n }];
    await recategorizeEntry(db, books.companyId, entry?.id ?? "", splits, accountant);
    const [audit] = await db
      .select({ actor: auditLog.actor, role: auditLog.actorRole })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.action, "entry.recategorize")));
    expect(audit).toEqual({ actor: "user_a", role: "accountant" });

    const at = { sourceAccountId: checking.id, endDate: "2026-03-31" };
    await setTypedStatementBalance(db, books.companyId, { ...at, endingCents: -4218n }, accountant);
    await markReconciled(db, books.companyId, at, accountant);
    expect(await db.select({ by: reconciliations.reconciledBy }).from(reconciliations)).toEqual([{ by: "user_a" }]);
    await keepOurs(db, books.companyId, entry?.id ?? "", accountant);
    expect(await db.select({ by: shadowDecisions.actor }).from(shadowDecisions)).toEqual([{ by: "user_a" }]);
    await books.close();
  });
});

describe("approved creators", () => {
  it("is any of the person's verified addresses, however it is written", async () => {
    expect(await isApprovedCreator(db, ["new@example.com"])).toBe(false);
    await approveCreator(db, " New@Example.com ", "met in May");
    await approveCreator(db, "new@example.com"); // again: one row, its note kept
    expect(await db.select().from(approvedCreators)).toMatchObject([{ email: "new@example.com", note: "met in May" }]);
    expect(await isApprovedCreator(db, ["other@example.com", "NEW@example.com"])).toBe(true);
    expect(await isApprovedCreator(db, ["other@example.com"])).toBe(false);
    expect(await isApprovedCreator(db, [])).toBe(false);
    expect(await isApprovedCreator(db, [""])).toBe(false);
  });
});
