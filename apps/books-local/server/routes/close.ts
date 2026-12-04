import { type BooksDb, closeBooks, closeChecklist, reopenBooks, setTaxesFiledThrough } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { logErrorOf, redetect } from "../redetect.ts";
import { dateBody, dateQuery, parse, taxesFiledBody } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

export function closeRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/close/checklist", requireRole("viewer"), async (req, res) => {
    sendJson(res, await closeChecklist(db, companyOf(res).id, parse(dateQuery, req.query).date));
  });
  router.post("/close", requireRole("accountant"), async (req, res) => {
    const { date } = parse(dateBody, req.body);
    const companyId = companyOf(res).id;
    await closeBooks(db, companyId, date, actorOf(res));
    await redetect(db, companyId, logErrorOf(req));
    sendJson(res, { closeDate: date });
  });
  router.post("/close/reopen", requireRole("accountant"), async (req, res) => {
    const { date } = parse(dateBody, req.body);
    const companyId = companyOf(res).id;
    await reopenBooks(db, companyId, date, actorOf(res));
    await redetect(db, companyId, logErrorOf(req));
    sendJson(res, { closeDate: date });
  });
  // Years up to this date have filed tax returns: reopening before it is refused (409 TAXES_FILED).
  router.put("/taxes-filed-through", requireRole("owner"), async (req, res) => {
    const { date } = parse(taxesFiledBody, req.body);
    await setTaxesFiledThrough(db, companyOf(res).id, date, actorOf(res));
    sendJson(res, { taxesFiledThrough: date });
  });
  return router;
}
