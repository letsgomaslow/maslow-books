import {
  type BooksDb,
  type CompanySummary,
  listCompanies,
  type Role,
  RoleError,
  roleAtLeast,
} from "@maslow/books-core";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ApiError } from "./errors.ts";

/** Who is calling, and what they may do in this business. Kept on `res.locals.caller`. */
export interface Caller {
  /** Every write is attributed to this actor in the audit log. */
  actor: string;
  role: Role;
}

/** The local app has no login: whoever uses it is the owner. */
const LOCAL_CALLER: Caller = { actor: "local-user", role: "owner" };

/** The owner as the caller, for the local app's routes outside any business. */
export const localCaller: RequestHandler = (_req, res, next) => {
  res.locals.caller = LOCAL_CALLER;
  next();
};

/** Resolves `:companyId` to a company (404 when unknown) and keeps it and the local caller on `res.locals`. */
export const companyScope =
  (db: BooksDb): RequestHandler =>
  async (req, res, next) => {
    const company = (await listCompanies(db)).find((c) => c.id === req.params.companyId);
    if (!company) throw new ApiError(404, "NOT_FOUND", `Company ${req.params.companyId} not found`);
    res.locals.company = company;
    res.locals.caller = LOCAL_CALLER;
    next();
  };

/** Who may call a route that isn't about a role in a business. */
export type AccessKind = "signedIn" | "approvedCreator" | "webhook" | "localOnly";

type Rule = { min: Role } | { access: AccessKind };

/** A `RequestHandler` for any path: put first, it leaves the types of the path's parameters to the handlers after it. */
type Marker = <P>(req: Request<P>, res: Response, next: NextFunction) => void;

/** The rule of each marker made below. */
const RULES = new WeakMap<object, Rule>();

function marker(rule: Rule, handler: Marker): Marker {
  RULES.set(handler, rule);
  return handler;
}

/** The rule a handler marks its route with, or undefined for any other handler. */
export const routeRule = (handler: unknown): { min: Role } | { access: string } | undefined =>
  typeof handler === "function" ? RULES.get(handler) : undefined;

/** The refusal for a role that is too low. */
export const roleNotAllowed = (): RoleError =>
  new RoleError("ROLE_NOT_ALLOWED", "Your role in this business can't do that.");

/**
 * The first handler of every route in a business: the lowest role that may call it (403 below that). Nothing after it
 * runs when it refuses, so it comes before anything that reads a body.
 */
export const requireRole = (min: Role): Marker =>
  marker({ min }, (_req, res, next) => {
    const caller = res.locals.caller as Caller | undefined;
    if (!caller) throw new Error("No caller is set: the scope must run before the routes");
    if (!roleAtLeast(caller.role, min)) throw roleNotAllowed();
    res.locals.ruleChecked = true;
    next();
  });

/** The first handler of every other route. It only marks: the app that mounts the route puts the check right after it. */
export const access = (kind: AccessKind): Marker =>
  marker({ access: kind }, (_req, res, next) => {
    res.locals.ruleChecked = true;
    next();
  });

/** A value the scope set, for a route that has a marker. Without one it throws, so a forgotten marker is a 500. */
function scoped<T>(res: Response, key: "caller" | "company"): T {
  if (res.locals.ruleChecked !== true) throw new Error("This route has no marker: start it with requireRole or access");
  const value = res.locals[key] as T | undefined;
  if (value === undefined) throw new Error(`No ${key} is set for this route`);
  return value;
}

export const companyOf = (res: Response): CompanySummary => scoped<CompanySummary>(res, "company");
export const actorOf = (res: Response): string => scoped<Caller>(res, "caller").actor;
export const roleOf = (res: Response): Role => scoped<Caller>(res, "caller").role;

/** Posting or removing a prior-period correction takes an accountant or the owner, whatever the route's own rule. */
export const priorPeriodOption = (res: Response): { allowPriorPeriod: boolean } => ({
  allowPriorPeriod: roleAtLeast(roleOf(res), "accountant"),
});
