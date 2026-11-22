import { type BooksDb, closeBooks, closeChecklist, reopenBooks } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { dateBody, dateQuery, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function closeRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/close/checklist", async (req, res) => {
    sendJson(res, await closeChecklist(db, companyOf(res).id, parse(dateQuery, req.query).date));
  });
  router.post("/close", async (req, res) => {
    const { date } = parse(dateBody, req.body);
    await closeBooks(db, companyOf(res).id, date, ACTOR);
    sendJson(res, { closeDate: date });
  });
  router.post("/close/reopen", async (req, res) => {
    const { date } = parse(dateBody, req.body);
    await reopenBooks(db, companyOf(res).id, date, ACTOR);
    sendJson(res, { closeDate: date });
  });
  return router;
}
