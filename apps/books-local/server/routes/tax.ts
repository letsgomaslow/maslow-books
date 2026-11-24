import {
  type BooksDb,
  catalogFor,
  listTaxMapping,
  setLedgerTaxLine,
  taxSummary,
  taxSummaryCsv,
  yearEndChecklist,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, taxMappingBody, taxQuery, taxSummaryQuery, yearQuery } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * Tax lines: a form's line catalog for a tax year (or the latest earlier one), the ledger → line mapping with each
 * ledger's activity, the owner's choice of a line (refused on the mirror; allowed in closed years, audited), and the
 * books by form line (JSON, or CSV to download), and the year-end checklist (reads only, so the mirror has one too).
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
  router.get("/tax/summary", async (req, res) => {
    const { form, year } = parse(taxSummaryQuery, req.query);
    sendJson(res, await taxSummary(db, companyOf(res).id, { taxYear: year, form }));
  });
  router.get("/tax/summary.csv", async (req, res) => {
    const { form, year } = parse(taxSummaryQuery, req.query);
    const summary = await taxSummary(db, companyOf(res).id, { taxYear: year, form });
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tax-summary-${summary.form}-${summary.taxYear}.csv"`,
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(taxSummaryCsv(summary));
  });
  router.get("/tax/year-end", async (req, res) => {
    const { year } = parse(yearQuery, req.query);
    sendJson(res, await yearEndChecklist(db, companyOf(res).id, { taxYear: year }));
  });
  return router;
}
