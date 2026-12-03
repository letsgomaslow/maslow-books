import {
  accountRegister,
  type BooksDb,
  findDifferences,
  listReconciliationAccounts,
  markReconciled,
  type ReconciliationPeriod,
  reconciliationPeriods,
  setTypedStatementBalance,
  unmarkReconciled,
} from "@maslow/books-core";
import { type Request, Router } from "express";
import { sendJson } from "../json.ts";
import { parse, reconcileEndQuery, reconcileMarkBody, reconcileStatementBody, reconcileYearQuery } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

/**
 * The year of an end date the engine has already accepted (a write checks it first), for the periods the write
 * answers with.
 */
const yearOf = (endDate: string): number => Number(endDate.slice(0, 4));

const accountOf = (req: Request): string => String(req.params.sourceAccountId);

/**
 * Reconciliation (Plan 5 Task 9): the accounts, a year of an account's periods, a period's register and diff finder,
 * and the owner's writes (a typed statement balance, the reconciled mark). Every write answers with the year's
 * periods. Dates are read as plain text: the engine refuses a bad one or one no period ends on (400 `INVALID_DATE`).
 */
export function reconciliationRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  const yearPeriods = (companyId: string, sourceAccountId: string, endDate: string): Promise<ReconciliationPeriod[]> =>
    reconciliationPeriods(db, companyId, sourceAccountId, yearOf(endDate));
  // Before `/:sourceAccountId`, which would otherwise take "accounts" for an account id.
  router.get("/reconciliation/accounts", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await listReconciliationAccounts(db, companyOf(res).id));
  });
  router.get("/reconciliation/:sourceAccountId", requireRole("viewer"), async (req, res) => {
    const { year } = parse(reconcileYearQuery, req.query);
    sendJson(res, await reconciliationPeriods(db, companyOf(res).id, accountOf(req), year));
  });
  router.get("/reconciliation/:sourceAccountId/register", requireRole("viewer"), async (req, res) => {
    const { end } = parse(reconcileEndQuery, req.query);
    sendJson(res, await accountRegister(db, companyOf(res).id, accountOf(req), end));
  });
  router.get("/reconciliation/:sourceAccountId/differences", requireRole("viewer"), async (req, res) => {
    const { end } = parse(reconcileEndQuery, req.query);
    sendJson(res, await findDifferences(db, companyOf(res).id, accountOf(req), end));
  });
  router.put("/reconciliation/:sourceAccountId/statement", requireRole("bookkeeper"), async (req, res) => {
    const { endDate, endingCents } = parse(reconcileStatementBody, req.body);
    const at = { sourceAccountId: accountOf(req), endDate };
    await setTypedStatementBalance(db, companyOf(res).id, { ...at, endingCents }, actorOf(res));
    sendJson(res, await yearPeriods(companyOf(res).id, at.sourceAccountId, endDate));
  });
  router.post("/reconciliation/:sourceAccountId/reconciled", requireRole("bookkeeper"), async (req, res) => {
    const { endDate } = parse(reconcileMarkBody, req.body);
    await markReconciled(db, companyOf(res).id, { sourceAccountId: accountOf(req), endDate }, actorOf(res));
    sendJson(res, await yearPeriods(companyOf(res).id, accountOf(req), endDate));
  });
  router.delete("/reconciliation/:sourceAccountId/reconciled", requireRole("bookkeeper"), async (req, res) => {
    const { end } = parse(reconcileEndQuery, req.query);
    await unmarkReconciled(db, companyOf(res).id, { sourceAccountId: accountOf(req), endDate: end }, actorOf(res));
    sendJson(res, await yearPeriods(companyOf(res).id, accountOf(req), end));
  });
  return router;
}
