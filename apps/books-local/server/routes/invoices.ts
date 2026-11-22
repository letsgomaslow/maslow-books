import { type BooksDb, listInvoices } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { invoiceQuery, parse } from "../schemas.ts";
import { companyOf } from "../scope.ts";

/** Imported invoices, read-only (editing is Plan 3). */
export function invoiceRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/invoices", async (req, res) => {
    sendJson(res, await listInvoices(db, companyOf(res).id, parse(invoiceQuery, req.query)));
  });
  return router;
}
