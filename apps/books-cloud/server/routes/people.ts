import {
  type BooksDb,
  changeRole,
  invitationIdOf,
  inviteMember,
  listMembers,
  type MemberView,
  markInviteSent,
  ROLES,
  renewInvite,
  revokeMember,
} from "@maslow/books-core";
import { sendJson } from "@maslow/books-local/server/json.ts";
import { parse } from "@maslow/books-local/server/schemas.ts";
import { actorOf, companyOf, requireRole } from "@maslow/books-local/server/scope.ts";
import { type Request, Router } from "express";
import { z } from "zod";
import type { Inviter } from "../identity.ts";
import { logFailure } from "../log.ts";

const role = z.enum(ROLES);
const inviteBody = z.object({ email: z.string().trim().max(254).pipe(z.email("Enter an email address")), role });
const roleBody = z.object({ role });

/** An invite, and whether the invitation went out. When it didn't, it can be sent again. */
export type InviteBody = MemberView & { sent: boolean };

/** Tells the sign-in service what was already decided here. Its failure changes nothing: the member row gives access. */
async function tell(req: Request, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (e) {
    logFailure(e, req);
  }
}

/** Sends the invitation for a stored invite. A failure is an answer, not an error: the invite stays. */
async function sendInvitation(
  db: BooksDb,
  inviter: Inviter,
  companyId: string,
  invite: MemberView,
  req: Request,
): Promise<InviteBody> {
  const { id, email } = invite;
  try {
    const { invitationId } = await inviter.send({ companyId, memberId: id, email, role: invite.role });
    await markInviteSent(db, companyId, id, invitationId);
    const now = (await listMembers(db, companyId)).find((m) => m.id === id);
    // Removed while it was being sent, so the removal had no invitation to take back yet.
    if (now?.status === "revoked") {
      if (invitationId !== null) await tell(req, () => inviter.withdraw({ companyId, invitationId }));
      return { ...now, sent: false };
    }
    return { ...(now ?? invite), sent: true };
  } catch (e) {
    logFailure(e, req);
    return { ...invite, sent: false };
  }
}

/** Takes back the invitation that went out for this row, if one did. */
async function withdraw(db: BooksDb, inviter: Inviter, companyId: string, memberId: string): Promise<void> {
  const invitationId = await invitationIdOf(db, companyId, memberId);
  if (invitationId !== null) await inviter.withdraw({ companyId, invitationId });
}

/** The people in a business. Core stores each change first; the inviter is called after it, outside its transaction. */
export function peopleRoutes(db: BooksDb, inviter: Inviter): Router {
  const router = Router({ mergeParams: true });
  router.get("/people", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await listMembers(db, companyOf(res).id));
  });
  router.post("/people/invites", requireRole("owner"), async (req, res) => {
    const companyId = companyOf(res).id;
    const invite = await inviteMember(db, companyId, parse(inviteBody, req.body), actorOf(res));
    sendJson(res, await sendInvitation(db, inviter, companyId, invite, req), 201);
  });
  router.post("/people/:memberId/resend", requireRole("owner"), async (req, res) => {
    const companyId = companyOf(res).id;
    const invite = await renewInvite(db, companyId, req.params.memberId, actorOf(res));
    // The row keeps only the newest invitation's id, so the one before could not be taken back later.
    await tell(req, () => withdraw(db, inviter, companyId, invite.id));
    sendJson(res, await sendInvitation(db, inviter, companyId, invite, req));
  });
  router.put("/people/:memberId/role", requireRole("owner"), async (req, res) => {
    const { role } = parse(roleBody, req.body);
    sendJson(res, await changeRole(db, companyOf(res).id, req.params.memberId, role, actorOf(res)));
  });
  router.delete("/people/:memberId", requireRole("owner"), async (req, res) => {
    const companyId = companyOf(res).id;
    const { id, userId } = await revokeMember(db, companyId, req.params.memberId, actorOf(res));
    await tell(req, () =>
      userId === null ? withdraw(db, inviter, companyId, id) : inviter.remove({ companyId, userId }),
    );
    res.status(204).end();
  });
  return router;
}
