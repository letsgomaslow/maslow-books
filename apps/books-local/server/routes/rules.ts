import {
  applyRuleToExisting,
  type BooksDb,
  deleteRule,
  listRules,
  previewRule,
  reorderRules,
  ruleFromCategorization,
  saveRule,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, ruleBody, rulePreviewBody, ruleReorderBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/** Categorization rules: list, save, reorder, delete, preview and apply to existing transactions, suggest. */
export function ruleRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/rules", async (_req, res) => {
    sendJson(res, await listRules(db, companyOf(res).id));
  });
  router.post("/rules", async (req, res) => {
    sendJson(res, await saveRule(db, companyOf(res).id, parse(ruleBody, req.body), ACTOR), 201);
  });
  router.post("/rules/reorder", async (req, res) => {
    const { ids } = parse(ruleReorderBody, req.body);
    sendJson(res, await reorderRules(db, companyOf(res).id, ids, ACTOR));
  });
  router.post("/rules/preview", async (req, res) => {
    const { match } = parse(rulePreviewBody, req.body);
    sendJson(res, await previewRule(db, companyOf(res).id, match));
  });
  router.put("/rules/:id", async (req, res) => {
    const input = { ...parse(ruleBody, req.body), id: req.params.id };
    sendJson(res, await saveRule(db, companyOf(res).id, input, ACTOR));
  });
  router.delete("/rules/:id", async (req, res) => {
    await deleteRule(db, companyOf(res).id, req.params.id, ACTOR);
    res.status(204).end();
  });
  router.post("/rules/:id/apply", async (req, res) => {
    sendJson(res, await applyRuleToExisting(db, companyOf(res).id, req.params.id, ACTOR));
  });
  router.get("/entries/:entryId/rule-suggestion", async (req, res) => {
    sendJson(res, await ruleFromCategorization(db, companyOf(res).id, req.params.entryId));
  });
  return router;
}
