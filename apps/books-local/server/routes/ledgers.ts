import {
  archiveLedger,
  type BooksDb,
  EntryValidationError,
  type LedgerInput,
  type LedgerNode,
  ledgerTree,
  NotFoundError,
  trialBalance,
  upsertLedgers,
} from "@maslow/books-core";
import { Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { ledgerCreateBody, ledgerUpdateBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

type BalancedNode = Omit<LedgerNode, "children"> & { balanceCents: bigint; children: BalancedNode[] };

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

function flatten(nodes: LedgerNode[]): LedgerNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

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

/** Mirror books are only written by the importer; the core's ledger upsert does not check that itself. */
function assertWritable(kind: "working" | "mirror"): void {
  if (kind === "mirror") throw new EntryValidationError("READ_ONLY_COMPANY", "The Mercury mirror is read-only");
}

export function ledgerRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });

  router.get("/ledgers", async (_req, res) => {
    const companyId = companyOf(res).id;
    const [tree, tb] = await Promise.all([
      ledgerTree(db, companyId),
      trialBalance(db, companyId, { asOf: todayUtc() }),
    ]);
    const balances = new Map(tb.rows.map((r) => [r.ledgerId, r.debitCents - r.creditCents]));
    sendJson(res, withBalances(tree, balances));
  });

  router.post("/ledgers", async (req, res) => {
    const { id: companyId, kind } = companyOf(res);
    assertWritable(kind);
    const input = parse(ledgerCreateBody, req.body);
    if (flatten(await ledgerTree(db, companyId)).some((l) => l.sortCode === input.sortCode)) {
      throw new ApiError(409, "LEDGER_EXISTS", `A ledger with code ${input.sortCode} already exists`);
    }
    const ids = await upsertLedgers(db, companyId, [input], ACTOR);
    sendJson(res, { id: ids.get(input.sortCode) }, 201);
  });

  router.put("/ledgers/:id", async (req, res) => {
    const { id: companyId, kind } = companyOf(res);
    assertWritable(kind);
    const patch = parse(ledgerUpdateBody, req.body);
    const existing = flatten(await ledgerTree(db, companyId)).find((l) => l.id === req.params.id);
    if (!existing) throw new NotFoundError(`Ledger ${req.params.id} not found`);
    const base: LedgerInput = {
      sortCode: existing.sortCode,
      extBooksId: existing.extBooksId ?? undefined,
      name: existing.name,
      type: existing.type,
      subType: existing.subType ?? "",
      normalSide: existing.normalSide,
    };
    await upsertLedgers(db, companyId, [{ ...base, ...patch }], ACTOR);
    sendJson(res, { id: existing.id });
  });

  router.post("/ledgers/:id/archive", async (req, res) => {
    await archiveLedger(db, companyOf(res).id, req.params.id, ACTOR);
    sendJson(res, { id: req.params.id });
  });
  return router;
}
