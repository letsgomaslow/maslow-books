import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, bankTransactions, sourceAccounts } from "../src/db/schema.ts";
import {
  confirmMapping,
  createCompany,
  createMercuryClient,
  createSourceAccount,
  importMercuryExport,
  listMercuryAccounts,
  listSourceAccounts,
  type MercuryAccountView,
  proposeMapping,
  refreshMercuryAccounts,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
const CHECKING = {
  id: "mx-checking",
  name: "Mercury Checking",
  type: "mercury",
  status: "active",
  kind: "checking",
  accountNumber: "9876543210",
};
const SAVINGS = {
  id: "mx-savings",
  name: "Savings ••99",
  type: "mercury",
  status: "active",
  kind: "savings",
  accountNumber: "5550000099",
};
const TREASURY = {
  id: "mx-treasury",
  name: "Treasury",
  type: "mercury",
  status: "active",
  kind: "treasury",
  accountNumber: "1",
};
const CLOSED = {
  id: "mx-closed",
  name: "Old",
  type: "mercury",
  status: "deleted",
  kind: "checking",
  accountNumber: "2",
};
const EXTERNAL = { id: "mx-ext", name: "Other bank", type: "external", status: "active", kind: "checking" };
const CREDIT = { id: "mx-credit", status: "active" };

let db: BooksDb;
let mock: MercuryMock;
let companyId: string;
let mirrorId: string;

const client = () => createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, baseDelayMs: 1, maxRetries: 0 });
const code = (e: unknown) => (e as { code?: string }).code;

async function sourceId(name: string): Promise<string> {
  const found = (await listSourceAccounts(db, companyId)).find((a) => a.name === name);
  if (!found) throw new Error(`no source account ${name}`);
  return found.id;
}

/** The checking account's last three banking ids from the export (E7–E9). */
async function checkingIds(): Promise<string[]> {
  const rows = await db
    .select({ ext: bankTransactions.extBankId })
    .from(bankTransactions)
    .where(
      and(
        eq(bankTransactions.companyId, companyId),
        eq(bankTransactions.sourceAccountId, await sourceId("Mercury Checking")),
      ),
    )
    .orderBy(asc(bankTransactions.postedAt));
  return rows.slice(-3).map((r) => r.ext ?? "");
}

const view = (rows: MercuryAccountView[], id: string) => {
  const found = rows.find((r) => r.mercuryAccountId === id);
  if (!found) throw new Error(`no Mercury account ${id}`);
  return found;
};

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, {
    name: "Working",
    booksStartDate: "2025-01-01",
    kind: "working",
    mercuryRole: "working",
  }));
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode: "working", actor: "test" });
  ({ id: mirrorId } = await createCompany(db, {
    name: "Mirror",
    booksStartDate: "2025-01-01",
    kind: "mirror",
    mercuryRole: "mirror",
  }));
  mock.on("GET", "/accounts", { accounts: [CHECKING, SAVINGS, TREASURY, CLOSED, EXTERNAL] });
  mock.on("GET", "/credit", { accounts: [CREDIT] });
  mock.on("GET", "/transactions", { transactions: [], page: { nextPage: null } });
});

describe("refresh", () => {
  it("keeps active Mercury depository accounts and credit accounts; Treasury and others are left out", async () => {
    const rows = await refreshMercuryAccounts(db, client(), companyId);
    expect(rows.map((r) => [r.mercuryAccountId, r.source, r.last4]).sort()).toEqual([
      ["mx-checking", "accounts", "3210"],
      ["mx-credit", "credit", null],
      ["mx-savings", "accounts", "0099"],
    ]);
    expect(view(rows, "mx-credit").name).toBe("Mercury credit card");
    expect(view(rows, "mx-checking")).toMatchObject({ mapping: null, sourceAccountId: null, syncState: "unmapped" });
    // A second refresh updates in place.
    mock.on("GET", "/accounts", { accounts: [{ ...CHECKING, name: "Ops Checking" }, SAVINGS] });
    const again = await refreshMercuryAccounts(db, client(), companyId);
    expect(view(again, "mx-checking").name).toBe("Ops Checking");
    expect(again).toHaveLength(3);
  });

  it("an account Mercury no longer lists is notListed, never closed (N4): not looked at to map, restored if listed", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    mock.on("GET", "/accounts", { accounts: [CHECKING] });
    const rows = await refreshMercuryAccounts(db, client(), companyId);
    expect(view(rows, "mx-savings").status).toBe("notListed");
    expect(view(rows, "mx-savings").statusText).toContain("Mercury didn't list this account on its last check");
    expect(view(rows, "mx-checking").status).toBe("active");
    // Read again: nothing changed, so nothing is written.
    const audits = await db.$count(auditLog, eq(auditLog.companyId, companyId));
    await refreshMercuryAccounts(db, client(), companyId);
    expect(await db.$count(auditLog, eq(auditLog.companyId, companyId))).toBe(audits);

    await proposeMapping(db, client(), companyId);
    const asked = mock.requests.filter((r) => r.path === "/transactions").map((r) => r.query.get("accountId[]"));
    expect(asked).not.toContain("mx-savings");
    expect(asked).toContain("mx-checking");

    mock.on("GET", "/accounts", { accounts: [CHECKING, SAVINGS] });
    expect(view(await refreshMercuryAccounts(db, client(), companyId), "mx-savings").status).toBe("active");
  });

  it("a frozen card keeps Mercury's own status, and is never called closed (N4)", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    mock.on("GET", "/credit", { accounts: [{ ...CREDIT, status: "frozen" }] });
    const card = view(await refreshMercuryAccounts(db, client(), companyId), "mx-credit");
    expect(card.status).toBe("frozen");
    expect(card.statusText).toContain("Mercury lists this account as frozen");
  });

  it("an empty listing while accounts are stored changes nothing (N4)", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const audits = await db.$count(auditLog, eq(auditLog.companyId, companyId));
    mock.on("GET", "/accounts", { accounts: [] });
    mock.on("GET", "/credit", { accounts: [] });
    const rows = await refreshMercuryAccounts(db, client(), companyId);
    expect(rows.map((r) => r.status)).toEqual(["active", "active", "active"]);
    expect(await db.$count(auditLog, eq(auditLog.companyId, companyId))).toBe(audits);
  });

  it("a stored account Mercury reports ended keeps that status and is not looked at to map (N4)", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    mock.on("GET", "/accounts", { accounts: [CHECKING, { ...SAVINGS, status: "deleted" }] });
    expect(view(await refreshMercuryAccounts(db, client(), companyId), "mx-savings").status).toBe("deleted");
    await proposeMapping(db, client(), companyId);
    const asked = mock.requests.filter((r) => r.path === "/transactions").map((r) => r.query.get("accountId[]"));
    expect(asked).not.toContain("mx-savings");
  });

  it("the mirror is READ_ONLY_COMPANY", async () => {
    expect(code(await refreshMercuryAccounts(db, client(), mirrorId).catch((e: unknown) => e))).toBe(
      "READ_ONLY_COMPANY",
    );
  });
});

describe("proposeMapping", () => {
  it("overlap maps Mercury Checking automatically", async () => {
    const ids = await checkingIds();
    expect(ids).toHaveLength(3);
    mock.on("GET", "/transactions", (req) => ({
      body: {
        transactions:
          req.query.get("accountId[]") === "mx-checking"
            ? ids.map((id) => ({ id, accountId: "mx-checking", amount: 1 }))
            : [],
        page: { nextPage: null },
      },
    }));
    await refreshMercuryAccounts(db, client(), companyId);
    const rows = await proposeMapping(db, client(), companyId);
    expect(view(rows, "mx-checking")).toMatchObject({
      mapping: "auto",
      sourceAccountId: await sourceId("Mercury Checking"),
    });
    const tx = mock.requests.find((r) => r.path === "/transactions" && r.query.get("accountId[]") === "mx-checking");
    expect(tx?.query.get("postedStart")).toBe("2025-11-01");
    const audit = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "mercury.map_account")));
    expect(audit).toHaveLength(1);
  });

  it("an account with no overlap is only suggested by name", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    mock.on("GET", "/credit", { accounts: [{ ...CREDIT, name: "Mercury Credit" }] });
    await refreshMercuryAccounts(db, client(), companyId);
    const rows = await proposeMapping(db, client(), companyId);
    const credit = view(rows, "mx-credit");
    expect(credit).toMatchObject({ mapping: null, syncState: "unmapped" });
    expect(credit.proposal).toEqual({ sourceAccountId: await sourceId("Mercury Credit") });
    // No name or last-4 match: a new account, with the kind Mercury gives.
    expect(view(rows, "mx-savings").proposal).toEqual({ create: { name: "Savings ••99", kind: "savings" } });
  });

  it("fewer than 3 overlapping transactions, or under 90% agreement, is not enough to map", async () => {
    const ids = await checkingIds();
    mock.on("GET", "/transactions", (req) => ({
      body: {
        transactions:
          req.query.get("accountId[]") === "mx-checking" ? ids.slice(0, 2).map((id) => ({ id, amount: 1 })) : [],
        page: { nextPage: null },
      },
    }));
    await refreshMercuryAccounts(db, client(), companyId);
    const rows = await proposeMapping(db, client(), companyId);
    expect(view(rows, "mx-checking").mapping).toBeNull();
    // Suggested by name instead.
    expect(view(rows, "mx-checking").proposal).toEqual({ sourceAccountId: await sourceId("Mercury Checking") });
  });
});

describe("proposeMapping when Mercury ignores the accountId[] filter", () => {
  it("each transaction counts only for its own accountId: a savings account is never mapped to checking", async () => {
    const ids = await checkingIds();
    // Sorts before "Mercury Checking", so it is proposed first.
    const savings = { ...SAVINGS, name: "Business Savings" };
    mock.on("GET", "/accounts", { accounts: [CHECKING, savings] });
    mock.on("GET", "/transactions", {
      transactions: ids.map((id) => ({ id, accountId: "mx-checking", amount: 1 })),
      page: { nextPage: null },
    });
    await refreshMercuryAccounts(db, client(), companyId);
    const rows = await proposeMapping(db, client(), companyId);
    expect(view(rows, "mx-savings")).toMatchObject({ mapping: null, sourceAccountId: null });
    expect(view(rows, "mx-checking")).toMatchObject({
      mapping: "auto",
      sourceAccountId: await sourceId("Mercury Checking"),
    });
  });

  it("transactions without an accountId never count toward an automatic mapping", async () => {
    const ids = await checkingIds();
    mock.on("GET", "/accounts", { accounts: [{ ...CHECKING, name: "Ops" }] });
    mock.on("GET", "/transactions", { transactions: ids.map((id) => ({ id, amount: 1 })), page: { nextPage: null } });
    await refreshMercuryAccounts(db, client(), companyId);
    const rows = await proposeMapping(db, client(), companyId);
    expect(view(rows, "mx-checking").mapping).toBeNull();
  });
});

describe("confirmMapping", () => {
  it("maps to an existing account, audited", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const target = await sourceId("Mercury Checking");
    const v = await confirmMapping(db, companyId, "mx-checking", { sourceAccountId: target }, "test");
    expect(v).toMatchObject({ mapping: "user", sourceAccountId: target, syncState: "signUnchecked" });
    const audit = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "mercury.map_account")));
    expect(audit.at(-1)?.after).toMatchObject({ sourceAccountId: target, mapping: "user" });
  });

  it("a source account can't map twice", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const target = await sourceId("Mercury Checking");
    await confirmMapping(db, companyId, "mx-checking", { sourceAccountId: target }, "test");
    const err = await confirmMapping(db, companyId, "mx-savings", { sourceAccountId: target }, "test").catch(
      (e: unknown) => e,
    );
    expect(code(err)).toBe("ALREADY_MAPPED");
  });

  it("a card maps only to a card account, and a bank account only to a bank account", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const err = await confirmMapping(
      db,
      companyId,
      "mx-credit",
      { sourceAccountId: await sourceId("Mercury Checking") },
      "test",
    ).catch((e: unknown) => e);
    expect(code(err)).toBe("INVALID_MAPPING");
  });

  it("create makes a new source account of the given kind and maps to it, in one step", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const v = await confirmMapping(
      db,
      companyId,
      "mx-savings",
      { create: { name: "Mercury Savings", kind: "savings" } },
      "test",
    );
    const created = (await listSourceAccounts(db, companyId)).find((a) => a.id === v.sourceAccountId);
    expect(created).toMatchObject({ name: "Mercury Savings", kind: "savings", last4: "0099" });
    expect(v.mapping).toBe("user");
  });

  it("ignore means don't sync", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    const v = await confirmMapping(db, companyId, "mx-savings", { ignore: true }, "test");
    expect(v).toMatchObject({ ignored: true, sourceAccountId: null, syncState: "ignored", statusText: "Not synced" });
  });

  it("unknown Mercury accounts and other companies' source accounts are refused; the mirror is read-only", async () => {
    await refreshMercuryAccounts(db, client(), companyId);
    expect(code(await confirmMapping(db, companyId, "nope", { ignore: true }, "test").catch((e: unknown) => e))).toBe(
      "UNKNOWN_MERCURY_ACCOUNT",
    );
    const { id: other } = await createCompany(db, { name: "Other", booksStartDate: "2026-01-01", chart: "starter" });
    const foreign = await createSourceAccount(db, other, { name: "Theirs", kind: "checking" }, "test");
    expect(
      code(
        await confirmMapping(db, companyId, "mx-checking", { sourceAccountId: foreign.id }, "test").catch(
          (e: unknown) => e,
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(
      code(await confirmMapping(db, mirrorId, "mx-checking", { ignore: true }, "test").catch((e: unknown) => e)),
    ).toBe("READ_ONLY_COMPANY");
    expect(await listMercuryAccounts(db, mirrorId)).toEqual([]);
    const rows = await db.select().from(sourceAccounts).where(eq(sourceAccounts.companyId, companyId));
    expect(rows.length).toBe(2);
  });
});
