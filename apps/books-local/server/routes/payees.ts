import {
  type BooksDb,
  contractorSummary,
  listPayeeCandidates,
  listPayees,
  revealTin,
  savePayee,
} from "@maslow/books-core";
import { Router } from "express";
import { refuseTaxIds } from "../errors.ts";
import { sendJson } from "../json.ts";
import { parse, payeeBody, yearQuery } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * Payees and 1099-NEC tracking: the payees (TINs masked), saving one (refused on the mirror; allowed in closed years,
 * audited), revealing one payee's TIN (audited, the only way a full TIN leaves the server), the year's unaliased
 * payee keys to spot contractors, and who needs a 1099-NEC for a tax year.
 */
export function payeeRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/payees", async (req, res) => {
    refuseTaxIds(req);
    sendJson(res, await listPayees(db, companyOf(res).id));
  });
  router.get("/payees/candidates", async (req, res) => {
    const { year } = parse(yearQuery, req.query);
    sendJson(res, await listPayeeCandidates(db, companyOf(res).id, { taxYear: year }));
  });
  router.post("/payees", async (req, res) => {
    sendJson(res, await savePayee(db, companyOf(res).id, parse(payeeBody, req.body), ACTOR));
  });
  router.put("/payees/:id", async (req, res) => {
    const input = { ...parse(payeeBody, req.body), id: String(req.params.id) };
    sendJson(res, await savePayee(db, companyOf(res).id, input, ACTOR));
  });
  router.post("/payees/:id/reveal-tin", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    sendJson(res, await revealTin(db, companyOf(res).id, String(req.params.id), ACTOR));
  });
  router.get("/contractors", async (req, res) => {
    refuseTaxIds(req);
    const { year } = parse(yearQuery, req.query);
    sendJson(res, await contractorSummary(db, companyOf(res).id, { taxYear: year }));
  });
  return router;
}
