import {
  archiveLedger,
  type BooksDb,
  createLedger,
  type LedgerNode,
  ledgerTree,
  localToday,
  trialBalance,
  updateLedger,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { ledgerCreateBody, ledgerUpdateBody, parse } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

export type BalancedNode = Omit<LedgerNode, "children"> & { balanceCents: bigint; children: BalancedNode[] };

/** Attach each ledger's balance on its normal side (a credit-normal ledger with credits reads positive). */
function withBalances(nodes: LedgerNode[], debitPositive: Map<string, bigint>): BalancedNode[] {
  return nodes.map((n) => {
    const raw = debitPositive.get(n.id) ?? 0n;
    return {
      ...n,
      balanceCents: n.normalSide === "credit" ? -raw : raw,
      children: withBalances(n.children, debitPositive),
    };
  });
}

export function ledgerRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });

  router.get("/ledgers", requireRole("viewer"), async (_req, res) => {
    const companyId = companyOf(res).id;
    const [tree, tb] = await Promise.all([
      ledgerTree(db, companyId),
      trialBalance(db, companyId, { asOf: localToday() }),
    ]);
    sendJson(res, withBalances(tree, new Map(tb.rows.map((r) => [r.ledgerId, r.debitCents - r.creditCents]))));
  });

  router.post("/ledgers", requireRole("bookkeeper"), async (req, res) => {
    sendJson(res, await createLedger(db, companyOf(res).id, parse(ledgerCreateBody, req.body), actorOf(res)), 201);
  });

  router.put("/ledgers/:id", requireRole("bookkeeper"), async (req, res) => {
    await updateLedger(db, companyOf(res).id, req.params.id, parse(ledgerUpdateBody, req.body), actorOf(res));
    sendJson(res, { id: req.params.id });
  });

  router.post("/ledgers/:id/archive", requireRole("bookkeeper"), async (req, res) => {
    await archiveLedger(db, companyOf(res).id, req.params.id, actorOf(res));
    sendJson(res, { id: req.params.id });
  });
  return router;
}
