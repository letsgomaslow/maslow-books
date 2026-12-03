import { postEntry, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CARD_PAYMENT_ERRORS } from "../errors.ts";
import { cardPaymentRoutes } from "../routes/card-payments.ts";
import { call, callAs, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
  // The fixture's card is Mercury-origin, so the statement guard would refuse it (nothing loaded). These tests are about
  // the worksheet's routes, so the card starts as a file-imported one; the guard's own tests map it to Mercury.
  await h.db
    .update(schema.sourceAccounts)
    .set({ origin: "csv" })
    .where(eq(schema.sourceAccounts.companyId, h.workingId));
  // Detection raises E4's card-payment task (a closed 2025 payment booked to Credit Cards Payable).
  await call(h, "POST", `/api/companies/${h.workingId}/tasks/refresh`, { asOf: "2026-03-31" });
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

interface Worksheet {
  rows: { taskId: string; status: string; date: string; amountCents: string; locked: boolean; movedTo: unknown }[];
  cards: { sourceAccountId: string; name: string; rowsInBooks: number }[];
}

async function worksheet(status = "open"): Promise<Worksheet> {
  const r = await call<Worksheet>(h, "GET", w(`/card-payments?status=${status}`));
  expect(r.status).toBe(200);
  return r.body;
}

async function e4AndCard() {
  const { rows, cards } = await worksheet("all");
  const card = cards.find((c) => c.name === "Mercury Credit");
  const row = rows.find((r) => r.date === "2025-08-01");
  if (!card || !row) throw new Error("fixture has no E4 row or Mercury Credit card");
  return { taskId: row.taskId, card: card.sourceAccountId };
}

describe("GET /card-payments", () => {
  it("GET lists rows", async () => {
    const { rows, cards } = await worksheet();
    expect(rows).toEqual([
      expect.objectContaining({
        status: "open",
        date: "2025-08-01",
        amountCents: "-30000",
        description: "Mercury Credit",
        sourceAccountName: "Mercury Checking",
        liabilityLedgerName: "Credit Cards Payable",
        locked: true,
        payeeGroup: "MERCURY CREDIT",
        paidCard: null,
        movedTo: null,
        counterparts: [],
      }),
    ]);
    expect(cards).toEqual([expect.objectContaining({ name: "Mercury Credit", rowsInBooks: expect.any(Number) })]);
  });

  it("rejects an unknown status with 400", async () => {
    const r = await call<ErrorBody>(h, "GET", w("/card-payments?status=done"));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("CSV download has the header", async () => {
    const res = await fetch(`${h.base}${w("/card-payments.csv")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="card-payments.csv"');
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe(
      "Date,Paid,Description,From account,Counterparty,Mercury kind,Mercury category,Card last 4,Booked to,Status,Paid card",
    );
    expect(text.split("\r\n")[1]).toMatch(/^2025-08-01,300\.00,Mercury Credit,Mercury Checking,/);
  });

  it("the mirror lists its rows too (reads are allowed)", async () => {
    expect((await call(h, "GET", m("/card-payments"))).status).toBe(200);
  });
});

describe("POST /card-payments/preview", () => {
  it("says what recording would post, and writes nothing", async () => {
    const { taskId, card } = await e4AndCard();
    const r = await call(h, "POST", w("/card-payments/preview"), { taskIds: [taskId], cardSourceAccountId: card });
    expect(r.status).toBe(200);
    expect(r.body).toEqual([
      {
        taskId,
        action: "correct",
        date: "2026-01-01",
        targetLedger: { id: expect.any(String), name: "Card" },
        liabilityLines: [{ ledgerName: "Credit Cards Payable", amountCents: "30000" }],
      },
    ]);
    expect((await worksheet()).rows).toHaveLength(1);
  });

  it("refuses an account that isn't a card in plain words", async () => {
    const { taskId } = await e4AndCard();
    const accounts = await call<{ id: string; name: string }[]>(h, "GET", w("/source-accounts"));
    const checking = accounts.body.find((a) => a.name === "Mercury Checking")?.id;
    const r = await call<ErrorBody>(h, "POST", w("/card-payments/preview"), {
      taskIds: [taskId],
      cardSourceAccountId: checking,
    });
    expect(r.status).toBe(422);
    expect(r.body.error).toEqual({ code: "NOT_A_CARD", message: CARD_PAYMENT_ERRORS.NOT_A_CARD.message });
  });

  it("an unknown card is 404 with no id in the message", async () => {
    const { taskId } = await e4AndCard();
    const r = await call<ErrorBody>(h, "POST", w("/card-payments/preview"), {
      taskIds: [taskId],
      cardSourceAccountId: "no-such-card",
    });
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("NOT_FOUND");
    expect(r.body.error.message).not.toContain("no-such-card");
  });

  it("rejects an empty selection or an unknown field with 400", async () => {
    const { card } = await e4AndCard();
    for (const body of [
      { taskIds: [], cardSourceAccountId: card },
      { taskIds: ["t"], cardSourceAccountId: card, x: 1 },
    ]) {
      const r = await call<ErrorBody>(h, "POST", w("/card-payments/preview"), body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("POST /card-payments/paid", () => {
  it("the mirror is 409", async () => {
    const body = { taskIds: ["t"], cardSourceAccountId: "c" };
    for (const path of ["/card-payments/paid", "/card-payments/preview"]) {
      const r = await call<ErrorBody>(h, "POST", m(path), body);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
    }
  });

  it("a closed month's payment is 403 for a bookkeeper, on the preview too; an accountant may preview it", async () => {
    const { taskId, card } = await e4AndCard();
    const body = { taskIds: [taskId], cardSourceAccountId: card };
    const routes = cardPaymentRoutes(h.db);
    for (const path of ["/card-payments/preview", "/card-payments/paid"]) {
      const r = await callAs<ErrorBody>("bookkeeper", routes, "POST", w(path), body);
      expect(r).toEqual({
        status: 403,
        body: {
          error: {
            code: "PRIOR_PERIOD_NOT_ALLOWED",
            message: "Only an accountant or the owner can post or undo a correction for a closed month.",
          },
        },
      });
    }
    expect((await worksheet()).rows).toHaveLength(1);
    const ok = await callAs<{ action: string }[]>("accountant", routes, "POST", w("/card-payments/preview"), body);
    expect([ok.status, ok.body[0]?.action]).toEqual([200, "correct"]);
  });

  it("POST paid returns counts", async () => {
    const { taskId, card } = await e4AndCard();
    const r = await call(h, "POST", w("/card-payments/paid"), { taskIds: [taskId], cardSourceAccountId: card });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ corrected: 1, recategorized: 0, unchanged: 0 });
    expect((await worksheet()).rows).toEqual([]);
    expect((await worksheet("all")).rows).toEqual([
      expect.objectContaining({
        taskId,
        status: "resolved",
        paidCard: { sourceAccountId: card, name: "Mercury Credit" },
        movedTo: { ledgerId: expect.any(String), name: "Card" },
      }),
    ]);
  });

  it("recording a done task again is 409 in plain words", async () => {
    const { taskId, card } = await e4AndCard();
    const r = await call<ErrorBody>(h, "POST", w("/card-payments/paid"), {
      taskIds: [taskId],
      cardSourceAccountId: card,
    });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "TASK_NOT_OPEN", message: CARD_PAYMENT_ERRORS.TASK_NOT_OPEN.message });
  });

  it("every refusal has plain words with no code in them", () => {
    for (const [code, { message }] of Object.entries(CARD_PAYMENT_ERRORS)) {
      expect(message).not.toContain(code);
      expect(message).not.toMatch(/[A-Z]{2,}_[A-Z]/);
    }
  });
});

describe("an accountant", () => {
  it("may record a closed month's payment", async () => {
    const own = await startHarness();
    try {
      await own.db.update(schema.sourceAccounts).set({ origin: "csv" });
      const base = `/api/companies/${own.workingId}`;
      await call(own, "POST", `${base}/tasks/refresh`, { asOf: "2026-03-31" });
      const { rows, cards } = (await call<Worksheet>(own, "GET", `${base}/card-payments`)).body;
      expect(rows[0]?.locked).toBe(true);
      const body = { taskIds: [rows[0]?.taskId], cardSourceAccountId: cards[0]?.sourceAccountId };
      const r = await callAs("accountant", cardPaymentRoutes(own.db), "POST", `${base}/card-payments/paid`, body);
      expect(r).toEqual({ status: 200, body: { corrected: 1, recategorized: 0, unchanged: 0 } });
    } finally {
      await own.close();
    }
  });
});

describe("a counterpart booked elsewhere (final fix wave C-I2)", () => {
  /** A bank-feed entry on the account whose ledger is `bank`, the other side on `other`. */
  async function bankEntry(bank: string, other: string, date: string, cents: bigint): Promise<string> {
    const { ledgers, sourceAccounts, bankTransactions } = schema;
    const ledger = async (code: string) => {
      const [l] = await h.db
        .select({ id: ledgers.id })
        .from(ledgers)
        .where(and(eq(ledgers.companyId, h.workingId), eq(ledgers.sortCode, code)));
      if (!l) throw new Error(`fixture changed: no ${code}`);
      return l.id;
    };
    const [sa] = await h.db
      .select({ id: sourceAccounts.id })
      .from(sourceAccounts)
      .where(and(eq(sourceAccounts.companyId, h.workingId), eq(sourceAccounts.ledgerId, await ledger(bank))));
    const [bt] = await h.db
      .insert(bankTransactions)
      .values({ companyId: h.workingId, sourceAccountId: sa?.id ?? "", amountCents: cents, description: "Card pay" })
      .returning({ id: bankTransactions.id });
    const lines = [
      { ledgerId: await ledger(bank), amountCents: cents, bankTransactionId: bt?.id ?? "" },
      { ledgerId: await ledger(other), amountCents: -cents },
    ];
    const { id } = await postEntry(
      h.db,
      h.workingId,
      { date, description: "Card pay", creationSource: "transaction", lines },
      "test",
    );
    return id;
  }

  it("preview and record are 409 in plain words, with no id, and nothing is recorded", async () => {
    const entryId = await bankEntry("1101", "21000", "2026-02-16", -12000n);
    await bankEntry("2101", "32200", "2026-02-18", 12000n);
    await call(h, "POST", w("/tasks/refresh"), { asOf: "2026-03-31" });
    const { rows, cards } = await worksheet();
    const row = rows.find((r) => r.date === "2026-02-16");
    const card = cards.find((c) => c.name === "Mercury Credit");
    if (!row || !card) throw new Error("no open payment row or card");
    const input = { taskIds: [row.taskId], cardSourceAccountId: card.sourceAccountId };
    const expected = {
      code: "COUNTERPART_BOOKED_ELSEWHERE",
      message: CARD_PAYMENT_ERRORS.COUNTERPART_BOOKED_ELSEWHERE.message,
    };
    for (const path of ["/card-payments/preview", "/card-payments/paid"]) {
      const r = await call<ErrorBody>(h, "POST", w(path), input);
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual(expected);
      expect(r.body.error.message).not.toContain(row.taskId);
      expect(r.body.error.message).not.toContain(entryId);
    }
    expect((await worksheet()).rows.map((r) => r.taskId)).toContain(row.taskId);
  });
  it("a card whose Mercury statements cover the payment's date is 409 in plain words on preview and record", async () => {
    const entryId = await bankEntry("1101", "21000", "2026-02-20", -9100n);
    await call(h, "POST", w("/tasks/refresh"), { asOf: "2026-03-31" });
    const { rows, cards } = await worksheet();
    const row = rows.find((r) => r.date === "2026-02-20");
    const card = cards.find((c) => c.name === "Mercury Credit");
    if (!row || !card) throw new Error("no open payment row or card");
    const { ledgers, mercuryStatements } = schema;
    const [cardLedger] = await h.db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, h.workingId), eq(ledgers.sortCode, "2101")));
    await h.db.insert(mercuryStatements).values({
      companyId: h.workingId,
      mercuryAccountId: "m-card",
      endDate: "2026-02-28",
      ledgerId: cardLedger?.id ?? "",
      endingCents: 0n,
      expectedCents: 0n,
    });
    const input = { taskIds: [row.taskId], cardSourceAccountId: card.sourceAccountId };
    const expected = {
      code: "CARD_STATEMENTS_ALREADY_BALANCE",
      message: CARD_PAYMENT_ERRORS.CARD_STATEMENTS_ALREADY_BALANCE.message,
    };
    for (const path of ["/card-payments/preview", "/card-payments/paid"]) {
      const r = await call<ErrorBody>(h, "POST", w(path), input);
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual(expected);
      expect(r.body.error.message).not.toContain(row.taskId);
      expect(r.body.error.message).not.toContain(entryId);
    }
    expect((await worksheet()).rows.map((r) => r.taskId)).toContain(row.taskId);
  });
  it("a Mercury-linked card with no stored statements is 409 in plain words on preview and record", async () => {
    const { rows, cards } = await worksheet();
    const row = rows.find((r) => r.date === "2026-02-20");
    const card = cards.find((c) => c.name === "Mercury Credit");
    if (!row || !card) throw new Error("no open payment row or card");
    const { mercuryAccounts, mercuryStatements } = schema;
    await h.db.delete(mercuryStatements).where(eq(mercuryStatements.companyId, h.workingId));
    await h.db.insert(mercuryAccounts).values({
      companyId: h.workingId,
      mercuryAccountId: "m-card",
      source: "credit",
      name: "Mercury Credit",
      sourceAccountId: card.sourceAccountId,
      mapping: "user",
    });
    const input = { taskIds: [row.taskId], cardSourceAccountId: card.sourceAccountId };
    const expected = {
      code: "CARD_STATEMENTS_NOT_LOADED",
      message: CARD_PAYMENT_ERRORS.CARD_STATEMENTS_NOT_LOADED.message,
    };
    // The owner is sent to what exists: Sync brings statements in.
    expect(expected.message).toBe(
      "Sync brings in this card's statements from Mercury. Sync first, so the app can check whether this payment belongs to it.",
    );
    for (const path of ["/card-payments/preview", "/card-payments/paid"]) {
      const r = await call<ErrorBody>(h, "POST", w(path), input);
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual(expected);
    }
    expect((await worksheet()).rows.map((r) => r.taskId)).toContain(row.taskId);
  });
});
