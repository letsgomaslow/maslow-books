import { schema } from "@maslow/books-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

type Account = {
  sourceAccountId: string;
  name: string;
  ledgerId: string;
  kind: string;
  mismatchedOpen: number;
  noStatementOpen: number;
};
type Period = {
  month: string;
  endDate: string;
  ledgerCents: string;
  differenceCents: string | null;
  statement: { endingCents: string; source: string } | null;
  status: string;
};

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

async function checking(companyPath: (p: string) => string): Promise<Account> {
  const r = await call<Account[]>(h, "GET", companyPath("/reconciliation/accounts"));
  expect(r.status).toBe(200);
  const account = r.body.find((a) => a.name === "Mercury Checking");
  if (!account) throw new Error(`no Mercury Checking in ${r.body.map((a) => a.name).join(", ")}`);
  return account;
}

async function periods(account: Account, year = 2026): Promise<Period[]> {
  const r = await call<Period[]>(h, "GET", w(`/reconciliation/${account.sourceAccountId}?year=${year}`));
  expect(r.status).toBe(200);
  return r.body;
}

const periodEnding = (list: Period[], endDate: string): Period => {
  const hit = list.find((p) => p.endDate === endDate);
  if (!hit) throw new Error(`no period ending ${endDate}`);
  return hit;
};

describe("reconciliation routes", () => {
  it("lists accounts with mismatchedOpen and noStatementOpen", async () => {
    const account = await checking(w);
    expect(account).toMatchObject({ kind: "bank" });
    expect(typeof account.mismatchedOpen).toBe("number");
    expect(typeof account.noStatementOpen).toBe("number");
  });

  it("GET periods returns string cents", async () => {
    const list = await periods(await checking(w), 2026);
    const jan = periodEnding(list, "2026-01-31");
    expect(typeof jan.ledgerCents).toBe("string");
    expect(jan.ledgerCents).toMatch(/^-?\d+$/);
    expect(jan).toMatchObject({ month: "2026-01", statement: null, differenceCents: null, status: "noStatement" });
  });

  it("PUT statement then POST reconciled succeeds", async () => {
    const account = await checking(w);
    const path = (rest: string) => w(`/reconciliation/${account.sourceAccountId}${rest}`);
    const before = periodEnding(await periods(account), "2026-01-31");
    const put = await call<Period[]>(h, "PUT", path("/statement"), {
      endDate: "2026-01-31",
      endingCents: before.ledgerCents,
    });
    expect(put.status).toBe(200);
    expect(periodEnding(put.body, "2026-01-31")).toMatchObject({ status: "ready", differenceCents: "0" });
    const post = await call<Period[]>(h, "POST", path("/reconciled"), { endDate: "2026-01-31" });
    expect(post.status).toBe(200);
    expect(periodEnding(post.body, "2026-01-31")).toMatchObject({ status: "reconciled" });
    const del = await call<Period[]>(h, "DELETE", path("/reconciled?end=2026-01-31"));
    expect(del.status).toBe(200);
    expect(periodEnding(del.body, "2026-01-31")).toMatchObject({ status: "ready" });
    const cleared = await call<Period[]>(h, "PUT", path("/statement"), { endDate: "2026-01-31", endingCents: null });
    expect(periodEnding(cleared.body, "2026-01-31")).toMatchObject({ status: "noStatement" });
  });

  it("POST reconciled with a difference is 409 NOT_BALANCED", async () => {
    const account = await checking(w);
    const path = (rest: string) => w(`/reconciliation/${account.sourceAccountId}${rest}`);
    const feb = periodEnding(await periods(account), "2026-02-28");
    const typed = (BigInt(feb.ledgerCents) + 100n).toString();
    expect((await call(h, "PUT", path("/statement"), { endDate: "2026-02-28", endingCents: typed })).status).toBe(200);
    const r = await call<ErrorBody>(h, "POST", path("/reconciled"), { endDate: "2026-02-28" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("NOT_BALANCED");
    // The message never carries an amount.
    expect(r.body.error.message).not.toMatch(/\d/);
    await call(h, "PUT", path("/statement"), { endDate: "2026-02-28", endingCents: null });
  });

  it("a period with no statement can't be marked: 409 NO_STATEMENT", async () => {
    const account = await checking(w);
    const r = await call<ErrorBody>(h, "POST", w(`/reconciliation/${account.sourceAccountId}/reconciled`), {
      endDate: "2026-03-31",
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("NO_STATEMENT");
  });

  it("a typed balance where Mercury gives one is 409 STATEMENT_FROM_SOURCE", async () => {
    const account = await checking(w);
    await h.db.insert(schema.mercuryStatements).values({
      companyId: h.workingId,
      mercuryAccountId: "m-checking-test",
      endDate: "2026-04-30",
      ledgerId: account.ledgerId,
      endingCents: 0n,
      expectedCents: 0n,
    });
    const r = await call<ErrorBody>(h, "PUT", w(`/reconciliation/${account.sourceAccountId}/statement`), {
      endDate: "2026-04-30",
      endingCents: "100",
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("STATEMENT_FROM_SOURCE");
  });

  it("an unknown account is 404 UNKNOWN_ACCOUNT", async () => {
    const r = await call<ErrorBody>(h, "GET", w("/reconciliation/00000000-0000-0000-0000-000000000000?year=2026"));
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("UNKNOWN_ACCOUNT");
  });

  it("a date that isn't a date, or that no period ends on, is 400 INVALID_DATE", async () => {
    const account = await checking(w);
    const base = w(`/reconciliation/${account.sourceAccountId}`);
    const notADate = await call<ErrorBody>(h, "GET", `${base}/register?end=2026-02-30`);
    expect(notADate.status).toBe(400);
    expect(notADate.body.error).toMatchObject({ code: "INVALID_DATE" });
    const noPeriod = await call<ErrorBody>(h, "GET", `${base}/differences?end=2026-02-15`);
    expect(noPeriod.status).toBe(400);
    expect(noPeriod.body.error).toMatchObject({ code: "INVALID_DATE" });
    expect(noPeriod.body.error.message).not.toBe(notADate.body.error.message);
  });

  it("serves the register and the differences with string cents", async () => {
    const account = await checking(w);
    const base = w(`/reconciliation/${account.sourceAccountId}`);
    const register = await call<{ openingCents: string; closingCents: string; lines: unknown[] }>(
      h,
      "GET",
      `${base}/register?end=2026-02-28`,
    );
    expect(register.status).toBe(200);
    expect(register.body.closingCents).toMatch(/^-?\d+$/);
    expect(register.body.lines.length).toBeGreaterThan(0);
    const diff = await call<{ differenceCents: string | null; signReversed: boolean; suspects: unknown[] }>(
      h,
      "GET",
      `${base}/differences?end=2026-01-31`,
    );
    expect(diff.status).toBe(200);
    expect(diff.body).toMatchObject({ differenceCents: null, signReversed: false });
  });

  it("the mirror's writes are 409 READ_ONLY_COMPANY", async () => {
    const account = await checking(m);
    const base = m(`/reconciliation/${account.sourceAccountId}`);
    const writes = [
      await call<ErrorBody>(h, "PUT", `${base}/statement`, { endDate: "2026-01-31", endingCents: "0" }),
      await call<ErrorBody>(h, "POST", `${base}/reconciled`, { endDate: "2026-01-31" }),
      await call<ErrorBody>(h, "DELETE", `${base}/reconciled?end=2026-01-31`),
    ];
    for (const r of writes) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
    }
    // Reading the mirror's periods is allowed.
    expect((await call(h, "GET", `${base}?year=2026`)).status).toBe(200);
  });

  it("the dashboard's attention carries bankMismatch and noStatement", async () => {
    const r = await call<{ attention: { bankMismatch: number; noStatement: number } }>(
      h,
      "GET",
      w("/dashboard?from=2026-01-01&to=2026-01-31"),
    );
    expect(r.status).toBe(200);
    expect(typeof r.body.attention.bankMismatch).toBe("number");
    expect(typeof r.body.attention.noStatement).toBe("number");
  });
});
