import {
  createMemorySecretStore,
  listSourceAccounts,
  type StatementHistoryResult,
  schema,
  UNAUTHORIZED_MESSAGE,
} from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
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

  it("POST statements/load returns the result shape and 409s on the mirror", async () => {
    const january = {
      id: "s-1",
      startDate: "2025-01-01T00:00:00Z",
      endDate: "2025-01-31T00:00:00Z",
      endingBalance: 12.34,
    };
    mock.on("GET", "/account/:account/statements", (req) => ({
      body: { statements: req.query.get("start") === "2025-01-01" ? [january] : [], page: { nextPage: null } },
    }));
    const r = await call<StatementHistoryResult>(h, "POST", w("/mercury/statements/load"), {});
    expect(r.status).toBe(200);
    expect(r.body.statements).toBe(1);
    expect(r.body.accounts).toContainEqual({
      sourceAccountId: await sourceId("Mercury Checking"),
      name: "Mercury Checking",
      stored: 1,
      skipped: null,
    });
    // Mercury Credit is a Mercury account in the books that no Mercury account maps to.
    expect(r.body.accounts).toContainEqual({
      sourceAccountId: await sourceId("Mercury Credit"),
      name: "Mercury Credit",
      stored: 0,
      skipped: "notMapped",
    });
    const windows = mock.requests.filter((q) => q.path === "/account/mx-checking/statements");
    expect(windows[0]?.query.get("start")).toBe("2025-01-01");
    const mirror = await call<ErrorBody>(h, "POST", m("/mercury/statements/load"), {});
    expect(mirror.status).toBe(409);
    expect(mirror.body.error.code).toBe("READ_ONLY_COMPANY");
    const bad = await call<ErrorBody>(h, "POST", w("/mercury/statements/load"), { since: "2025-02-30" });
    expect(bad.status).toBe(400);
    mock.on("GET", "/account/:account/statements", answer(401, { errors: { message: `bad ${TOKEN}` } }));
    const refused = await call<ErrorBody>(h, "POST", w("/mercury/statements/load"), { since: "2025-06-01" });
    expect(refused.status).toBe(502);
    expect(refused.body.error).toEqual({ code: "MERCURY_UNAUTHORIZED", message: UNAUTHORIZED_MESSAGE });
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
