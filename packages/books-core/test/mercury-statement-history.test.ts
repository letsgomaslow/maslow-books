import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, mercuryConnections, mercuryStatements, sourceAccounts, tasks } from "../src/db/schema.ts";
import {
  type CardSign,
  createCompany,
  detectCleanupTasks,
  loadMercuryStatementHistory,
  postEntry,
  reconciliationPeriods,
  refreshMercuryAccounts,
} from "../src/index.ts";
import { monthEnd } from "../src/reconcile/periods.ts";
import { CARD, CHECKING, type MockStatement, type SyncScene, syncScene } from "./support/mercury-sync-fixture.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

let mock: MercuryMock;
let s: SyncScene;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  s = await syncScene(mock);
});

const YEAR = { since: "2025-01-01", today: "2025-12-31" };
const load = (opts = YEAR, companyId = s.companyId) =>
  loadMercuryStatementHistory(s.db, s.client(), companyId, opts, "test");

const pad = (n: number) => String(n).padStart(2, "0");
/** The last day of 2025's month `m`. */
const end2025 = (m: number) => monthEnd(`2025-${pad(m)}`);

/** Monthly depository statements for 2025 (Mercury's timestamp dates), Dec 2024 included, `cents` each month. */
function monthlyChecking(cents: (month: number) => number = (m) => m * 1000): MockStatement[] {
  const out: MockStatement[] = [
    { id: "d-2024-12", startDate: "2024-12-01T00:00:00Z", endDate: "2024-12-31T00:00:00Z", endingBalance: 1 },
  ];
  for (let m = 1; m <= 12; m++) {
    out.push({
      id: `d-2025-${pad(m)}`,
      startDate: `2025-${pad(m)}-01T00:00:00Z`,
      endDate: `${end2025(m)}T00:00:00Z`,
      endingBalance: cents(m) / 100,
    });
  }
  return out;
}

/** `n` card cycles closing on the 14th, from Dec 2022 on, newest first (Mercury's default order). */
function cardCycles(n: number, owed: (i: number) => number = (i) => -(i + 1)): MockStatement[] {
  const out: MockStatement[] = [];
  for (let i = 0; i < n; i++) {
    const total = 2022 * 12 + 11 + i;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    const prev = total - 1;
    const start = `${Math.floor(prev / 12)}-${pad((prev % 12) + 1)}-15T00:00:00Z`;
    out.push({ id: `c-${i}`, startDate: start, endDate: `${y}-${pad(m)}-14T00:00:00Z`, endingBalance: owed(i) });
  }
  return out.reverse();
}

const stored = async (mercuryAccountId?: string) =>
  s.db
    .select()
    .from(mercuryStatements)
    .where(
      and(
        eq(mercuryStatements.companyId, s.companyId),
        mercuryAccountId ? eq(mercuryStatements.mercuryAccountId, mercuryAccountId) : undefined,
      ),
    )
    .orderBy(mercuryStatements.endDate);

const statementRequests = (prefix: string) => mock.requests.filter((q) => q.path.startsWith(prefix));

describe("loadMercuryStatementHistory", () => {
  it("history reads depository statements in 3-month windows back to since", async () => {
    s.world.statements[CHECKING] = monthlyChecking();
    await load();
    const windows = statementRequests(`/account/${CHECKING}/statements`).map((q) => [
      q.query.get("start"),
      q.query.get("end"),
    ]);
    expect(windows).toEqual([
      ["2025-01-01", "2025-03-31"],
      ["2025-04-01", "2025-06-30"],
      ["2025-07-01", "2025-09-30"],
      ["2025-10-01", "2025-12-31"],
    ]);
    // Closed before today and on or after since: January through November, each once, at its real end date.
    const rows = await stored(CHECKING);
    expect(rows.map((r) => r.endDate)).toEqual([...Array(11)].map((_, i) => end2025(i + 1)));
    expect(rows[0]).toMatchObject({ endingCents: 1000n, expectedCents: 1000n, ledgerId: await s.ledgerId("1101") });
  });

  it("windows start on the 1st of since's month and stop at today", async () => {
    await load({ since: "2025-02-17", today: "2025-06-05" });
    const windows = statementRequests(`/account/${CHECKING}/statements`).map((q) => [
      q.query.get("start"),
      q.query.get("end"),
    ]);
    expect(windows).toEqual([
      ["2025-02-01", "2025-04-30"],
      ["2025-05-01", "2025-06-05"],
    ]);
  });

  it("card statements are read whole, balances as Mercury states them", async () => {
    await s.setSign(CARD, "flipped");
    // 30 cycles, more than Mercury's default page of 25; served 25 a page, the history needs the second page too.
    s.world.statements[CARD] = cardCycles(30, (i) => (i + 1) * 10);
    s.world.statementPageSize = 25;
    const r = await load({ since: "2022-11-01", today: "2026-11-24" });
    const requests = statementRequests(`/credit/${CARD}/statements`);
    expect(requests.map((q) => q.query.get("start_after"))).toEqual([null, "c-5"]);
    expect(requests.map((q) => q.query.get("limit"))).toEqual(["100", "100"]);
    const rows = await stored(CARD);
    expect(rows).toHaveLength(30);
    // A cycle closing mid-month keeps its real end date. A card's balance is taken as Mercury states it (owed is
    // negative, the card ledger's debit-positive balance), whatever its transaction sign (Task 7b).
    expect(rows[0]).toMatchObject({ endDate: "2022-12-14", endingCents: 1000n, expectedCents: 1000n });
    expect(rows.at(-1)).toMatchObject({ endDate: "2025-05-14", endingCents: 30000n, expectedCents: 30000n });
    expect(r.accounts.find((a) => a.name === "Mercury Credit")).toMatchObject({ stored: 30, skipped: null });
  });

  it("an account without a confirmed sign is skipped as signUnconfirmed and nothing is stored for it", async () => {
    await s.setSign(CARD, null);
    s.world.statements[CARD] = cardCycles(3);
    s.world.statements[CHECKING] = monthlyChecking();
    const r = await load();
    const cardAccount = await s.sourceId("Mercury Credit");
    expect(r.accounts.find((a) => a.sourceAccountId === cardAccount)).toEqual({
      sourceAccountId: cardAccount,
      name: "Mercury Credit",
      stored: 0,
      skipped: "signUnconfirmed",
    });
    expect(await stored(CARD)).toEqual([]);
    expect(statementRequests(`/credit/${CARD}`)).toEqual([]);
    expect(r.statements).toBe(11);
  });

  it("a 404 account is reported notListed and the others still load", async () => {
    mock.on("GET", `/credit/${CARD}/statements`, answer(404, { errors: { message: "Not found" } }));
    s.world.statements[CHECKING] = monthlyChecking();
    const r = await load();
    expect(r.accounts.find((a) => a.name === "Mercury Credit")).toMatchObject({ stored: 0, skipped: "notListed" });
    expect(r.accounts.find((a) => a.name === "Mercury Checking")).toMatchObject({ stored: 11, skipped: null });
    expect(r.statements).toBe(11);
    expect(r.refused).toEqual([{ mercuryAccountId: CARD, code: "NOT_FOUND" }]);
  });

  it("a 400 account is reported refused and the others still load (N3)", async () => {
    s.world.statements[CHECKING] = monthlyChecking();
    mock.on("GET", `/credit/${CARD}/statements`, answer(400, { errors: { message: "Invalid start" } }));
    const r = await load();
    expect(r.accounts.find((a) => a.name === "Mercury Credit")).toMatchObject({ stored: 0, skipped: "refused" });
    expect(r.accounts.find((a) => a.name === "Mercury Checking")).toMatchObject({ stored: 11, skipped: null });
    expect(r.refused).toEqual([{ mercuryAccountId: CARD, code: "BAD_REQUEST" }]);
    expect(await stored(CHECKING)).toHaveLength(11);
  });

  it("a refusal that isn't one account's (403) fails the load: nothing is stored", async () => {
    s.world.statements[CHECKING] = monthlyChecking();
    mock.on("GET", `/credit/${CARD}/statements`, answer(403, { errors: { message: "Forbidden" } }));
    await expect(load()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await stored()).toEqual([]);
  });

  it("a Mercury source account with no mapping is reported notMapped", async () => {
    const [closed] = await s.db
      .insert(sourceAccounts)
      .values({ companyId: s.companyId, name: "Old Savings", origin: "mercury" })
      .returning({ id: sourceAccounts.id });
    await s.db.insert(sourceAccounts).values({ companyId: s.companyId, name: "Other Bank", origin: "csv" });
    s.world.depository = [
      { id: CHECKING, name: "Mercury Checking", kind: "checking" },
      { id: "mx-new", name: "New Savings", kind: "savings" },
    ];
    await refreshMercuryAccounts(s.db, s.client(), s.companyId);
    const r = await load();
    expect(r.accounts).toContainEqual({
      sourceAccountId: closed?.id,
      name: "Old Savings",
      stored: 0,
      skipped: "notMapped",
    });
    expect(r.accounts).toContainEqual({ sourceAccountId: null, name: "New Savings", stored: 0, skipped: "notMapped" });
    expect(r.accounts.map((a) => a.name)).not.toContain("Other Bank");
    expect(statementRequests("/account/mx-new")).toEqual([]);
  });

  it("loading twice stores each statement once", async () => {
    s.world.statements[CHECKING] = monthlyChecking();
    s.world.statements[CARD] = cardCycles(4);
    const first = await load();
    const rows = await stored();
    const audits = await s.db.$count(auditLog, eq(auditLog.companyId, s.companyId));
    const second = await load();
    expect(second).toEqual(first);
    expect(await stored()).toEqual(rows);
    expect(await s.db.$count(auditLog, eq(auditLog.companyId, s.companyId))).toBe(audits + 1);
  });

  it("one audit row holds the counts, never Mercury's text", async () => {
    s.world.statements[CHECKING] = monthlyChecking();
    await load();
    const audits = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.statements_load")));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actor).toBe("test");
    expect(audits[0]?.after).toMatchObject({ since: YEAR.since, today: YEAR.today, statements: 11, written: 11 });
    expect(JSON.stringify(audits[0]?.after)).not.toContain("Mercury Checking");
  });

  it("the mirror and the demo are refused", async () => {
    const { id: mirror } = await createCompany(s.db, {
      name: "Mirror",
      booksStartDate: "2025-01-01",
      kind: "mirror",
      mercuryRole: "mirror",
    });
    const { id: demo } = await createCompany(s.db, { name: "Demo", booksStartDate: "2025-01-01", isDemo: true });
    const calls = mock.requests.length;
    await expect(load(YEAR, mirror)).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await expect(load(YEAR, demo)).rejects.toMatchObject({ code: "NOT_A_WORKING_COMPANY" });
    expect(mock.requests).toHaveLength(calls);
  });
});

describe("history statements and the cleanup detector (Review Focus 3)", () => {
  const setSyncStart = (syncStart: string | null) =>
    s.db.update(mercuryConnections).set({ syncStart }).where(eq(mercuryConnections.companyId, s.companyId));
  const mismatches = async () => {
    await detectCleanupTasks(s.db, s.companyId, { asOf: YEAR.today });
    return s.db
      .select()
      .from(tasks)
      .where(
        and(eq(tasks.companyId, s.companyId), eq(tasks.kind, "mercuryStatementMismatch"), eq(tasks.status, "open")),
      );
  };
  /** Every 2025 month's balance is $1,000,000 off the books. */
  const disagreeing = () => monthlyChecking(() => 100_000_000);

  it("history statements before the sync start raise no mismatch task", async () => {
    await setSyncStart("2026-01-01");
    s.world.statements[CHECKING] = disagreeing();
    await load();
    expect(await stored(CHECKING)).toHaveLength(11);
    const [conn] = await s.db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, s.companyId));
    expect(conn?.syncStart).toBe("2026-01-01");
    expect(await mismatches()).toEqual([]);
  });

  it("a statement after the sync start that disagrees still raises one", async () => {
    await setSyncStart("2025-11-01");
    s.world.statements[CHECKING] = disagreeing();
    await load();
    const found = await mismatches();
    expect(found).toHaveLength(1);
    expect(found[0]?.detail).toMatchObject({ endDate: "2025-11-30" });
  });

  it("without a sync start no stored statement raises one", async () => {
    await setSyncStart(null);
    s.world.statements[CHECKING] = disagreeing();
    await load();
    expect(await mismatches()).toEqual([]);
  });
});

describe("a loaded card statement reconciles (Task 6 engine)", () => {
  it.each<CardSign>(["asIs", "flipped"])(
    "a %s card statement matching the ledger has a zero difference",
    async (sign) => {
      await s.setSign(CARD, sign);
      const card = await s.ledgerId("2101");
      const expense = await s.ledgerId("59900");
      const lines = [
        { ledgerId: expense, amountCents: 12_345n },
        { ledgerId: card, amountCents: -12_345n },
      ];
      // The mini export's books are closed through 2025: the charge goes in the open year.
      const entry = { date: "2026-03-10", description: "Card charge", creationSource: "manual" as const, lines };
      await postEntry(s.db, s.companyId, entry, "t");
      const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = ${card} and e.entry_date <= '2026-03-14'`);
      const debit = Number(res.rows[0]?.total ?? "0") / 100;
      // Mercury states what is owed as a negative number (the card ledger's debit-positive balance), whatever the
      // sign of the card's transactions (Task 7b).
      const endingBalance = debit;
      s.world.statements[CARD] = [
        { id: "c-mar", startDate: "2026-02-15T00:00:00Z", endDate: "2026-03-14T00:00:00Z", endingBalance },
      ];
      await load({ since: "2026-01-01", today: "2026-04-01" });
      const cardAccount = await s.sourceId("Mercury Credit");
      const periods = await reconciliationPeriods(s.db, s.companyId, cardAccount, 2026, "2026-04-01");
      const march = periods.find((p) => p.endDate === "2026-03-14");
      expect(march).toMatchObject({ statement: { source: "mercury" }, differenceCents: 0n });
      expect(march?.ledgerCents).not.toBe(0n);
    },
  );
});
