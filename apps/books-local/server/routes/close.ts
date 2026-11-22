import { type BooksDb, closeBooks, closeChecklist, reopenBooks, setTaxesFiledThrough } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { redetect } from "../redetect.ts";
import { dateBody, dateQuery, parse, taxesFiledBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function closeRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/close/checklist", async (req, res) => {
    sendJson(res, await closeChecklist(db, companyOf(res).id, parse(dateQuery, req.query).date));
  });
  router.post("/close", async (req, res) => {
    const { date } = parse(dateBody, req.body);
    const companyId = companyOf(res).id;
    await closeBooks(db, companyId, date, ACTOR);
    await redetect(db, companyId);
    sendJson(res, { closeDate: date });
  });
  router.post("/close/reopen", async (req, res) => {
    const { date } = parse(dateBody, req.body);
    const companyId = companyOf(res).id;
    await reopenBooks(db, companyId, date, ACTOR);
    await redetect(db, companyId);
    sendJson(res, { closeDate: date });
  });
  // Years up to this date have filed tax returns: reopening before it is refused (409 TAXES_FILED).
  router.put("/taxes-filed-through", async (req, res) => {
    const { date } = parse(taxesFiledBody, req.body);
    await setTaxesFiledThrough(db, companyOf(res).id, date, ACTOR);
    sendJson(res, { taxesFiledThrough: date });
  });
  return router;
}
