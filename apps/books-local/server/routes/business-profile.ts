import { type BooksDb, getBusinessProfile, updateBusinessProfile } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { businessProfileBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/** The business details shown in Settings. The EIN is sent in full: the app only listens on loopback. */
export function businessProfileRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/business-profile", async (_req, res) => {
    sendJson(res, await getBusinessProfile(db, companyOf(res).id));
  });
  router.put("/business-profile", async (req, res) => {
    const patch = parse(businessProfileBody, req.body);
    sendJson(res, await updateBusinessProfile(db, companyOf(res).id, patch, ACTOR));
  });
  return router;
}
