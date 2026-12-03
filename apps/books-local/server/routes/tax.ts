import {
  type BooksDb,
  catalogFor,
  estimatedTaxDates,
  getBusinessProfile,
  getTaxMoneySettings,
  homeTaxYear,
  listTaxMapping,
  localToday,
  setInstallmentPaid,
  setLedgerTaxLine,
  type TaxClassification,
  taxMoney,
  taxSummary,
  taxSummaryCsv,
  updateTaxMoneySettings,
  yearEndChecklist,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import {
  parse,
  taxMappingBody,
  taxMoneyPaidBody,
  taxMoneyQuery,
  taxMoneySettingsBody,
  taxQuery,
  taxSummaryQuery,
  yearQuery,
} from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

/**
 * Tax lines: a form's line catalog for a tax year (or the latest earlier one), the ledger → line mapping with each
 * ledger's activity, the owner's choice of a line (refused on the mirror; allowed in closed years, audited), and the
 * books by form line (JSON, or CSV to download), and the year-end checklist (reads only, so the mirror has one too).
 * Estimated tax: the due dates and Home's tax money, for the year asked or the one Home shows today; the owner's
 * tax-money settings (refused on the mirror; allowed in closed years, audited).
 */
export function taxRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/tax/catalog", requireRole("viewer"), (req, res) => {
    const { form, year } = parse(taxQuery, req.query);
    sendJson(res, catalogFor(form, year));
  });
  router.get("/tax/mapping", requireRole("viewer"), async (req, res) => {
    const { form, year } = parse(taxQuery, req.query);
    sendJson(res, await listTaxMapping(db, companyOf(res).id, { form, taxYear: year }));
  });
  router.put("/tax/mapping", requireRole("accountant"), async (req, res) => {
    sendJson(res, await setLedgerTaxLine(db, companyOf(res).id, parse(taxMappingBody, req.body), actorOf(res)));
  });
  router.get("/tax/summary", requireRole("viewer"), async (req, res) => {
    const { form, year } = parse(taxSummaryQuery, req.query);
    sendJson(res, await taxSummary(db, companyOf(res).id, { taxYear: year, form }));
  });
  router.get("/tax/summary.csv", requireRole("viewer"), async (req, res) => {
    const { form, year } = parse(taxSummaryQuery, req.query);
    const summary = await taxSummary(db, companyOf(res).id, { taxYear: year, form });
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tax-summary-${summary.form}-${summary.taxYear}.csv"`,
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(taxSummaryCsv(summary));
  });
  router.get("/tax/year-end", requireRole("viewer"), async (req, res) => {
    const { year } = parse(yearQuery, req.query);
    sendJson(res, await yearEndChecklist(db, companyOf(res).id, { taxYear: year }));
  });
  taxMoneyRoutes(db, router);
  return router;
}

/** The business's classification (none yet reads as `unknown`) and the tax year asked for, or Home's for today. */
async function yearFor(db: BooksDb, companyId: string, year: number | undefined) {
  const classification: TaxClassification = (await getBusinessProfile(db, companyId)).taxClassification ?? "unknown";
  const today = localToday();
  return { classification, today, taxYear: year ?? homeTaxYear(today, classification) };
}

function taxMoneyRoutes(db: BooksDb, router: Router): void {
  router.get("/tax/estimated", requireRole("viewer"), async (req, res) => {
    const { year } = parse(taxMoneyQuery, req.query);
    const { classification, taxYear } = await yearFor(db, companyOf(res).id, year);
    sendJson(res, { taxYear, ...estimatedTaxDates(classification, taxYear) });
  });
  router.get("/tax/money", requireRole("viewer"), async (req, res) => {
    const { year } = parse(taxMoneyQuery, req.query);
    const { today, taxYear } = await yearFor(db, companyOf(res).id, year);
    sendJson(res, await taxMoney(db, companyOf(res).id, { taxYear, today }));
  });
  router.get("/tax/money/settings", requireRole("viewer"), async (req, res) => {
    const { year } = parse(taxMoneyQuery, req.query);
    const { taxYear } = await yearFor(db, companyOf(res).id, year);
    sendJson(res, await getTaxMoneySettings(db, companyOf(res).id, taxYear));
  });
  router.put("/tax/money/settings", requireRole("accountant"), async (req, res) => {
    const body = parse(taxMoneySettingsBody, req.body);
    sendJson(res, await updateTaxMoneySettings(db, companyOf(res).id, body, actorOf(res)));
  });
  router.put("/tax/money/paid", requireRole("accountant"), async (req, res) => {
    const { taxYear, installment, paidOn } = parse(taxMoneyPaidBody, req.body);
    await setInstallmentPaid(db, companyOf(res).id, taxYear, installment, paidOn, actorOf(res));
    res.status(204).end();
  });
}
