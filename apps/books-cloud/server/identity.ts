import type { Role } from "@maslow/books-core";
import { ApiError } from "@maslow/books-local/server/errors.ts";
import type { Request, RequestHandler, Response } from "express";

/** Who is signed in. It says nothing about any business: only an active member row does. */
export interface Identity {
  userId: string;
}

export interface Profile {
  /** Only the addresses the person has proved are theirs. Invites and the approved list are matched on these. */
  verifiedEmails: string[];
  displayName: string | null;
}

/** The sign-in service. Clerk in production, a fake one in tests. */
export interface IdentitySource {
  middleware: RequestHandler[];
  resolve(req: Request): Identity | null;
  /** A network call: never inside a transaction. */
  profile(userId: string): Promise<Profile>;
}

/**
 * Sends and withdraws invitations, and tells the sign-in service who left. Network calls: never inside a transaction,
 * and only after the member row is written, as the row alone decides who has access.
 */
export interface Inviter {
  send(i: { companyId: string; memberId: string; email: string; role: Role }): Promise<{ invitationId: string | null }>;
  withdraw(i: { companyId: string; invitationId: string }): Promise<void>;
  remove(i: { companyId: string; userId: string }): Promise<void>;
}

export const signInRequired = (): ApiError => new ApiError(401, "SIGN_IN_REQUIRED", "Sign in to continue.");

/** Who is signed in (401 when nobody is). Every route that isn't the webhook's has one by the time it runs. */
export function identityOf(res: Response): Identity {
  const identity = res.locals.identity as Identity | undefined;
  if (!identity) throw signInRequired();
  return identity;
}

/** Keeps who is signed in on `res.locals`; 401 when the service knows nobody by this request. */
export const signIn =
  (source: IdentitySource): RequestHandler =>
  (req, res, next) => {
    const identity = source.resolve(req);
    if (!identity?.userId) throw signInRequired();
    res.locals.identity = identity;
    next();
  };

/** Right after `access("signedIn")`: the check that the marker only names. */
export const requireSignedIn: RequestHandler = (_req, res, next) => {
  identityOf(res);
  next();
};
