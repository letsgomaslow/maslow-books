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
import { actorOf, companyOf, requireRole } from "../scope.ts";

/** Categorization rules: list, save, reorder, delete, preview and apply to existing transactions, suggest. */
export function ruleRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/rules", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await listRules(db, companyOf(res).id));
  });
  router.post("/rules", requireRole("bookkeeper"), async (req, res) => {
    sendJson(res, await saveRule(db, companyOf(res).id, parse(ruleBody, req.body), actorOf(res)), 201);
  });
  router.post("/rules/reorder", requireRole("bookkeeper"), async (req, res) => {
    const { ids } = parse(ruleReorderBody, req.body);
    sendJson(res, await reorderRules(db, companyOf(res).id, ids, actorOf(res)));
  });
  router.post("/rules/preview", requireRole("bookkeeper"), async (req, res) => {
    const { match } = parse(rulePreviewBody, req.body);
    sendJson(res, await previewRule(db, companyOf(res).id, match));
  });
  router.put("/rules/:id", requireRole("bookkeeper"), async (req, res) => {
    const input = { ...parse(ruleBody, req.body), id: req.params.id };
    sendJson(res, await saveRule(db, companyOf(res).id, input, actorOf(res)));
  });
  router.delete("/rules/:id", requireRole("bookkeeper"), async (req, res) => {
    await deleteRule(db, companyOf(res).id, req.params.id, actorOf(res));
    res.status(204).end();
  });
  router.post("/rules/:id/apply", requireRole("bookkeeper"), async (req, res) => {
    sendJson(res, await applyRuleToExisting(db, companyOf(res).id, req.params.id, actorOf(res)));
  });
  router.get("/entries/:entryId/rule-suggestion", requireRole("viewer"), async (req, res) => {
    sendJson(res, await ruleFromCategorization(db, companyOf(res).id, req.params.entryId));
  });
  return router;
}
