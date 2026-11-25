// Plan 5 Task 7b, copy run 2: a Mercury Books export keeps a card row's amount charge-positive while its journal line
// credits the card. Mercury's API returns the charge negative, which is the card ledger's own (debit-positive) effect,
// and its statement balances say what is owed as a negative number. The books must read the ledger effect, so the
// card detects as-is, isn't paused, posts new charges as credits, reconciles, and never re-books an exported row.
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bankTransactions,
  importBatches,
  mercuryAccounts,
  mercuryStatements,
  mercuryTransactions,
  tasks,
} from "../src/db/schema.ts";
import {
  createFileStore,
  detectCardSign,
  getBatchReview,
  getEntryDetail,
  loadMercuryStatementHistory,
  postEntry,
  reconciliationPeriods,
  syncMercury,
} from "../src/index.ts";
import {
  bankRowCount,
  CARD,
  type MockStatement,
  type MockTxn,
  type SyncScene,
  sent,
  syncScene,
} from "./support/mercury-sync-fixture.ts";
import { type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

let mock: MercuryMock;
let s: SyncScene;
let cardLedger: string;
let cardSource: string;

const TODAY = "2026-03-20";

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});

/** Every card row the mini export holds, stored as the real export stores it: the charge positive. */
async function exportConvention() {
  await s.db
    .update(bankTransactions)
    .set({ amountCents: sql`-${bankTransactions.amountCents}` })
    .where(and(eq(bankTransactions.companyId, s.companyId), eq(bankTransactions.sourceAccountId, cardSource)));
}

interface Exported {
  id: string | null;
  date: string;
  /** The charge in cents (positive: what the export stores; the ledger line credits the card by it). */
  charge: bigint;
  text: string;
}

/** A card row as the export books it: `amount_cents` +charge, its card line −charge, the expense +charge. */
async function exported(row: Exported): Promise<{ btId: string; entryId: string }> {
  const btId = crypto.randomUUID();
  await s.db.insert(bankTransactions).values({
    id: btId,
    companyId: s.companyId,
    sourceAccountId: cardSource,
    extBankId: row.id,
    amountCents: row.charge,
    description: row.text,
    postedAt: new Date(`${row.date}T15:00:00Z`),
  });
  const expense = await s.ledgerId("59900");
  const lines = [
    { ledgerId: cardLedger, amountCents: -row.charge, bankTransactionId: btId },
    { ledgerId: expense, amountCents: row.charge },
  ];
  const entry = { date: row.date, description: row.text, creationSource: "transaction", lines };
  const { id: entryId } = await postEntry(s.db, s.companyId, entry, "test");
  return { btId, entryId };
}

/** Three exported card charges in February (open year), and what Mercury returns for them: the charge negative. */
const FEB: Exported[] = [
  { id: "x-1", date: "2026-02-03", charge: 1_250n, text: "Payee x-1" },
  { id: "x-2", date: "2026-02-10", charge: 4_000n, text: "Payee x-2" },
  { id: "x-3", date: "2026-02-20", charge: 990n, text: "Payee x-3" },
];
const mercuryOf = (r: Exported): MockTxn => sent(r.id ?? "", CARD, r.date, -Number(r.charge) / 100);

beforeEach(async () => {
  mock.reset();
  s = await syncScene(mock);
  cardLedger = await s.ledgerId("2101");
  cardSource = await s.sourceId("Mercury Credit");
  await exportConvention();
  for (const r of FEB) await exported(r);
  s.world.ignoreDates = true;
  s.world.txns.push(...FEB.map(mercuryOf));
});

const run = (today = TODAY) =>
  syncMercury(s.db, { client: s.client(), store: createFileStore("/nonexistent-books-files", s.db) }, s.companyId, {
    today,
  });

/** The card ledger's debit-positive balance at the end of `date`, in dollars (what Mercury's statement says). */
async function ledgerAt(date: string): Promise<number> {
  const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
    from journal_lines l join journal_entries e on e.id = l.journal_entry_id
    where l.ledger_id = ${cardLedger} and e.entry_date <= ${date}::date`);
  return Number(res.rows[0]?.total ?? "0") / 100;
}

const stateOf = async (id: string) =>
  (
    await s.db
      .select()
      .from(mercuryTransactions)
      .where(and(eq(mercuryTransactions.companyId, s.companyId), eq(mercuryTransactions.mercuryId, id)))
  )[0];

const changeTasks = () =>
  s.db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, s.companyId), eq(tasks.kind, "mercuryChangedAfterPost")));

const unchecked = () =>
  s.db
    .update(mercuryAccounts)
    .set({ cardSign: null, cardSignEvidence: null, signVerifiedOn: null })
    .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, CARD)));

describe("an exported card stored charge-positive (copy run 2)", () => {
  it("the overlap reads the ledger effect: the card is as-is", async () => {
    const r = await detectCardSign(s.db, s.client(), s.companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence[0]).toMatchObject({ method: "overlap", matches: 3, agreeing: 3 });
  });

  it("a row with no ledger line keeps its stored amount: a genuine flip is still a flip", async () => {
    // Synced-history rows without a line, stored in the books' terms, that Mercury returns negated.
    const rows = ["h-1", "h-2", "h-3"].map((id, i) => ({ id, cents: BigInt(-(i + 1) * 1000) }));
    await s.db.insert(bankTransactions).values(
      rows.map((r) => ({
        companyId: s.companyId,
        sourceAccountId: cardSource,
        extBankId: r.id,
        amountCents: r.cents,
      })),
    );
    s.world.txns = rows.map((r) => sent(r.id, CARD, "2026-02-25", -Number(r.cents) / 100));
    expect((await detectCardSign(s.db, s.client(), s.companyId, CARD)).sign).toBe("flipped");
  });

  it("with a self-consistent statement the card syncs, posts charges as credits, and every period reconciles", async () => {
    await unchecked();
    const feb14 = await ledgerAt("2026-02-14");
    const newCharge = sent("c-new", CARD, "2026-03-05", -25);
    s.world.txns.push(newCharge);
    const lines = [...FEB.filter((r) => r.date > "2026-02-14").map(mercuryOf), newCharge];
    const mar14 = feb14 + lines.reduce((sum, t) => sum + t.amount, 0);
    const statements: MockStatement[] = [
      { id: "c-mar", startDate: "2026-02-15T00:00:00Z", endDate: "2026-03-14T00:00:00Z", endingBalance: mar14 },
      { id: "c-feb", startDate: "2026-01-15T00:00:00Z", endDate: "2026-02-14T00:00:00Z", endingBalance: feb14 },
    ];
    s.world.statements[CARD] = statements.map((st, i) =>
      i === 0 ? { ...st, startingBalance: feb14, transactions: lines.map((t) => t.id) } : st,
    );
    const r = await run();
    expect(r.accounts.find((a) => a.mercuryAccountId === CARD)).toMatchObject({ status: "synced", posted: 1 });
    const [bt] = await s.db.select().from(bankTransactions).where(eq(bankTransactions.extBankId, "c-new"));
    expect(bt?.amountCents).toBe(-2_500n);
    const res = await s.db.execute<{ cents: string }>(sql`select amount_cents::text as cents from journal_lines
      where bank_transaction_id = ${bt?.id ?? ""} and ledger_id = ${cardLedger}`);
    expect(res.rows.map((l) => BigInt(l.cents))).toEqual([-2_500n]);
    expect(await ledgerAt("2026-03-14")).toBeCloseTo(mar14, 2);
    // The sync stored the current statement; it matches the books, so the detector raises nothing.
    const mismatches = await s.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, s.companyId), eq(tasks.kind, "mercuryStatementMismatch")));
    expect(mismatches).toEqual([]);

    await loadMercuryStatementHistory(s.db, s.client(), s.companyId, { since: "2026-01-01", today: TODAY }, "t");
    const periods = await reconciliationPeriods(s.db, s.companyId, cardSource, 2026, TODAY);
    for (const end of ["2026-02-14", "2026-03-14"]) {
      const p = periods.find((x) => x.endDate === end);
      expect(p).toMatchObject({ statement: { source: "mercury" }, differenceCents: 0n });
      expect(p?.ledgerCents).not.toBe(0n);
    }
  });

  it("an overlapping exported row is a duplicate, never a review, a task or a second booking", async () => {
    const before = await bankRowCount(s.db, s.companyId);
    const r = await run();
    expect(r.accounts.find((a) => a.mercuryAccountId === CARD)).toMatchObject({ duplicates: 3, needsReview: 0 });
    for (const row of FEB) expect((await stateOf(row.id ?? ""))?.state).toBe("duplicate");
    expect(await changeTasks()).toEqual([]);
    expect(await bankRowCount(s.db, s.companyId)).toBe(before);
    // The batch review shows each row beside the exported row it repeats, both in the books' terms.
    const [batch] = await s.db.select().from(importBatches).where(eq(importBatches.sourceAccountId, cardSource));
    const review = await getBatchReview(s.db, s.companyId, batch?.id ?? "");
    const charges = FEB.map((row) => [-row.charge, -row.charge]);
    expect(review.rows.map((row) => [row.amountCents, row.duplicateOf?.amountCents])).toEqual(charges);
    // A second run changes nothing.
    const again = await run();
    expect(again.accounts.find((a) => a.mercuryAccountId === CARD)).toMatchObject({ needsReview: 0, posted: 0 });
    expect(await changeTasks()).toEqual([]);
  });

  it("an exported row without a banking id is recognized by date and amount, never posted again", async () => {
    await exported({ id: null, date: "2026-03-04", charge: 6_600n, text: "Payee c-nobank" });
    s.world.txns.push(sent("c-nobank", CARD, "2026-03-04", -66));
    const before = await bankRowCount(s.db, s.companyId);
    await run();
    expect(await bankRowCount(s.db, s.companyId)).toBe(before);
    const row = await stateOf("c-nobank");
    const res = await s.db.execute<{ status: string }>(
      sql`select status from import_rows where id = ${row?.importRowId ?? ""}`,
    );
    expect([row?.state, res.rows[0]?.status]).toEqual(["duplicate", "duplicate"]);
  });

  it("the entry shows an exported card row in the books' terms", async () => {
    const { entryId } = await exported({ id: "x-shown", date: "2026-02-26", charge: 3_000n, text: "Payee x-shown" });
    const detail = await getEntryDetail(s.db, s.companyId, entryId);
    expect(detail.bankTransactions.map((b) => b.amountCents)).toEqual([-3_000n]);
  });
});

describe("card statement balances follow Mercury's statement fields, not the transaction sign", () => {
  it("a stale card statement stored with the old sign is corrected once", async () => {
    await s.setSign(CARD, "flipped");
    const owed = await ledgerAt("2026-02-14");
    s.world.statements[CARD] = [
      { id: "c-feb", startDate: "2026-01-15T00:00:00Z", endDate: "2026-02-14T00:00:00Z", endingBalance: owed },
    ];
    const cents = BigInt(Math.round(owed * 100));
    await s.db.insert(mercuryStatements).values({
      companyId: s.companyId,
      mercuryAccountId: CARD,
      ledgerId: cardLedger,
      endDate: "2026-02-14",
      endingCents: cents,
      expectedCents: -cents,
    });
    const opts = { since: "2026-01-01", today: TODAY };
    await loadMercuryStatementHistory(s.db, s.client(), s.companyId, opts, "t");
    const [row] = await s.db.select().from(mercuryStatements).where(eq(mercuryStatements.mercuryAccountId, CARD));
    expect(row?.expectedCents).toBe(cents);
    const before = row?.checkedAt;
    await loadMercuryStatementHistory(s.db, s.client(), s.companyId, opts, "t");
    const [again] = await s.db.select().from(mercuryStatements).where(eq(mercuryStatements.mercuryAccountId, CARD));
    expect(again?.checkedAt).toEqual(before);
  });
});
