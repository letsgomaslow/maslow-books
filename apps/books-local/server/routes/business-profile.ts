import {
  type BooksDb,
  booksStartDateStatus,
  getBusinessProfile,
  maskEin,
  roleAtLeast,
  setBooksStartDate,
  updateBusinessProfile,
} from "@maslow/books-core";
import { type Request, type Response, Router } from "express";
import { sendJson } from "../json.ts";
import { booksStartDateBody, businessProfileBody, parse } from "../schemas.ts";
import { actorOf, companyOf, requireRole, roleNotAllowed, roleOf } from "../scope.ts";

/**
 * Below owner, only the tax classification may change (it picks the form the accountant maps to), so a body naming any
 * other field is refused as a whole, whatever its value.
 */
function assertMayChange(req: Request, res: Response): void {
  if (roleAtLeast(roleOf(res), "owner")) return;
  const fields = Object.keys((req.body as object | undefined) ?? {});
  if (fields.some((f) => f !== "taxClassification")) throw roleNotAllowed();
}

/**
 * The business details shown in Settings (the EIN is sent in full from accountant up, and masked below), and the books
 * start date, which may change only until the books have entries (ruling G-2).
 */
export function businessProfileRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/business-profile", requireRole("viewer"), async (_req, res) => {
    const profile = await getBusinessProfile(db, companyOf(res).id);
    sendJson(res, roleAtLeast(roleOf(res), "accountant") ? profile : { ...profile, ein: maskEin(profile.ein) });
  });
  router.put("/business-profile", requireRole("accountant"), async (req, res) => {
    assertMayChange(req, res);
    const patch = parse(businessProfileBody, req.body);
    sendJson(res, await updateBusinessProfile(db, companyOf(res).id, patch, actorOf(res)));
  });
  router.get("/books-start-date", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await booksStartDateStatus(db, companyOf(res).id));
  });
  router.put("/books-start-date", requireRole("owner"), async (req, res) => {
    const { date } = parse(booksStartDateBody, req.body);
    sendJson(res, await setBooksStartDate(db, companyOf(res).id, date, actorOf(res)));
  });
  return router;
}
