import { type BooksDb, createSourceAccount, listSourceAccounts, updateSourceAccount } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, sourceAccountCreateBody, sourceAccountUpdateBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/** The accounts the user keeps books for (each with its own ledger): list, add, edit. */
export function sourceAccountRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/source-accounts", async (_req, res) => {
    sendJson(res, await listSourceAccounts(db, companyOf(res).id));
  });
  router.post("/source-accounts", async (req, res) => {
    const input = parse(sourceAccountCreateBody, req.body);
    sendJson(res, await createSourceAccount(db, companyOf(res).id, input, ACTOR), 201);
  });
  router.put("/source-accounts/:id", async (req, res) => {
    const patch = parse(sourceAccountUpdateBody, req.body);
    sendJson(res, await updateSourceAccount(db, companyOf(res).id, req.params.id, patch, ACTOR));
  });
  return router;
}
