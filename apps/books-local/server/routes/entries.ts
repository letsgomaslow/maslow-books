import { type BooksDb, getEntryDetail, recategorizeEntry, setReviewStatus } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { redetect } from "../redetect.ts";
import { categorizationBody, parse, reviewBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function entryRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/entries/:entryId", async (req, res) => {
    sendJson(res, await getEntryDetail(db, companyOf(res).id, req.params.entryId));
  });
  router.put("/entries/:entryId/categorization", async (req, res) => {
    const { splits } = parse(categorizationBody, req.body);
    const companyId = companyOf(res).id;
    await recategorizeEntry(db, companyId, req.params.entryId, splits, ACTOR);
    await redetect(db, companyId);
    sendJson(res, await getEntryDetail(db, companyId, req.params.entryId));
  });
  router.post("/entries/review", async (req, res) => {
    const { entryIds, status } = parse(reviewBody, req.body);
    const companyId = companyOf(res).id;
    const result = await setReviewStatus(db, companyId, entryIds, status, ACTOR);
    await redetect(db, companyId);
    sendJson(res, result);
  });
  return router;
}
