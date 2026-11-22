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
import { redetect } from "../redetect.ts";
import { correctionBody, journalQuery, manualEntryBody, manualEntryUpdateBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function journalRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/journal-entries", async (req, res) => {
    sendJson(res, await listJournalEntries(db, companyOf(res).id, parse(journalQuery, req.query)));
  });
  router.post("/journal-entries", async (req, res) => {
    const input = parse(manualEntryBody, req.body);
    const companyId = companyOf(res).id;
    const posted = await postEntry(db, companyId, { ...input, creationSource: "manual" }, ACTOR);
    await redetect(db, companyId);
    sendJson(res, posted, 201);
  });
  router.put("/journal-entries/:id", async (req, res) => {
    const input = parse(manualEntryUpdateBody, req.body);
    const companyId = companyOf(res).id;
    await updateManualEntry(db, companyId, req.params.id, { ...input, creationSource: "manual" }, ACTOR);
    await redetect(db, companyId);
    sendJson(res, { id: req.params.id });
  });
  router.delete("/journal-entries/:id", async (req, res) => {
    const companyId = companyOf(res).id;
    await deleteManualEntry(db, companyId, req.params.id, ACTOR);
    await redetect(db, companyId);
    res.status(204).end();
  });
  router.post("/corrections", async (req, res) => {
    const companyId = companyOf(res).id;
    const posted = await postPriorPeriodCorrection(db, companyId, parse(correctionBody, req.body), ACTOR);
    await redetect(db, companyId);
    sendJson(res, posted, 201);
  });
  return router;
}
