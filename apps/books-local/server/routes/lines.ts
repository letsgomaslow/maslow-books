import { type BooksDb, listLineEntries } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { lineQuery, parse } from "../schemas.ts";
import { companyOf, requireRole } from "../scope.ts";

export function lineRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/line-entries", requireRole("viewer"), async (req, res) => {
    sendJson(res, await listLineEntries(db, companyOf(res).id, parse(lineQuery, req.query)));
  });
  return router;
}
