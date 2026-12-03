import {
  type BooksDb,
  balanceSheet,
  cashFlowAnalysis,
  incomeStatement,
  listPriorPeriodCorrections,
  priorPeriodCorrectionsCsv,
  trialBalance,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { correctionsQuery, parse, reportQuery, trialBalanceQuery } from "../schemas.ts";
import { companyOf, requireRole } from "../scope.ts";

export function reportRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  const reports = {
    "balance-sheet": balanceSheet,
    "profit-and-loss": incomeStatement,
    "cash-flow": cashFlowAnalysis,
  } as const;
  for (const [path, report] of Object.entries(reports)) {
    router.get(`/reports/${path}`, requireRole("viewer"), async (req, res) => {
      const { start, end, period, asOf } = parse(reportQuery, req.query);
      sendJson(res, await report(db, companyOf(res).id, { startDate: start, endDate: end, period, asOf }));
    });
  }
  router.get("/reports/trial-balance", requireRole("viewer"), async (req, res) => {
    sendJson(res, await trialBalance(db, companyOf(res).id, parse(trialBalanceQuery, req.query)));
  });
  router.get("/reports/prior-period-corrections", requireRole("viewer"), async (req, res) => {
    sendJson(res, await listPriorPeriodCorrections(db, companyOf(res).id, parse(correctionsQuery, req.query)));
  });
  router.get("/reports/prior-period-corrections.csv", requireRole("viewer"), async (req, res) => {
    const list = await listPriorPeriodCorrections(db, companyOf(res).id, parse(correctionsQuery, req.query));
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="prior-period-corrections.csv"',
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(priorPeriodCorrectionsCsv(list));
  });
  return router;
}
