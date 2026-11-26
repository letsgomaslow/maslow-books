import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, mercuryStatements } from "../src/db/schema.ts";
import { loadNewStatements } from "../src/index.ts";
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

  it("throws as the history loader does when Mercury fails, storing nothing", async () => {
    s.world.statements[CHECKING] = [statement("2026-02-01", "2026-02-28", 20)];
    mock.on("GET", `/account/${CHECKING}/statements`, answer(400, { errors: { message: "Invalid start" } }));
    await expect(load()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await storedEnds()).toEqual([]);
  });
});
