import {
  type BooksDb,
  booksStartDateStatus,
  getBusinessProfile,
  setBooksStartDate,
  updateBusinessProfile,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { booksStartDateBody, businessProfileBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * The business details shown in Settings (the EIN is sent in full: the app only listens on loopback), and the books
 * start date, which may change only until the books have entries (ruling G-2).
 */
export function businessProfileRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/business-profile", async (_req, res) => {
    sendJson(res, await getBusinessProfile(db, companyOf(res).id));
  });
  router.put("/business-profile", async (req, res) => {
    const patch = parse(businessProfileBody, req.body);
    sendJson(res, await updateBusinessProfile(db, companyOf(res).id, patch, ACTOR));
  });
  router.get("/books-start-date", async (_req, res) => {
    sendJson(res, await booksStartDateStatus(db, companyOf(res).id));
  });
  router.put("/books-start-date", async (req, res) => {
    const { date } = parse(booksStartDateBody, req.body);
    sendJson(res, await setBooksStartDate(db, companyOf(res).id, date, ACTOR));
  });
  return router;
}
