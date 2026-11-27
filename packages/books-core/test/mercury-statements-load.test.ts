import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, mercuryStatements } from "../src/db/schema.ts";
import { confirmMapping, listSourceAccounts, loadNewStatements } from "../src/index.ts";
import { CHECKING, type MockStatement, type SyncScene, syncScene } from "./support/mercury-sync-fixture.ts";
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

const TODAY = "2026-04-10";
const load = () => loadNewStatements(s.db, s.client(), s.companyId, { today: TODAY }, "test");

/** A monthly depository statement (Mercury's timestamp dates). */
const statement = (start: string, end: string, endingBalance: number): MockStatement => ({
  id: `d-${end}`,
  startDate: `${start}T00:00:00Z`,
  endDate: `${end}T00:00:00Z`,
  endingBalance,
});

const storedEnds = async () =>
  (
    await s.db
      .select()
      .from(mercuryStatements)
      .where(and(eq(mercuryStatements.companyId, s.companyId), eq(mercuryStatements.mercuryAccountId, CHECKING)))
      .orderBy(mercuryStatements.endDate)
  ).map((r) => r.endDate);

/** The ledger Mercury Checking maps to now. */
const checkingLedger = async (): Promise<string> => {
  const id = await s.sourceId("Mercury Checking");
  return (await listSourceAccounts(s.db, s.companyId)).find((a) => a.id === id)?.ledgerId ?? "";
};

/** Mercury Checking's one-time full history loads, oldest first: into which ledger. */
const historyMarks = async () =>
  (
    await s.db
      .select({ entityId: auditLog.entityId, after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, s.companyId),
          eq(auditLog.action, "mercury.statements_history"),
          eq(auditLog.entityId, CHECKING),
        ),
      )
      .orderBy(auditLog.id)
  ).map((r) => ({ entityId: r.entityId, ledgerId: (r.after as { ledgerId?: string }).ledgerId }));

const checkingWindows = (from: number) =>
  mock.requests
    .slice(from)
    .filter((q) => q.path === `/account/${CHECKING}/statements`)
    .map((q) => [q.query.get("start"), q.query.get("end")]);

describe("loadNewStatements", () => {
  it("loads only statements that end after the latest stored one", async () => {
    s.world.statements[CHECKING] = [
      statement("2026-01-01", "2026-01-31", 10),
      statement("2026-02-01", "2026-02-28", 20),
    ];
    const first = await load();
    expect(first.statements).toBe(2);
    expect(await storedEnds()).toEqual(["2026-01-31", "2026-02-28"]);

    s.world.statements[CHECKING].push(statement("2026-03-01", "2026-03-31", 30));
    const before = mock.requests.length;
    const second = await load();
    // Read from the day after the latest stored statement: only March comes back, not the history again.
    expect(checkingWindows(before)).toEqual([["2026-03-01", TODAY]]);
    expect(second.statements).toBe(1);
    expect(second.accounts.find((a) => a.name === "Mercury Checking")).toMatchObject({ stored: 1, skipped: null });
    expect(await storedEnds()).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });

  it("starts at the books start for an account with nothing stored", async () => {
    await load();
    // booksStartDate 2025-01-01: quarterly windows from January 2025 on.
    expect(checkingWindows(0)[0]).toEqual(["2025-01-01", "2025-03-31"]);
  });

  it("stores nothing and audits a load with no new statements", async () => {
    s.world.statements[CHECKING] = [statement("2026-02-01", "2026-02-28", 20)];
    await load();
    const r = await load();
    expect(r.statements).toBe(0);
    expect(await storedEnds()).toEqual(["2026-02-28"]);
    const audits = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.statements_load")));
    expect(audits).toHaveLength(2);
    expect(audits[1]?.after).toMatchObject({ today: TODAY, statements: 0, written: 0 });
  });

  it("an account whose only stored statement came from the daily check gets its whole history once", async () => {
    s.world.statements[CHECKING] = [
      statement("2026-01-01", "2026-01-31", 10),
      statement("2026-02-01", "2026-02-28", 20),
      statement("2026-03-01", "2026-03-31", 30),
    ];
    // The daily check stored March alone (before Wave 1 the history load was the owner's button).
    const checking = await checkingLedger();
    await s.db.insert(mercuryStatements).values({
      companyId: s.companyId,
      mercuryAccountId: CHECKING,
      endDate: "2026-03-31",
      ledgerId: checking,
      endingCents: 3000n,
      expectedCents: 3000n,
    });
    await load();
    expect(checkingWindows(0)[0]).toEqual(["2025-01-01", "2025-03-31"]);
    expect(await storedEnds()).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(await historyMarks()).toEqual([{ entityId: CHECKING, ledgerId: checking }]);

    // Once only: the next load reads from the day after March.
    const before = mock.requests.length;
    await load();
    expect(checkingWindows(before)).toEqual([["2026-04-01", TODAY]]);
    expect(await historyMarks()).toHaveLength(1);
  });

  it("a remapped account reloads its history onto its new account", async () => {
    s.world.statements[CHECKING] = [
      statement("2026-01-01", "2026-01-31", 10),
      statement("2026-02-01", "2026-02-28", 20),
    ];
    await load();
    const old = await checkingLedger();
    await confirmMapping(s.db, s.companyId, CHECKING, { create: { name: "Ops Checking", kind: "checking" } }, "test");
    await s.setSign(CHECKING, "asIs");
    const fresh = (await listSourceAccounts(s.db, s.companyId)).find((a) => a.name === "Ops Checking")?.ledgerId;
    expect(fresh).toBeTruthy();
    const before = mock.requests.length;
    await load();
    expect(checkingWindows(before)[0]).toEqual(["2025-01-01", "2025-03-31"]);
    const rows = await s.db
      .select({ end: mercuryStatements.endDate, ledgerId: mercuryStatements.ledgerId })
      .from(mercuryStatements)
      .where(eq(mercuryStatements.mercuryAccountId, CHECKING))
      .orderBy(mercuryStatements.endDate);
    expect(rows).toEqual([
      { end: "2026-01-31", ledgerId: fresh },
      { end: "2026-02-28", ledgerId: fresh },
    ]);
    expect((await historyMarks()).map((m) => m.ledgerId)).toEqual([old, fresh]);
  });

  it("throws as the history loader does when Mercury fails for more than one account, storing nothing", async () => {
    s.world.statements[CHECKING] = [statement("2026-02-01", "2026-02-28", 20)];
    mock.on("GET", `/account/${CHECKING}/statements`, answer(403, { errors: { message: "Forbidden" } }));
    await expect(load()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await storedEnds()).toEqual([]);
  });

  it("an account Mercury refuses (400) is reported, and no full-history mark is written for it (N3)", async () => {
    mock.on("GET", `/account/${CHECKING}/statements`, answer(400, { errors: { message: "Invalid start" } }));
    const r = await load();
    expect(r.refused).toEqual([{ mercuryAccountId: CHECKING, code: "BAD_REQUEST" }]);
    expect(await historyMarks()).toEqual([]);
  });
});
