import { type BooksDb, listTransactions } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, transactionQuery } from "../schemas.ts";
import { companyOf } from "../scope.ts";

export function transactionRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/transactions", async (req, res) => {
    sendJson(res, await listTransactions(db, companyOf(res).id, parse(transactionQuery, req.query)));
  });
  return router;
}
