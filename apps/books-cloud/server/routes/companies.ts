import {
  type BooksDb,
  bindInvites,
  createCompany,
  hasOpenInvites,
  isApprovedCreator,
  withRole,
} from "@maslow/books-core";
import { ApiError } from "@maslow/books-local/server/errors.ts";
import { sendJson } from "@maslow/books-local/server/json.ts";
import { companyCreateBody, parse } from "@maslow/books-local/server/schemas.ts";
import { access } from "@maslow/books-local/server/scope.ts";
import { type RequestHandler, type Response, Router } from "express";
import { type IdentitySource, identityOf, requireSignedIn } from "../identity.ts";
import { logFailure } from "../log.ts";
import { companiesOf } from "../scope.ts";

type Owner = NonNullable<Parameters<typeof createCompany>[1]["owner"]>;

/** Gives the person the businesses they were invited to. Only when some invite is waiting, as it asks for a profile. */
async function bindWaiting(db: BooksDb, source: IdentitySource, userId: string): Promise<void> {
  if (!(await hasOpenInvites(db))) return;
  const { verifiedEmails, displayName } = await source.profile(userId);
  await bindInvites(db, { userId, verifiedEmails, displayName });
}

/** The first of the addresses that may create a business. */
async function approvedEmail(db: BooksDb, verifiedEmails: string[]): Promise<string | undefined> {
  for (const email of verifiedEmails) {
    if (await isApprovedCreator(db, [email])) return email;
  }
  return undefined;
}

/** Right after `access("approvedCreator")`: the check that the marker only names. Keeps the owner-to-be for the route. */
const requireApproved =
  (db: BooksDb, source: IdentitySource): RequestHandler =>
  async (_req, res, next) => {
    const { userId } = identityOf(res);
    const { verifiedEmails, displayName } = await source.profile(userId);
    const email = await approvedEmail(db, verifiedEmails);
    if (email === undefined) throw new ApiError(403, "NOT_APPROVED", "Your account can't create a business yet.");
    res.locals.owner = { userId, email, displayName } satisfies Owner;
    next();
  };

const ownerOf = (res: Response): Owner => {
  const owner = res.locals.owner as Owner | undefined;
  if (!owner) throw new Error("The approved list wasn't checked for this route");
  return owner;
};

/** The caller's businesses, and creating one. The local app's `companyRoutes` lists every business, so it isn't used. */
export function myCompanyRoutes(db: BooksDb, source: IdentitySource): Router {
  const router = Router();
  router.get("/companies", access("signedIn"), requireSignedIn, async (req, res) => {
    const { userId } = identityOf(res);
    // The businesses they are in already are listed even when a new invite can't be looked up or bound.
    await bindWaiting(db, source, userId).catch((e: unknown) => logFailure(e, req));
    sendJson(res, await companiesOf(db, userId));
  });
  router.post("/companies", access("approvedCreator"), requireApproved(db, source), async (req, res) => {
    const { name, booksStartDate } = parse(companyCreateBody, req.body);
    const owner = ownerOf(res);
    const input = { name, booksStartDate, chart: "starter", owner } as const;
    const { id } = await createCompany(db, input, withRole(owner.userId, "owner"));
    const created = (await companiesOf(db, owner.userId)).find((c) => c.id === id);
    if (!created) throw new Error("The new business isn't in its owner's list");
    sendJson(res, created, 201);
  });
  return router;
}
