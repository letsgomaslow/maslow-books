import {
  type BooksDb,
  cardPaymentsCsv,
  listCardAccounts,
  listCardPayments,
  NotFoundError,
  previewCardPaid,
  recordCardPaid,
} from "@maslow/books-core";
import { Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { logErrorOf, redetect } from "../redetect.ts";
import { cardPaidBody, cardPaymentsQuery, parse } from "../schemas.ts";
import { actorOf, companyOf, priorPeriodOption, requireRole } from "../scope.ts";

/** `GET /card-payments`: the worksheet's rows and the cards the picker offers. */
export interface CardPaymentsBody {
  rows: Awaited<ReturnType<typeof listCardPayments>>;
  cards: Awaited<ReturnType<typeof listCardAccounts>>;
}

/** An unknown card or task: 404 in plain words (books-core's message names the id, which the owner never sees). */
async function plainNotFound<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof NotFoundError) {
      throw new ApiError(
        404,
        "NOT_FOUND",
        "That card or card payment is no longer in your books. Reload the worksheet.",
      );
    }
    throw e;
  }
}

/**
 * The card-payment worksheet (Plan 5 Task 13): its rows and cards, the same rows as CSV, what recording a card would
 * post (the confirm dialog's text, from the record's own plan) and recording it. The CSV path comes before the plain
 * one; no route here takes a parameter, so neither can swallow the other. Recording moves card-liability lines, so
 * cleanup tasks are detected again after it.
 */
export function cardPaymentRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/card-payments.csv", requireRole("viewer"), async (req, res) => {
    const { status } = parse(cardPaymentsQuery, req.query);
    const rows = await listCardPayments(db, companyOf(res).id, { status: status ?? "open" });
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="card-payments.csv"',
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(cardPaymentsCsv(rows));
  });
  router.get("/card-payments", requireRole("viewer"), async (req, res) => {
    const { status } = parse(cardPaymentsQuery, req.query);
    const companyId = companyOf(res).id;
    const body: CardPaymentsBody = {
      rows: await listCardPayments(db, companyId, { status: status ?? "open" }),
      cards: await listCardAccounts(db, companyId),
    };
    sendJson(res, body);
  });
  router.post("/card-payments/preview", requireRole("bookkeeper"), async (req, res) => {
    const input = parse(cardPaidBody, req.body);
    sendJson(res, await plainNotFound(() => previewCardPaid(db, companyOf(res).id, input, priorPeriodOption(res))));
  });
  router.post("/card-payments/paid", requireRole("bookkeeper"), async (req, res) => {
    const input = parse(cardPaidBody, req.body);
    const companyId = companyOf(res).id;
    const result = await plainNotFound(() =>
      recordCardPaid(db, companyId, input, actorOf(res), priorPeriodOption(res)),
    );
    await redetect(db, companyId, logErrorOf(req));
    sendJson(res, result);
  });
  return router;
}
