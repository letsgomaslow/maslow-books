import { type BooksDb, catalogFor, listTaxMapping, setLedgerTaxLine } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, taxMappingBody, taxQuery } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * Tax lines: a form's line catalog for a tax year (or the latest earlier one), the ledger → line mapping with each
 * ledger's activity, and the owner's choice of a line (refused on the mirror; allowed in closed years, audited).
 */
export function taxRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/tax/catalog", (req, res) => {
    const { form, year } = parse(taxQuery, req.query);
    sendJson(res, catalogFor(form, year));
  });
  router.get("/tax/mapping", async (req, res) => {
    const { form, year } = parse(taxQuery, req.query);
    sendJson(res, await listTaxMapping(db, companyOf(res).id, { form, taxYear: year }));
  });
  router.put("/tax/mapping", async (req, res) => {
    sendJson(res, await setLedgerTaxLine(db, companyOf(res).id, parse(taxMappingBody, req.body), ACTOR));
  });
  return router;
}
