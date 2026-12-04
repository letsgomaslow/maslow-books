import {
  type BooksDb,
  invoiceDetail,
  listInvoices,
  matchInvoicePayment,
  previewInvoiceMatch,
  suggestDeposits,
  unmatchedDeposits,
  unmatchInvoicePayment,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { logErrorOf, redetect } from "../redetect.ts";
import { invoiceMatchBody, invoiceQuery, matchPreviewQuery, parse, unmatchedDepositsQuery } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

/**
 * Invoices (imported and synced), and matching deposits to their payments. Fixed paths come before `:invoiceId`
 * (ruling G27). `POST /invoices/sync` lives in the Mercury routes, mounted after these, so this router holds no
 * two-segment POST that could take it. A match or unmatch recategorizes the deposit, so cleanup tasks are detected
 * again after it.
 */
export function invoiceRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/invoices", requireRole("viewer"), async (req, res) => {
    sendJson(res, await listInvoices(db, companyOf(res).id, parse(invoiceQuery, req.query)));
  });
  router.get("/invoices/unmatched-deposits", requireRole("viewer"), async (req, res) => {
    sendJson(res, await unmatchedDeposits(db, companyOf(res).id, parse(unmatchedDepositsQuery, req.query)));
  });
  router.get("/invoices/:invoiceId", requireRole("viewer"), async (req, res) => {
    sendJson(res, await invoiceDetail(db, companyOf(res).id, req.params.invoiceId));
  });
  router.get("/invoices/:invoiceId/suggestions", requireRole("viewer"), async (req, res) => {
    sendJson(res, await suggestDeposits(db, companyOf(res).id, req.params.invoiceId));
  });
  // What the match would book (the Match dialog's split), computed by the match's own code; a GET, so it writes nothing.
  router.get("/invoices/:invoiceId/match-preview", requireRole("viewer"), async (req, res) => {
    const { bankTransactionId } = parse(matchPreviewQuery, req.query);
    const input = { invoiceId: req.params.invoiceId, bankTransactionId };
    sendJson(res, await previewInvoiceMatch(db, companyOf(res).id, input));
  });
  router.post("/invoices/:invoiceId/payments", requireRole("bookkeeper"), async (req, res) => {
    const body = parse(invoiceMatchBody, req.body);
    const companyId = companyOf(res).id;
    const result = await matchInvoicePayment(db, companyId, { invoiceId: req.params.invoiceId, ...body }, actorOf(res));
    await redetect(db, companyId, logErrorOf(req));
    sendJson(res, result);
  });
  router.delete("/invoices/:invoiceId/payments/:applicationId", requireRole("bookkeeper"), async (req, res) => {
    const { invoiceId, applicationId } = req.params;
    const companyId = companyOf(res).id;
    // The payment must belong to this invoice: another invoice's payment is 404 (ruling G27).
    await unmatchInvoicePayment(db, companyId, applicationId, actorOf(res), { invoiceId });
    await redetect(db, companyId, logErrorOf(req));
    res.status(204).end();
  });
  return router;
}
