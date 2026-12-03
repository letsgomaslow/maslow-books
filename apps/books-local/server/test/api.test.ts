import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, journalEntryId, startHarness, transactionEntryId } from "./helpers.ts";

interface Node {
  id: string;
  sortCode: string;
  name: string;
  type: string;
  balanceCents: string;
  children: Node[];
}

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

function flatten(nodes: Node[]): Node[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

async function ledgerByCode(code: string, company = w): Promise<Node> {
  const { body } = await call<Node[]>(h, "GET", company("/ledgers"));
  const found = flatten(body).find((n) => n.sortCode === code);
  if (!found) throw new Error(`no ledger ${code}`);
  return found;
}

describe("companies and transactions", () => {
  it("GET /api/companies returns both companies", async () => {
    const r = await call<{ id: string; name: string; kind: string }[]>(h, "GET", "/api/companies");
    expect(r.status).toBe(200);
    expect(r.body.map((c) => c.name)).toEqual(["Working books", "Mercury mirror"]);
  });

  it("GET /transactions returns cents as strings and total 8", async () => {
    const r = await call<{ rows: { amountCents: unknown; description: string }[]; total: number }>(
      h,
      "GET",
      w("/transactions"),
    );
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(8);
    const e2 = r.body.rows.find((x) => x.description.startsWith("E2"));
    expect(e2?.amountCents).toBe("50000");
  });

  it("filters, sorts and pages transactions", async () => {
    const r = await call<{ rows: { amountCents: string }[]; total: number }>(
      h,
      "GET",
      w("/transactions?sort=amountDesc&limit=2&offset=0&minCents=10000&review=unreviewed&badges=auto,manual&tab=bank"),
    );
    expect(r.status).toBe(200);
    expect(r.body.rows.length).toBeLessThanOrEqual(2);
  });

  it.each([
    ["minCents=abc"],
    ["maxCents=1.5"],
    ["sort=sideways"],
    ["from=2025-13-45"],
    ["to=yesterday"],
    ["limit=-1"],
    ["offset=1.5"],
    ["badges=auto,bogus"],
    ["tab=everything"],
    ["minCents=99999999999999999999"],
  ])("rejects bad query %s with 400", async (qs) => {
    const r = await call<ErrorBody>(h, "GET", w(`/transactions?${qs}`));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("unknown company is 404", async () => {
    const r = await call<ErrorBody>(h, "GET", "/api/companies/nope/transactions");
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("NOT_FOUND");
  });

  it("unknown entry is 404", async () => {
    const r = await call<ErrorBody>(h, "GET", w("/entries/no-such-entry"));
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("NOT_FOUND");
  });

  it("unknown api path is a JSON 404", async () => {
    const r = await call<ErrorBody>(h, "GET", "/api/nothing");
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("NOT_FOUND");
  });

  it("malformed JSON is 400", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/entries/review"), "{not json");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("entries", () => {
  it("GET /entries/:id returns detail with string cents and locked flag", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E4 Mercury Credit payment");
    const r = await call<{ entry: { locked: boolean }; lines: { amountCents: unknown }[] }>(
      h,
      "GET",
      w(`/entries/${id}`),
    );
    expect(r.status).toBe(200);
    expect(r.body.entry.locked).toBe(true);
    expect(r.body.lines.every((l) => typeof l.amountCents === "string")).toBe(true);
  });

  it("server rejects edits to locked entries", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E4 Mercury Credit payment");
    const meals = await ledgerByCode("55500");
    const r = await call<ErrorBody>(h, "PUT", w(`/entries/${id}/categorization`), {
      splits: [{ ledgerId: meals.id, amountCents: "30000" }],
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CLOSED_PERIOD");
  });

  it("mirror writes are refused", async () => {
    const id = await transactionEntryId(h.db, h.mirrorId, "E6");
    const r = await call<ErrorBody>(h, "POST", m("/entries/review"), { entryIds: [id], status: "reviewed" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
    const l = await call<ErrorBody>(h, "POST", m("/ledgers"), {
      sortCode: "99999",
      name: "Nope",
      type: "expense",
      subType: "operatingExpenses",
      normalSide: "debit",
    });
    expect(l.status).toBe(409);
    expect(l.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("splits that do not balance are 422 SPLITS_DO_NOT_BALANCE", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E6");
    const meals = await ledgerByCode("55500");
    const r = await call<ErrorBody>(h, "PUT", w(`/entries/${id}/categorization`), {
      splits: [{ ledgerId: meals.id, amountCents: "1" }],
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("SPLITS_DO_NOT_BALANCE");
  });

  it("recategorizes an open entry and reviews it", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E6");
    const meals = await ledgerByCode("55500");
    const put = await call(h, "PUT", w(`/entries/${id}/categorization`), {
      splits: [{ ledgerId: meals.id, amountCents: "2000", memo: "lunch" }],
    });
    expect(put.status).toBe(200);
    const detail = await call<{
      entry: { reviewStatus: string };
      lines: { ledgerCode: string; amountCents: string }[];
    }>(h, "GET", w(`/entries/${id}`));
    expect(detail.body.lines.some((l) => l.ledgerCode === "55500" && l.amountCents === "2000")).toBe(true);
    expect(detail.body.entry.reviewStatus).toBe("reviewed");
    const rev = await call<{ updated: number }>(h, "POST", w("/entries/review"), {
      entryIds: [id],
      status: "unreviewed",
    });
    expect(rev.status).toBe(200);
    expect(rev.body.updated).toBe(1);
  });

  it("PUT categorization marks reviewed and returns the prior state; restore undoes it", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E9");
    const before = await call<{
      entry: { reviewStatus: string };
      lines: { amountCents: string; bankTransactionId: string | null }[];
    }>(h, "GET", w(`/entries/${id}`));
    const meals = await ledgerByCode("55500");
    const bank = before.body.lines.filter((l) => l.bankTransactionId !== null);
    expect(bank).toHaveLength(1);
    const put = await call<{ prior: { entryId: string; reviewStatus: string; splits: { amountCents: string }[] } }>(
      h,
      "PUT",
      w(`/entries/${id}/categorization`),
      {
        splits: [
          { ledgerId: meals.id, amountCents: before.body.lines.find((l) => l.bankTransactionId === null)?.amountCents },
        ],
      },
    );
    expect(put.status).toBe(200);
    expect(put.body.prior).toMatchObject({ entryId: id, reviewStatus: before.body.entry.reviewStatus });
    expect(typeof put.body.prior.splits[0]?.amountCents).toBe("string");
    const after = await call<{ entry: { reviewStatus: string } }>(h, "GET", w(`/entries/${id}`));
    expect(after.body.entry.reviewStatus).toBe("reviewed");
    const back = await call(h, "POST", w(`/entries/${id}/categorization/restore`), put.body.prior);
    expect(back.status).toBe(204);
    const restored = await call<{ entry: { reviewStatus: string } }>(h, "GET", w(`/entries/${id}`));
    expect(restored.body.entry.reviewStatus).toBe(before.body.entry.reviewStatus);
  });

  it("restore validates its body", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/entries/x/categorization/restore"), { entryId: "x" });
    expect(r.status).toBe(400);
  });

  it("restore takes only a known method and review status (M8)", async () => {
    const id = await transactionEntryId(h.db, h.workingId, "E9");
    const prior = { entryId: id, splits: [{ ledgerId: "x", amountCents: "-100" }], reviewStatus: "unreviewed" };
    for (const bad of [
      { ...prior, method: "owner-approved" },
      { ...prior, method: null, reviewStatus: "approved" },
    ]) {
      const r = await call<ErrorBody>(h, "POST", w(`/entries/${id}/categorization/restore`), bad);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("validates the review body", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/entries/review"), { entryIds: [], status: "maybe" });
    expect(r.status).toBe(400);
  });
});

describe("journal entries and corrections", () => {
  it("lists journal entries with filters", async () => {
    const r = await call<{ rows: { amountCents: string }[]; total: number }>(
      h,
      "GET",
      w(
        "/journal-entries?creationSources=manual,transaction&ledgerType=expense&from=2025-01-01&to=2026-12-31&limit=50",
      ),
    );
    expect(r.status).toBe(200);
    expect(r.body.rows.every((x) => typeof x.amountCents === "string")).toBe(true);
  });

  it("posts, updates and deletes a manual entry", async () => {
    const cash = await ledgerByCode("1101");
    const sales = await ledgerByCode("41000");
    const lines = (cents: string) => [
      { ledgerId: cash.id, amountCents: cents },
      { ledgerId: sales.id, amountCents: `-${cents}` },
    ];
    const post = await call<{ id: string }>(h, "POST", w("/journal-entries"), {
      date: "2026-03-15",
      description: "Manual sale",
      lines: lines("1234567890123456"),
    });
    expect(post.status).toBe(201);
    const detail = await call<{ lines: { amountCents: string }[] }>(h, "GET", w(`/entries/${post.body.id}`));
    expect(detail.body.lines.map((l) => l.amountCents)).toContain("1234567890123456");
    const put = await call(h, "PUT", w(`/journal-entries/${post.body.id}`), {
      date: "2026-03-16",
      description: "Manual sale (edited)",
      lines: lines("500"),
    });
    expect(put.status).toBe(200);
    const del = await call(h, "DELETE", w(`/journal-entries/${post.body.id}`));
    expect(del.status).toBe(204);
    const gone = await call<ErrorBody>(h, "GET", w(`/entries/${post.body.id}`));
    expect(gone.status).toBe(404);
  });

  it("rejects an unbalanced manual entry with 422 and a locked date with 409", async () => {
    const cash = await ledgerByCode("1101");
    const sales = await ledgerByCode("41000");
    const bad = await call<ErrorBody>(h, "POST", w("/journal-entries"), {
      date: "2026-03-15",
      description: "x",
      lines: [
        { ledgerId: cash.id, amountCents: "100" },
        { ledgerId: sales.id, amountCents: "-90" },
      ],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("UNBALANCED");
    const locked = await call<ErrorBody>(h, "POST", w("/journal-entries"), {
      date: "2025-02-01",
      description: "x",
      lines: [
        { ledgerId: cash.id, amountCents: "100" },
        { ledgerId: sales.id, amountCents: "-100" },
      ],
    });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("CLOSED_PERIOD");
  });

  it("posts a prior-period correction against a locked entry", async () => {
    const e4 = await journalEntryId(h.db, h.workingId, "E4 Mercury Credit payment");
    const cash = await ledgerByCode("1101");
    const sales = await ledgerByCode("41000");
    const r = await call<{ id: string }>(h, "POST", w("/corrections"), {
      correctsEntryId: e4,
      lines: [
        { ledgerId: cash.id, amountCents: "100" },
        { ledgerId: sales.id, amountCents: "-100" },
      ],
      note: "fix",
    });
    expect(r.status).toBe(201);
    const detail = await call<{ entry: { priorPeriodCorrection: boolean; correctsEntryId: string } }>(
      h,
      "GET",
      w(`/entries/${r.body.id}`),
    );
    expect(detail.body.entry.correctsEntryId).toBe(e4);
  });

  it("a correction of an unknown entry is 404 NOT_FOUND", async () => {
    const cash = await ledgerByCode("1101");
    const sales = await ledgerByCode("41000");
    const r = await call<ErrorBody>(h, "POST", w("/corrections"), {
      correctsEntryId: "no-such-entry",
      lines: [
        { ledgerId: cash.id, amountCents: "100" },
        { ledgerId: sales.id, amountCents: "-100" },
      ],
      note: "fix",
    });
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("NOT_FOUND");
  });
});

describe("ledgers", () => {
  it("GET /ledgers returns the tree with string balances", async () => {
    const r = await call<Node[]>(h, "GET", w("/ledgers"));
    expect(r.status).toBe(200);
    const all = flatten(r.body);
    expect(all.every((n) => typeof n.balanceCents === "string")).toBe(true);
    // E1 100000 + E2 50000 - E4 30000 - E5 10000 - E7 15000 - E8 750 + E9 25000, plus the 100 correction above
    expect((await ledgerByCode("1101")).balanceCents).toBe("119350");
    // Credit-normal ledgers report on their natural side: Sales Revenue is E2 50000 plus the 100 credit-side correction line
    expect((await ledgerByCode("41000")).balanceCents).toBe("50100");
    // A liability with a credit balance (E3 40.25 + E6 20.00 on the card) reads positive; a debit balance reads negative.
    expect((await ledgerByCode("2101")).balanceCents).toBe("6025");
    expect((await ledgerByCode("21000")).balanceCents).toBe("-30000");
  });

  it("creates, edits and archives a ledger; refuses a duplicate code and a ledger with a balance", async () => {
    const create = await call<{ id: string }>(h, "POST", w("/ledgers"), {
      sortCode: "56000",
      name: "Travel",
      type: "expense",
      subType: "operatingExpenses",
      normalSide: "debit",
      openingBalanceCents: "0",
    });
    expect(create.status).toBe(201);
    const dup = await call<ErrorBody>(h, "POST", w("/ledgers"), {
      sortCode: "56000",
      name: "Travel again",
      type: "expense",
      subType: "operatingExpenses",
      normalSide: "debit",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("LEDGER_EXISTS");
    const put = await call(h, "PUT", w(`/ledgers/${create.body.id}`), { name: "Travel and Lodging" });
    expect(put.status).toBe(200);
    expect((await ledgerByCode("56000")).name).toBe("Travel and Lodging");
    const arch = await call(h, "POST", w(`/ledgers/${create.body.id}/archive`));
    expect(arch.status).toBe(200);
    const checking = await ledgerByCode("1101");
    const refused = await call<ErrorBody>(h, "POST", w(`/ledgers/${checking.id}/archive`));
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toMatch(/^LEDGER_/);
    const missing = await call<ErrorBody>(h, "PUT", w("/ledgers/nope"), { name: "x" });
    expect(missing.status).toBe(404);
  });
});

describe("ledger update fields deferred to Plan 3", () => {
  it("a parent code the business doesn't have, or one that makes a loop, is 422, not a 500", async () => {
    const travel = { name: "T", type: "expense", subType: "operatingExpenses", normalSide: "debit" };
    const meals = await ledgerByCode("55500");
    const unknown = await call<ErrorBody>(h, "POST", w("/ledgers"), {
      ...travel,
      sortCode: "56100",
      parentKey: "no-such-code",
    });
    expect([unknown.status, unknown.body.error]).toEqual([
      422,
      { code: "UNKNOWN_LEDGER", message: 'Unknown parentKey "no-such-code" for ledger 56100' },
    ]);
    for (const [parentKey, code] of [
      ["no-such-code", "UNKNOWN_LEDGER"],
      ["55500", "LEDGER_PARENT_LOOP"],
    ]) {
      const r = await call<ErrorBody>(h, "PUT", w(`/ledgers/${meals.id}`), { parentKey });
      expect([r.status, r.body.error.code]).toEqual([422, code]);
    }
  });

  it("PUT /ledgers/:id ignores openingBalanceCents and financialAccountType (stripped, like any unknown field)", async () => {
    const meals = await ledgerByCode("55500");
    const full = flatten((await call<(Node & Record<string, unknown>)[]>(h, "GET", w("/ledgers"))).body);
    const before = full.find((n) => n.id === meals.id) as Node & Record<string, unknown>;
    const put = await call(h, "PUT", w(`/ledgers/${meals.id}`), {
      name: "Meals and Entertainment",
      openingBalanceCents: "5000",
      financialAccountType: "creditCard",
    });
    expect(put.status).toBe(200);
    const after = flatten((await call<(Node & Record<string, unknown>)[]>(h, "GET", w("/ledgers"))).body).find(
      (n) => n.id === meals.id,
    ) as Node & Record<string, unknown>;
    expect(after.name).toBe("Meals and Entertainment");
    expect(after.openingBalanceCents).toBe(before.openingBalanceCents);
    expect(after.financialAccountType).toBe(before.financialAccountType);
  });
});

describe("reports, lines and dashboard", () => {
  const range = "start=2025-01-01&end=2026-03-31&period=quarterly";

  interface Row {
    name: string;
    amounts: unknown[];
    totalAmounts: unknown[];
    children: Row[];
  }

  it.each([["balance-sheet"], ["profit-and-loss"]])("%s returns a tree with string cents", async (name) => {
    const r = await call<{ columns: unknown[]; rows: Row[] }>(h, "GET", w(`/reports/${name}?${range}`));
    expect(r.status).toBe(200);
    expect(r.body.columns.length).toBe(5);
    expect(r.body.rows.length).toBeGreaterThan(0);
    const walk = (rows: Row[]) =>
      rows.forEach((row) => {
        expect(row.amounts.every((a) => typeof a === "string")).toBe(true);
        expect(row.totalAmounts.every((a) => typeof a === "string")).toBe(true);
        walk(row.children);
      });
    walk(r.body.rows);
  });

  it("cash-flow and trial-balance return string cents", async () => {
    const cf = await call<{ startingBalances: { balances: unknown[] }[] }>(h, "GET", w(`/reports/cash-flow?${range}`));
    expect(cf.status).toBe(200);
    expect(cf.body.startingBalances[0]?.balances.every((b) => typeof b === "string")).toBe(true);
    const tb = await call<{ rows: { debitCents: unknown }[]; totalDebits: unknown; totalCredits: unknown }>(
      h,
      "GET",
      w("/reports/trial-balance?asOf=2026-03-31"),
    );
    expect(tb.status).toBe(200);
    expect(typeof tb.body.totalDebits).toBe("string");
    expect(tb.body.totalDebits).toBe(tb.body.totalCredits);
  });

  it("validates report params", async () => {
    expect(
      (await call(h, "GET", w("/reports/balance-sheet?start=2025-01-01&end=2026-03-31&period=weekly"))).status,
    ).toBe(400);
    expect((await call(h, "GET", w("/reports/profit-and-loss?start=2025-01-01"))).status).toBe(400);
    expect((await call(h, "GET", w("/reports/trial-balance"))).status).toBe(400);
  });

  it("line-entries returns running balances as strings", async () => {
    const checking = await ledgerByCode("1101");
    const r = await call<{ rows: { debitCents: string; runningBalanceCents: string }[]; openingBalanceCents: string }>(
      h,
      "GET",
      w(`/line-entries?from=2025-01-01&to=2026-12-31&ledgerId=${checking.id}&includeDescendants=true&limit=100`),
    );
    expect(r.status).toBe(200);
    expect(typeof r.body.openingBalanceCents).toBe("string");
    expect(r.body.rows.length).toBeGreaterThan(0);
    expect(typeof r.body.rows[0]?.runningBalanceCents).toBe("string");
    expect((await call(h, "GET", w("/line-entries?from=2025-01-01"))).status).toBe(400);
    expect((await call(h, "GET", w("/line-entries?from=2025-01-01&to=2026-01-01&ledgerId=zzz"))).status).toBe(404);
  });

  it("line-entries cashMovement=true drops lines in entries that move no cash", async () => {
    const card = await ledgerByCode("2101");
    const path = `/line-entries?from=2025-01-01&to=2026-12-31&ledgerId=${card.id}`;
    const every = await call<{ total: number }>(h, "GET", w(path));
    const cash = await call<{ total: number }>(h, "GET", w(`${path}&cashMovement=true`));
    expect(every.status).toBe(200);
    expect(cash.status).toBe(200);
    // Card purchases (Dr expense, Cr Card) touch no cash ledger.
    expect(every.body.total).toBeGreaterThan(0);
    expect(cash.body.total).toBe(0);
    expect((await call(h, "GET", w(`${path}&cashMovement=yes`))).status).toBe(400);
  });

  it("dashboard returns string cents", async () => {
    const r = await call<{ cash: { netCents: unknown } }>(h, "GET", w("/dashboard?from=2026-01-01&to=2026-03-31"));
    expect(r.status).toBe(200);
    expect(typeof r.body.cash.netCents).toBe("string");
    expect((await call(h, "GET", w("/dashboard?from=2026-01-01"))).status).toBe(400);
  });

  it("dashboard takes compare=sameDays and refuses other values", async () => {
    const q = "/dashboard?from=2026-01-01&to=2026-01-31";
    const r = await call<{ prior: { from: string; to: string } }>(h, "GET", w(`${q}&compare=sameDays`));
    expect(r.status).toBe(200);
    expect(r.body.prior).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect((await call(h, "GET", w(`${q}&compare=weekly`))).status).toBe(400);
  });
});

describe("tasks and close", () => {
  it("refreshes, lists and updates cleanup tasks", async () => {
    const refresh = await call<{ open: { id: string }[] }>(h, "POST", w("/tasks/refresh"), { asOf: "2026-03-31" });
    expect(refresh.status).toBe(200);
    const list = await call<{ id: string; status: string }[]>(h, "GET", w("/tasks?status=open"));
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThan(0);
    const first = list.body[0];
    const patch = await call(h, "PATCH", w(`/tasks/${first?.id}`), { status: "dismissed" });
    expect(patch.status).toBe(200);
    expect((await call(h, "PATCH", w("/tasks/nope"), { status: "open" })).status).toBe(404);
    expect((await call(h, "PATCH", w(`/tasks/${first?.id}`), { status: "bogus" })).status).toBe(400);
    expect((await call(h, "POST", w("/tasks/refresh"), { asOf: "soon" })).status).toBe(400);
    expect((await call(h, "POST", w("/tasks/refresh"))).status).toBe(200);
  });

  it("refresh on the mirror is refused with 409 READ_ONLY_COMPANY", async () => {
    const r = await call<ErrorBody>(h, "POST", m("/tasks/refresh"), { asOf: "2026-03-31" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
    expect((await call<unknown[]>(h, "GET", m("/tasks"))).body).toEqual([]);
  });

  it("close checklist lists items and POST /close blocked returns 409 with items", async () => {
    const cl = await call<{ canClose: boolean; items: { key: string }[] }>(
      h,
      "GET",
      w("/close/checklist?date=2026-03-31"),
    );
    expect(cl.status).toBe(200);
    expect(cl.body.canClose).toBe(false);
    const r = await call<ErrorBody & { error: { details: { items: { ok: boolean }[] } } }>(h, "POST", w("/close"), {
      date: "2026-03-31",
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CLOSE_BLOCKED");
    expect(r.body.error.details.items.some((i) => !i.ok)).toBe(true);
  });

  it("refuses closing backwards and reopening forwards", async () => {
    const back = await call<ErrorBody>(h, "POST", w("/close"), { date: "2025-06-30" });
    expect(back.status).toBe(409);
    expect(back.body.error.code).toBe("CLOSE_NOT_FORWARD");
    const fwd = await call<ErrorBody>(h, "POST", w("/close/reopen"), { date: "2026-06-30" });
    expect(fwd.status).toBe(409);
    expect(fwd.body.error.code).toBe("CLOSE_NOT_BACKWARD");
    expect((await call(h, "POST", w("/close"), { date: "2026-02-30" })).status).toBe(400);
  });

  it("reopens the books backwards", async () => {
    const r = await call<{ closeDate: string }>(h, "POST", w("/close/reopen"), { date: "2025-11-30" });
    expect(r.status).toBe(200);
    expect(r.body.closeDate).toBe("2025-11-30");
    const companies = await call<{ id: string; closeDate: string }[]>(h, "GET", "/api/companies");
    expect(companies.body.find((c) => c.id === h.workingId)?.closeDate).toBe("2025-11-30");
  });
});
