import {
  type BooksDb,
  categorizeEntries,
  getEntryDetail,
  recategorizeEntry,
  restoreCategorization,
  setReviewStatus,
  undoCategorizeEntries,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { redetect } from "../redetect.ts";
import {
  categorizationBody,
  categorizationSnapshotBody,
  categorizeEntriesBody,
  categorizeUndoBody,
  parse,
  reviewBody,
} from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function entryRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/entries/:entryId", async (req, res) => {
    sendJson(res, await getEntryDetail(db, companyOf(res).id, req.params.entryId));
  });
  router.put("/entries/:entryId/categorization", async (req, res) => {
    const { splits } = parse(categorizationBody, req.body);
    const companyId = companyOf(res).id;
    const prior = await recategorizeEntry(db, companyId, req.params.entryId, splits, ACTOR, { reviewed: true });
    await redetect(db, companyId);
    sendJson(res, { prior });
  });
  router.post("/entries/:entryId/categorization/restore", async (req, res) => {
    const snapshot = parse(categorizationSnapshotBody, req.body);
    const companyId = companyOf(res).id;
    await restoreCategorization(db, companyId, { ...snapshot, entryId: req.params.entryId }, ACTOR);
    await redetect(db, companyId);
    res.status(204).end();
  });
  // The owner's pick for a group (Home's "Needs you"): every row approved in one write, detection once after it.
  router.post("/entries/categorize", async (req, res) => {
    const input = parse(categorizeEntriesBody, req.body);
    const companyId = companyOf(res).id;
    const result = await categorizeEntries(db, companyId, input, ACTOR);
    await redetect(db, companyId);
    sendJson(res, result);
  });
  router.post("/entries/categorize/undo", async (req, res) => {
    const input = parse(categorizeUndoBody, req.body);
    const companyId = companyOf(res).id;
    await undoCategorizeEntries(db, companyId, input, ACTOR);
    await redetect(db, companyId);
    res.status(204).end();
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
