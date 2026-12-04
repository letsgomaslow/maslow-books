import { type BooksDb, type CompanySummary, listCompaniesFor, type Role, withRole } from "@maslow/books-core";
import { ApiError } from "@maslow/books-local/server/errors.ts";
import type { Caller } from "@maslow/books-local/server/scope.ts";
import type { RequestHandler } from "express";
import { identityOf } from "./identity.ts";

/** A business as the hosted app lists it: with what the caller may do in it. */
export type MyCompany = CompanySummary & { role: Role };

/** The businesses the person has an active member row in. A mirror or a demo is never one, even with a row. */
export async function companiesOf(db: BooksDb, userId: string): Promise<MyCompany[]> {
  return (await listCompaniesFor(db, userId)).filter((c) => c.kind === "working" && !c.isDemo);
}

/**
 * Resolves `:companyId` for a member, and keeps the business and the caller on `res.locals`. Nothing else lets a request
 * into a business. Everyone else gets one 404, which doesn't say whether the business exists, so it doesn't repeat the id.
 */
export const memberScope =
  (db: BooksDb): RequestHandler =>
  async (req, res, next) => {
    const { userId } = identityOf(res);
    const found = (await companiesOf(db, userId)).find((c) => c.id === req.params.companyId);
    if (!found) throw new ApiError(404, "NOT_FOUND", "That business doesn't exist, or you aren't in it.");
    const { role, ...company } = found;
    res.locals.company = company;
    res.locals.caller = { actor: withRole(userId, role), role } satisfies Caller;
    next();
  };
