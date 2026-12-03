import {
  type BooksDb,
  constantGapFix,
  createSourceAccount,
  listSourceAccounts,
  updateSourceAccount,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, sourceAccountCreateBody, sourceAccountUpdateBody } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

/**
 * The accounts the user keeps books for (each with its own ledger): list, add, edit, and the starting-balance fix the
 * engine offers for one (null when none; 404 `UNKNOWN_ACCOUNT` for anything that isn't a bank or card account with a
 * ledger).
 */
export function sourceAccountRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/source-accounts", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await listSourceAccounts(db, companyOf(res).id));
  });
  router.post("/source-accounts", requireRole("bookkeeper"), async (req, res) => {
    const input = parse(sourceAccountCreateBody, req.body);
    sendJson(res, await createSourceAccount(db, companyOf(res).id, input, actorOf(res)), 201);
  });
  router.put("/source-accounts/:id", requireRole("bookkeeper"), async (req, res) => {
    const patch = parse(sourceAccountUpdateBody, req.body);
    sendJson(res, await updateSourceAccount(db, companyOf(res).id, req.params.id, patch, actorOf(res)));
  });
  router.get("/source-accounts/:id/starting-balance-fix", requireRole("viewer"), async (req, res) => {
    sendJson(res, await constantGapFix(db, companyOf(res).id, req.params.id));
  });
  return router;
}
