import { type BooksDb, categorizeGroup } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { groupCategorizeBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/** Statement import batches (the upload and review routes arrive with the import screens, Plan 3 Task 22). */
export function importRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.post("/imports/:batchId/groups", async (req, res) => {
    const input = parse(groupCategorizeBody, req.body);
    sendJson(res, await categorizeGroup(db, companyOf(res).id, req.params.batchId, input, ACTOR));
  });
  return router;
}
