import { type BooksDb, type CompanySummary, listCompanies } from "@maslow/books-core";
import type { RequestHandler, Response } from "express";
import { ApiError } from "./errors.ts";

/** Every write is attributed to this actor in the audit log. */
export const ACTOR = "local-user";

/** Resolves `:companyId` to a company (404 when unknown) and keeps it on `res.locals` for the routes. */
export const companyScope =
  (db: BooksDb): RequestHandler =>
  async (req, res, next) => {
    const company = (await listCompanies(db)).find((c) => c.id === req.params.companyId);
    if (!company) throw new ApiError(404, "NOT_FOUND", `Company ${req.params.companyId} not found`);
    res.locals.company = company;
    next();
  };

export const companyOf = (res: Response): CompanySummary => res.locals.company as CompanySummary;
