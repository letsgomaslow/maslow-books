import { createCompany } from "@maslow/books-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
let acme: string;
beforeAll(async () => {
  h = await startHarness();
  const created = await call<{ id: string }>(h, "POST", "/api/companies", {
    name: "Acme",
    booksStartDate: "2026-01-01",
  });
  acme = created.body.id;
});
afterAll(async () => {
  await h.close();
});

interface AccountJson {
  id: string;
  name: string;
  kind: string | null;
  accountClass: string;
  ledgerCode: string | null;
  balanceCents: string;
  last4: string | null;
  lastImport: null;
  startingBalance: { date: string; amountCents: string; shared: boolean } | null;
}

const a = (path: string) => `/api/companies/${acme}${path}`;

describe("source accounts", () => {
  it("POST creates an account with its ledger and opening balance; GET lists it", async () => {
    const r = await call<AccountJson>(h, "POST", a("/source-accounts"), {
      name: "Amex",
      kind: "creditCard",
      last4: "4242",
      openingBalance: { date: "2026-01-01", amountCents: "80000" },
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      name: "Amex",
      kind: "creditCard",
      accountClass: "card",
      ledgerCode: "2101",
      balanceCents: "80000",
      last4: "4242",
      lastImport: null,
      startingBalance: { date: "2026-01-01", amountCents: "80000", shared: false },
    });
    const list = await call<AccountJson[]>(h, "GET", a("/source-accounts"));
    expect(list.body.map((x) => x.name)).toEqual(["Amex"]);
  });

  it("PUT renames and clears the opening balance", async () => {
    const created = await call<AccountJson>(h, "POST", a("/source-accounts"), {
      name: "Checking",
      kind: "checking",
      openingBalance: { date: "2026-01-01", amountCents: "1000" },
    });
    const r = await call<AccountJson>(h, "PUT", a(`/source-accounts/${created.body.id}`), {
      name: "Main checking",
      openingBalance: null,
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "Main checking", balanceCents: "0" });
  });

  it.each([
    [{ name: "x", kind: "brokerage" }, "kind"],
    [{ name: "x", kind: "checking", last4: "12" }, "last4"],
    [{ name: " ", kind: "checking" }, "name"],
    [{ name: "x", kind: "checking", openingBalance: { date: "2026-13-01", amountCents: "1" } }, "openingBalance.date"],
  ])("POST refuses %j with 400 naming %s", async (body, path) => {
    const r = await call<ErrorBody & { error: { details: { issues: { path: string }[] } } }>(
      h,
      "POST",
      a("/source-accounts"),
      body,
    );
    expect(r.status).toBe(400);
    expect(r.body.error.details.issues.map((i) => i.path)).toContain(path);
  });

  it("the mirror refuses (409), Mercury accounts list with their class, unknown ids are 404", async () => {
    const mirror = await call<ErrorBody>(h, "POST", `/api/companies/${h.mirrorId}/source-accounts`, {
      name: "x",
      kind: "checking",
    });
    expect(mirror.status).toBe(409);
    expect(mirror.body.error.code).toBe("READ_ONLY_COMPANY");
    const working = await call<AccountJson[]>(h, "GET", `/api/companies/${h.workingId}/source-accounts`);
    expect(working.body.find((x) => x.name === "Mercury Credit")?.accountClass).toBe("card");
    const missing = await call<ErrorBody>(h, "PUT", a("/source-accounts/nope"), { name: "x" });
    expect(missing.status).toBe(404);
  });

  it("an opening balance in a closed period is 409 CLOSED_PERIOD; with no 80100 it is 409 MISSING_OPENING_LEDGER", async () => {
    const opening = { date: "2025-06-01", amountCents: "100" };
    const closed = await call<ErrorBody>(h, "POST", `/api/companies/${h.workingId}/source-accounts`, {
      name: "Savings",
      kind: "savings",
      openingBalance: opening,
    });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe("CLOSED_PERIOD");
    const { id } = await createCompany(h.db, { name: "Bare", booksStartDate: "2025-01-01" });
    const bare = await call<ErrorBody>(h, "POST", `/api/companies/${id}/source-accounts`, {
      name: "Savings",
      kind: "savings",
      openingBalance: opening,
    });
    expect(bare.status).toBe(409);
    expect(bare.body.error.code).toBe("MISSING_OPENING_LEDGER");
  });

  it("GET …/starting-balance-fix answers the fix with string cents, or null", async () => {
    const created = await call<AccountJson>(h, "POST", a("/source-accounts"), { name: "Savings", kind: "savings" });
    const fixUrl = a(`/source-accounts/${created.body.id}/starting-balance-fix`);
    const none = await call<null>(h, "GET", fixUrl);
    expect(none.status).toBe(200);
    expect(none.body).toBeNull();
    for (const endDate of ["2026-01-31", "2026-02-28"]) {
      const typed = await call(h, "PUT", a(`/reconciliation/${created.body.id}/statement`), {
        endDate,
        endingCents: "100000",
      });
      expect(typed.status).toBe(200);
    }
    const fix = await call(h, "GET", fixUrl);
    expect(fix.status).toBe(200);
    expect(fix.body).toEqual({
      sourceAccountId: created.body.id,
      accountName: "Savings",
      accountClass: "bank",
      date: "2025-12-31",
      amountCents: "100000",
      currentCents: null,
      differenceCents: "-100000",
      lockedThrough: null,
    });
  });

  it("an unknown account is 404, and so is any account that can't be reconciled (a loan)", async () => {
    const loan = await call<AccountJson>(h, "POST", a("/source-accounts"), { name: "Loan", kind: "loan" });
    for (const id of ["nope", loan.body.id]) {
      const r = await call<ErrorBody>(h, "GET", a(`/source-accounts/${id}/starting-balance-fix`));
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe("UNKNOWN_ACCOUNT");
    }
  });
});
