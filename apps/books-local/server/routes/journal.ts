import {
  type BooksDb,
  deleteManualEntry,
  listJournalEntries,
  postEntry,
  postPriorPeriodCorrection,
  updateManualEntry,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { correctionBody, journalQuery, manualEntryBody, manualEntryUpdateBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function journalRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/journal-entries", async (req, res) => {
    sendJson(res, await listJournalEntries(db, companyOf(res).id, parse(journalQuery, req.query)));
  });
  router.post("/journal-entries", async (req, res) => {
    const input = parse(manualEntryBody, req.body);
    sendJson(res, await postEntry(db, companyOf(res).id, { ...input, creationSource: "manual" }, ACTOR), 201);
  });
  router.put("/journal-entries/:id", async (req, res) => {
    const input = parse(manualEntryUpdateBody, req.body);
    await updateManualEntry(db, companyOf(res).id, req.params.id, { ...input, creationSource: "manual" }, ACTOR);
    sendJson(res, { id: req.params.id });
  });
  router.delete("/journal-entries/:id", async (req, res) => {
    await deleteManualEntry(db, companyOf(res).id, req.params.id, ACTOR);
    res.status(204).end();
  });
  router.post("/corrections", async (req, res) => {
    sendJson(res, await postPriorPeriodCorrection(db, companyOf(res).id, parse(correctionBody, req.body), ACTOR), 201);
  });
  return router;
}
