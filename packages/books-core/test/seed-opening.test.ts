import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, importBatches, mercuryAccounts, mercuryTransactions } from "../src/db/schema.ts";
import {
  confirmMapping,
  createFileStore,
  detectCardSign,
  listSourceAccounts,
  loadNewStatements,
  postEntry,
  refreshMercuryAccounts,
  type SourceAccountKind,
  seedStartingBalances,
  setCloseDate,
  syncMercury,
  updateSourceAccount,
} from "../src/index.ts";
import { signFromEvidence } from "../src/mercury/sign-gate.ts";
import { CARD, CHECKING, type MockStatement, type SyncScene, sent, syncScene } from "./support/mercury-sync-fixture.ts";
import { type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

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

/** The scene's sync start: the day after the mini export's latest entry. */
const SYNC_START = "2026-03-02";
const TODAY = "2026-04-10";

/** A statement in Mercury's timestamp dates. */
const statement = (start: string, end: string, endingBalance: number): MockStatement => ({
  id: `st-${start}-${end}`,
  startDate: `${start}T00:00:00Z`,
  endDate: `${end}T00:00:00Z`,
  endingBalance,
});
const FEB = (endingBalance: number) => statement("2026-02-01", "2026-02-28", endingBalance);

/** A Mercury account new to the books: listed by Mercury, then mapped to a new source account ("Add it"). */
async function addAccount(id: string, name: string, kind: SourceAccountKind): Promise<string> {
  if (kind === "creditCard") s.world.credit = [...(s.world.credit ?? [{ id: CARD }]), { id, name }];
  else {
    const listed = s.world.depository ?? [{ id: CHECKING, name: "Mercury Checking", kind: "checking" }];
    s.world.depository = [...listed, { id, name, kind }];
  }
  await refreshMercuryAccounts(s.db, s.client(), s.companyId);
  await confirmMapping(s.db, s.companyId, id, { create: { name, kind } }, "test");
  return s.sourceId(name);
}

const loadStatements = () => loadNewStatements(s.db, s.client(), s.companyId, { today: TODAY }, "test");
const seed = () => seedStartingBalances(s.db, s.companyId, { syncStart: SYNC_START }, "mercury-sync");
const sync = (today = TODAY) =>
  syncMercury(s.db, { client: s.client(), store: createFileStore("/nonexistent-books-files", s.db) }, s.companyId, {
    today,
  });
const auditCount = async () => s.db.$count(auditLog, eq(auditLog.companyId, s.companyId));
const mercuryRows = async (id: string) =>
  s.db
    .select({ id: mercuryTransactions.mercuryId, state: mercuryTransactions.state })
    .from(mercuryTransactions)
    .where(and(eq(mercuryTransactions.companyId, s.companyId), eq(mercuryTransactions.mercuryAccountId, id)));
const view = async (id: string) => (await listSourceAccounts(s.db, s.companyId)).find((a) => a.id === id);

describe("seedStartingBalances", () => {
  it("seeds a new checking account from Mercury's statement before the sync start", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    await s.setSign("mx-savings", "asIs");
    s.world.statements["mx-savings"] = [FEB(1000)];
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 100000n }]);
    expect((await view(savingsId))?.startingBalance).toEqual({
      date: "2026-02-28",
      amountCents: 100000n,
      shared: false,
    });
    // Seeded once: a second run finds a starting balance and leaves it.
    expect(await seed()).toEqual([]);
  });

  it("takes the latest statement that ends before the sync start", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    await s.setSign("mx-savings", "asIs");
    s.world.statements["mx-savings"] = [
      statement("2026-01-01", "2026-01-31", 900),
      FEB(1000),
      statement("2026-03-01", "2026-03-31", 1100),
    ];
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 100000n }]);
  });

  it("seeds a card with the amount owed as a positive opening", async () => {
    const cardId = await addAccount("mx-card-2", "Second Card", "creditCard");
    await s.setSign("mx-card-2", "asIs");
    s.world.statements["mx-card-2"] = [FEB(-500)];
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: cardId, date: "2026-02-28", amountCents: 50000n }]);
    expect(await view(cardId)).toMatchObject({
      balanceCents: 50000n,
      startingBalance: { date: "2026-02-28", amountCents: 50000n },
    });
  });

  it("records a zero balance as seeded and posts nothing", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    await s.setSign("mx-savings", "asIs");
    s.world.statements["mx-savings"] = [FEB(0)];
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 0n }]);
    expect(await view(savingsId)).toMatchObject({ balanceCents: 0n, startingBalance: null });
  });

  it("never seeds an account that has a starting balance, any posted row, no statement before the sync start, or no sign", async () => {
    const opened = await addAccount("mx-opened", "Opened", "savings");
    const posted = await addAccount("mx-posted", "Posted", "savings");
    await addAccount("mx-late", "Late", "savings");
    await addAccount("mx-unsigned", "Unsigned", "savings");
    const archived = await addAccount("mx-archived", "Archived", "savings");
    for (const id of ["mx-opened", "mx-posted", "mx-late", "mx-unsigned", "mx-archived"]) {
      await s.setSign(id, "asIs");
      s.world.statements[id] = [FEB(1000)];
    }
    // The export's own accounts have rows and Mercury statements before the sync start too.
    s.world.statements[CHECKING] = [FEB(2000)];
    s.world.statements[CARD] = [FEB(-300)];
    s.world.statements["mx-late"] = [statement("2026-03-01", "2026-03-31", 1000)];
    await loadStatements();

    const ownOpening = { date: "2026-01-31", amountCents: 4200n };
    await updateSourceAccount(s.db, s.companyId, opened, { openingBalance: ownOpening }, "test");
    const postedLedger = (await view(posted))?.ledgerId ?? "";
    await postEntry(
      s.db,
      s.companyId,
      {
        date: "2026-01-15",
        description: "Owner deposit",
        creationSource: "manual",
        lines: [
          { ledgerId: postedLedger, amountCents: 500n },
          { ledgerId: await s.ledgerId("59900"), amountCents: -500n },
        ],
      },
      "test",
    );
    await s.setSign("mx-unsigned", null);
    await updateSourceAccount(s.db, s.companyId, archived, { archived: true }, "test");

    expect(await seed()).toEqual([]);
    expect((await view(opened))?.startingBalance).toMatchObject(ownOpening);
  });

  it("a seeded account's first sync fetches from the day after the opening and ties out", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    // The sign as detection leaves a new depository account: the default, not yet confirmed by any evidence.
    await detectCardSign(s.db, s.client(), s.companyId, "mx-savings");
    const [row] = await s.db.select().from(mercuryAccounts).where(eq(mercuryAccounts.mercuryAccountId, "mx-savings"));
    expect(row?.cardSign).toBe("asIs");
    expect(signFromEvidence(row?.cardSignEvidence)).toBe(false);
    // Opening 1000.00 at Feb 28; March adds 25.00 and ends at 1025.00. A Feb 20 row is already in the opening.
    s.world.statements["mx-savings"] = [FEB(1000), statement("2026-03-01", "2026-03-31", 1025)];
    s.world.txns.push(sent("sv-old", "mx-savings", "2026-02-20", 40), sent("sv-1", "mx-savings", "2026-03-01", 25));
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 100000n }]);

    const before = mock.requests.length;
    const r = await syncMercury(
      s.db,
      { client: s.client(), store: createFileStore("/nonexistent-books-files", s.db) },
      s.companyId,
      { today: TODAY },
    );
    expect(r.ok).toBe(true);
    expect(r.accounts.find((a) => a.mercuryAccountId === "mx-savings")).toMatchObject({
      status: "synced",
      posted: 1,
    });
    const starts = mock.requests
      .slice(before)
      .filter((q) => q.path === "/transactions" && q.query.get("accountId[]") === "mx-savings")
      .map((q) => q.query.get("postedStart"))
      .filter((d) => d !== null);
    expect(starts).toEqual(["2026-03-01"]);
    const synced = await s.db
      .select({ id: mercuryTransactions.mercuryId, state: mercuryTransactions.state })
      .from(mercuryTransactions)
      .where(
        and(eq(mercuryTransactions.companyId, s.companyId), eq(mercuryTransactions.mercuryAccountId, "mx-savings")),
      );
    expect(synced).toEqual([{ id: "sv-1", state: "posted" }]);
    expect((await view(savingsId))?.balanceCents).toBe(102500n);
    const [after] = await s.db.select().from(mercuryAccounts).where(eq(mercuryAccounts.mercuryAccountId, "mx-savings"));
    expect(after?.signVerifiedOn).toBe(TODAY);

    // Later syncs never reach back past the opening either (the usual floor, Feb 16, would read the Feb 20 row).
    const next = mock.requests.length;
    await syncMercury(
      s.db,
      { client: s.client(), store: createFileStore("/nonexistent-books-files", s.db) },
      s.companyId,
      { today: "2026-04-11" },
    );
    const nextStarts = mock.requests
      .slice(next)
      .filter((q) => q.path === "/transactions" && q.query.get("accountId[]") === "mx-savings")
      .map((q) => q.query.get("postedStart"))
      .filter((d) => d !== null);
    expect(nextStarts).toEqual(["2026-03-01"]);
    expect((await view(savingsId))?.balanceCents).toBe(102500n);
  });
  it("an account synced before it could be seeded: rows in the opening leave the waiting batch, and the rest post once", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    // Feb 20 (+40.00) is before the statement end E (Feb 28); Mar 5 (+25.00) is after it.
    s.world.txns.push(sent("sv-old", "mx-savings", "2026-02-20", 40), sent("sv-1", "mx-savings", "2026-03-05", 25));
    // Before Wave 1: no statement yet, so nothing is seeded, and both rows wait (the sign is only the default).
    const first = await sync();
    expect(first.accounts.find((a) => a.mercuryAccountId === "mx-savings")).toMatchObject({
      status: "awaitingStatement",
    });
    expect(await mercuryRows("mx-savings")).toEqual(
      expect.arrayContaining([
        { id: "sv-old", state: "staged" },
        { id: "sv-1", state: "staged" },
      ]),
    );

    // Mercury then closes February (1040.00, which holds the Feb 20 row) and March (1065.00).
    s.world.statements["mx-savings"] = [FEB(1040), statement("2026-03-01", "2026-03-31", 1065)];
    const r = await sync();
    expect(r.ok).toBe(true);
    expect(r.accounts.find((a) => a.mercuryAccountId === "mx-savings")).toMatchObject({ status: "synced", posted: 1 });
    expect((await view(savingsId))?.startingBalance).toMatchObject({ date: "2026-02-28", amountCents: 104000n });
    const rows = await mercuryRows("mx-savings");
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: "sv-old", state: "skipped" },
        { id: "sv-1", state: "posted" },
      ]),
    );
    // The opening plus March only: the Feb 20 row is never booked a second time.
    expect((await view(savingsId))?.balanceCents).toBe(106500n);
    const [after] = await s.db.select().from(mercuryAccounts).where(eq(mercuryAccounts.mercuryAccountId, "mx-savings"));
    expect(after?.signVerifiedOn).toBe(TODAY);
    const excluded = await s.db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "import.edit_row")));
    expect(excluded).toHaveLength(1);
  });

  it("a waiting batch wholly in the opening empties without failing a sync; the later batch posts once", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    // The first sync stages Feb 20 alone; a later one stages Mar 5 in a batch of its own.
    s.world.txns.push(sent("sv-old", "mx-savings", "2026-02-20", 40));
    await sync("2026-03-04");
    s.world.txns.push(sent("sv-1", "mx-savings", "2026-03-05", 25));
    await sync("2026-03-06");
    const staged = await s.db
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(and(eq(importBatches.sourceAccountId, savingsId), eq(importBatches.status, "staged")));
    expect(staged).toHaveLength(2);

    s.world.statements["mx-savings"] = [FEB(1040), statement("2026-03-01", "2026-03-31", 1065)];
    const r = await sync();
    expect(r.ok).toBe(true);
    expect(r.accounts.find((a) => a.mercuryAccountId === "mx-savings")).toMatchObject({ status: "synced", posted: 1 });
    expect(await mercuryRows("mx-savings")).toEqual(
      expect.arrayContaining([
        { id: "sv-old", state: "skipped" },
        { id: "sv-1", state: "posted" },
      ]),
    );
    expect((await view(savingsId))?.balanceCents).toBe(106500n);
    // And the next sync is fine too: the emptied batch never stops one.
    expect((await sync("2026-04-11")).ok).toBe(true);
    expect((await view(savingsId))?.balanceCents).toBe(106500n);
    const left = await s.db
      .select({ status: importBatches.status })
      .from(importBatches)
      .where(eq(importBatches.sourceAccountId, savingsId));
    expect(left.map((b) => b.status).sort()).toEqual(["posted", "posted"]);
  });

  it("a zero seed is recorded once, and the account is still read from the day after it", async () => {
    const savingsId = await addAccount("mx-savings", "Mercury Savings", "savings");
    await detectCardSign(s.db, s.client(), s.companyId, "mx-savings");
    // Feb 10 +1000 and Feb 25 -1000 end February at 0.00; March adds 25.00.
    s.world.statements["mx-savings"] = [FEB(0), statement("2026-03-01", "2026-03-31", 25)];
    s.world.txns.push(
      sent("sv-in", "mx-savings", "2026-02-10", 1000),
      sent("sv-out", "mx-savings", "2026-02-25", -1000),
      sent("sv-old", "mx-savings", "2026-02-20", 40),
      sent("sv-1", "mx-savings", "2026-03-01", 25),
    );
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: savingsId, date: "2026-02-28", amountCents: 0n }]);
    const audits = await auditCount();
    expect(await seed()).toEqual([]);
    expect(await auditCount()).toBe(audits);

    const r = await sync();
    expect(r.accounts.find((a) => a.mercuryAccountId === "mx-savings")).toMatchObject({ status: "synced", posted: 1 });
    expect(await mercuryRows("mx-savings")).toEqual([{ id: "sv-1", state: "posted" }]);
    expect((await view(savingsId))?.balanceCents).toBe(2500n);
  });

  it("a card row Mercury lists under checking is not booked to a seeded card before its opening", async () => {
    // The only mapped card is a new one: the export's card is set to "Don't sync".
    await confirmMapping(s.db, s.companyId, CARD, { ignore: true }, "test");
    const cardId = await addAccount("mx-card-2", "Second Card", "creditCard");
    await s.setSign("mx-card-2", "asIs");
    s.world.statements["mx-card-2"] = [FEB(-500)];
    const card = { kind: "creditCardTransaction" };
    s.world.txns.push(
      sent("c-old", CHECKING, "2026-02-20", -40, card),
      sent("c-1", "mx-card-2", "2026-03-05", -25, card),
    );
    await loadStatements();
    expect(await seed()).toEqual([{ sourceAccountId: cardId, date: "2026-02-28", amountCents: 50000n }]);

    const r = await sync();
    expect(r.accounts.find((a) => a.mercuryAccountId === "mx-card-2")).toMatchObject({ status: "synced", posted: 1 });
    expect(await mercuryRows("mx-card-2")).toEqual([{ id: "c-1", state: "posted" }]);
    // Owed: 500.00 at the opening plus the March charge; the Feb 20 charge is already in the opening.
    expect((await view(cardId))?.balanceCents).toBe(52500n);
  });

  it("skips an account whose statement date is in a locked period and seeds the rest", async () => {
    const lockedId = await addAccount("mx-alpha", "Alpha Savings", "savings");
    const openId = await addAccount("mx-beta", "Beta Savings", "savings");
    await s.setSign("mx-alpha", "asIs");
    await s.setSign("mx-beta", "asIs");
    s.world.statements["mx-alpha"] = [statement("2026-01-01", "2026-01-31", 300)];
    s.world.statements["mx-beta"] = [FEB(700)];
    await loadStatements();
    await setCloseDate(s.db, s.companyId, "2026-01-31", "test");
    expect(await seed()).toEqual([{ sourceAccountId: openId, date: "2026-02-28", amountCents: 70000n }]);
    expect((await view(lockedId))?.startingBalance).toBeNull();
  });
});
