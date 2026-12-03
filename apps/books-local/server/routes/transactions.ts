import { type BooksDb, listTransactions } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, transactionQuery } from "../schemas.ts";
import { companyOf, requireRole } from "../scope.ts";

export function transactionRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/transactions", requireRole("viewer"), async (req, res) => {
    // The URL's `tags` is books-core's `tagIds`.
    const { tags, ...filter } = parse(transactionQuery, req.query);
    sendJson(res, await listTransactions(db, companyOf(res).id, { ...filter, tagIds: tags }));
  });
  return router;
}
