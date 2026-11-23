import { createMemorySecretStore, listSourceAccounts, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type MercuryMock, startMercuryMock } from "../../../../packages/books-core/test/support/mock-server.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
const { bankTransactions } = schema;
type Account = {
  mercuryAccountId: string;
  sourceAccountId: string | null;
  mapping: string | null;
  syncState: string;
  statusText: string;
  cardSign: string | null;
};

let h: Harness;
let mock: MercuryMock;

beforeAll(async () => {
  mock = await startMercuryMock();
  h = await startHarness({ secrets: createMemorySecretStore(), mercury: { baseUrl: mock.baseUrl } });
});
afterAll(async () => {
  await h.close();
  await mock.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

async function sourceId(name: string): Promise<string> {
  const found = (await listSourceAccounts(h.db, h.workingId)).find((a) => a.name === name);
  if (!found) throw new Error(`no source account ${name}`);
  return found.id;
}

async function checkingTransactions() {
  const rows = await h.db
    .select({ id: bankTransactions.extBankId, cents: bankTransactions.amountCents })
    .from(bankTransactions)
    .where(
      and(
        eq(bankTransactions.companyId, h.workingId),
        eq(bankTransactions.sourceAccountId, await sourceId("Mercury Checking")),
      ),
    );
  return rows.map((r) => ({ id: r.id ?? "", accountId: "mx-checking", amount: Number(r.cents) / 100 }));
}

describe("Mercury account mapping routes", () => {
  it("GET /mercury/accounts is empty before a refresh and calls nothing", async () => {
    const r = await call<Account[]>(h, "GET", w("/mercury/accounts"));
    expect(r.status).toBe(200);
    expect(r.body).toEqual([]);
    expect(mock.requests).toHaveLength(0);
    const refresh = await call<ErrorBody>(h, "POST", w("/mercury/accounts/refresh"));
    expect(refresh.body.error.code).toBe("NOT_CONNECTED");
  });

  it("refresh lists accounts, maps the checking account by overlap and confirms its sign", async () => {
    await call(h, "PUT", w("/mercury/token"), { token: TOKEN });
    const txns = await checkingTransactions();
    mock.on("GET", "/accounts", {
      accounts: [
        { id: "mx-checking", name: "Mercury Checking", type: "mercury", status: "active", kind: "checking" },
        { id: "mx-savings", name: "Savings", type: "mercury", status: "active", kind: "savings" },
      ],
    });
    mock.on("GET", "/credit", { accounts: [] });
    mock.on("GET", "/transactions", (req) => ({
      body: { transactions: req.query.get("accountId[]") === "mx-checking" ? txns : [], page: { nextPage: null } },
    }));
    const r = await call<Account[]>(h, "POST", w("/mercury/accounts/refresh"));
    expect(r.status).toBe(200);
    const checking = r.body.find((a) => a.mercuryAccountId === "mx-checking");
    expect(checking).toMatchObject({
      mapping: "auto",
      sourceAccountId: await sourceId("Mercury Checking"),
      cardSign: "asIs",
      syncState: "ready",
    });
    expect(checking?.statusText).toMatch(/^Amounts confirmed against \d+ transactions already in your books$/);
    expect(r.body.find((a) => a.mercuryAccountId === "mx-savings")?.syncState).toBe("unmapped");
  });

  it("PUT mapping: a taken source account is 409 ALREADY_MAPPED; a bad body is 400", async () => {
    const taken = await call<ErrorBody>(h, "PUT", w("/mercury/accounts/mx-savings/mapping"), {
      sourceAccountId: await sourceId("Mercury Checking"),
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("ALREADY_MAPPED");
    const bad = await call<ErrorBody>(h, "PUT", w("/mercury/accounts/mx-savings/mapping"), { ignore: false });
    expect(bad.status).toBe(400);
  });

  it("PUT mapping creates a new account and checks its sign; Don't sync stops it", async () => {
    const r = await call<Account>(h, "PUT", w("/mercury/accounts/mx-savings/mapping"), {
      create: { name: "Mercury Savings", kind: "savings" },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ mapping: "user", syncState: "ready", cardSign: "asIs" });
    const ignored = await call<Account>(h, "PUT", w("/mercury/accounts/mx-savings/mapping"), { ignore: true });
    expect(ignored.body).toMatchObject({ syncState: "ignored", statusText: "Not synced" });
  });

  it("POST detect-sign re-runs the check; a flip on a bank account pauses it", async () => {
    const flipped = (await checkingTransactions()).map((t) => ({ ...t, amount: -t.amount }));
    mock.on("GET", "/transactions", { transactions: flipped, page: { nextPage: null } });
    const r = await call<Account>(h, "POST", w("/mercury/accounts/mx-checking/detect-sign"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ cardSign: null, syncState: "paused" });
    expect(r.body.statusText).toContain("Nothing was posted for Mercury Checking");
    const unknown = await call<ErrorBody>(h, "POST", w("/mercury/accounts/nope/detect-sign"));
    expect(unknown.status).toBe(404);
  });

  it("the mirror lists nothing and can't map", async () => {
    expect((await call<Account[]>(h, "GET", m("/mercury/accounts"))).body).toEqual([]);
    const r = await call<ErrorBody>(h, "PUT", m("/mercury/accounts/mx-checking/mapping"), { ignore: true });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });
});
