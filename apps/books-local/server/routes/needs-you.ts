import { type BooksDb, localToday, needsYou } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { companyOf, requireRole } from "../scope.ts";

/** `GET /needs-you`: everything that needs the owner, in order (Home's list; the header count is its length). */
export function needsYouRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/needs-you", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await needsYou(db, companyOf(res).id, localToday()));
  });
  return router;
}
