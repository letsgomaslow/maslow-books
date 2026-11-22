import { type BooksDb, balanceSheet, cashFlowAnalysis, incomeStatement, trialBalance } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, reportQuery, trialBalanceQuery } from "../schemas.ts";
import { companyOf } from "../scope.ts";

export function reportRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  const reports = {
    "balance-sheet": balanceSheet,
    "profit-and-loss": incomeStatement,
    "cash-flow": cashFlowAnalysis,
  } as const;
  for (const [path, report] of Object.entries(reports)) {
    router.get(`/reports/${path}`, async (req, res) => {
      const { start, end, period, asOf } = parse(reportQuery, req.query);
      sendJson(res, await report(db, companyOf(res).id, { startDate: start, endDate: end, period, asOf }));
    });
  }
  router.get("/reports/trial-balance", async (req, res) => {
    sendJson(res, await trialBalance(db, companyOf(res).id, parse(trialBalanceQuery, req.query)));
  });
  return router;
}
