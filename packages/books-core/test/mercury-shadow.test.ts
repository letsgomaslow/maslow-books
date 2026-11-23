import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, bankTransactions, mercuryBooksCategorizations, mercurySyncState } from "../src/db/schema.ts";
import {
  backfillFromMirror,
  createCompany,
  createFileStore,
  importMercuryExport,
  keepOurs,
  pullMercuryBooks,
  readMercuryExport,
  recategorizeEntry,
  saveRule,
  setCloseDate,
  shadowComparison,
  syncMercury,
  useMercuryCategorization,
} from "../src/index.ts";
import { withFixtureCopy } from "./helpers.ts";
import { CHECKING, type SyncScene, sent, syncScene } from "./support/mercury-sync-fixture.ts";
import { answer, type MercuryMock, type MockRequest, startMercuryMock } from "./support/mock-server.ts";

let mock: MercuryMock;
let s: SyncScene;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});

/** The working ledgers' Mercury Books ids (the export brought them), by sort code. */
async function booksLedger(code: string): Promise<string> {
  const res = await s.db.execute<{ ext: string }>(
    sql`select ext_books_id as ext from ledgers where company_id = ${s.companyId} and sort_code = ${code}`,
  );
  const ext = res.rows[0]?.ext;
  if (!ext) throw new Error(`no Books id for ${code}`);
  return ext;
}

/** One Mercury Books journal entry for a synced transaction: the bank line and one category line. */
async function booksEntry(mercuryId: string, cents: number, categoryCode: string, method: string, confidence = 0.9) {
  const out = cents < 0;
  const amount = Math.abs(cents) / 100;
  return {
    id: `books-${mercuryId}`,
    datetime: "2026-03-04T12:00:00Z",
    reviewStatus: "unreviewed",
    autocatResult: { method, confidence, ledgerId: await booksLedger(categoryCode) },
    lineEntries: [
      {
        id: `${mercuryId}-bank`,
        amount,
        debitCredit: out ? "credit" : "debit",
        ledgerId: await booksLedger("1101"),
        transactionId: `tx-${mercuryId}`,
        transaction: { id: `tx-${mercuryId}`, externalMetadataId: mercuryId },
      },
      {
        id: `${mercuryId}-cat`,
        amount,
        debitCredit: out ? "debit" : "credit",
        ledgerId: await booksLedger(categoryCode),
        transactionId: null,
      },
    ],
  };
}

const today = "2026-03-10";
const store = () => createFileStore("/nonexistent-books-files", s.db);
const run = () => syncMercury(s.db, { client: s.client(), store: store() }, s.companyId, { today });

async function entryOf(mercuryId: string): Promise<string> {
  const res = await s.db.execute<{ id: string }>(sql`select l.journal_entry_id as id from journal_lines l
    join bank_transactions bt on bt.id = l.bank_transaction_id where bt.ext_bank_id = ${mercuryId}`);
  const id = res.rows[0]?.id;
  if (!id) throw new Error(`no entry for ${mercuryId}`);
  return id;
}

let booksEntries: unknown[];

beforeEach(async () => {
  mock.reset();
  s = await syncScene(mock);
  // Ours: Meals by a rule, an uncategorized one, and Sales chosen by the owner.
  await saveRule(
    s.db,
    s.companyId,
    { name: "Coffee", match: { descriptionContains: ["coffee"] }, ledgerId: await s.ledgerId("55500") },
    "test",
  );
  s.world.txns.push(
    sent("m-1", CHECKING, "2026-03-03", -12, { counterpartyName: "Blue Bottle Coffee" }),
    sent("m-2", CHECKING, "2026-03-04", -40.5, { counterpartyName: "Figma" }),
    sent("m-3", CHECKING, "2026-03-05", 300, { counterpartyName: "Acme Customer" }),
  );
  booksEntries = [
    await booksEntry("m-1", -1200, "55500", "rule", 1),
    await booksEntry("m-2", -4050, "54020", "llmClassifier", 0.82),
    await booksEntry("m-3", 30000, "41000", "similarity", 0.7),
  ];
  mock.on("GET", "/books/journal-entries", (req: MockRequest) => ({
    body: { journalEntries: req.query.get("pageToken") ? [] : booksEntries, nextPageToken: null },
  }));
  await run();
  const sales = await s.ledgerId("41000");
  await recategorizeEntry(s.db, s.companyId, await entryOf("m-3"), [{ ledgerId: sales, amountCents: -30000n }], "test");
});

describe("pullMercuryBooks", () => {
  it("maps Mercury's categories by banking id", async () => {
    const r = await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to: today });
    expect(r).toEqual({ fetched: 3, stopped: null });
    const rows = await s.db
      .select()
      .from(mercuryBooksCategorizations)
      .where(eq(mercuryBooksCategorizations.companyId, s.companyId));
    const m2 = rows.find((row) => row.mercuryTxnId === "m-2");
    expect(m2).toMatchObject({
      booksEntryId: "books-m-2",
      method: "llmClassifier",
      confidence: 0.82,
      source: "booksApi",
    });
    expect(m2?.lines).toEqual([
      {
        ledgerExtId: await booksLedger("54020"),
        ledgerId: await s.ledgerId("54020"),
        ledgerName: "Software and Subscriptions",
        amountCents: "4050",
      },
    ]);
    const request = mock.requests.find((q) => q.path === "/books/journal-entries");
    expect(request?.query.get("expand")).toBe("lineEntries,lineEntriesTransactions,autocatResult");
    expect(request?.query.get("startDate")).toBe("2026-02-16");
  });

  it("runs inside the daily sync", async () => {
    // The beforeEach sync already pulled.
    expect(await s.db.$count(mercuryBooksCategorizations)).toBe(3);
  });

  it("a Mercury ledger the working books lack is kept by name", async () => {
    const entry = (await booksEntry("m-2", -4050, "54020", "llmClassifier")) as {
      lineEntries: { ledgerId: string; ledgerName?: string }[];
    };
    const cat = entry.lineEntries[1];
    if (cat) Object.assign(cat, { ledgerId: "books-only-ledger", ledgerName: "Dues & Subscriptions" });
    booksEntries = [entry];
    await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to: today });
    const [row] = await s.db
      .select()
      .from(mercuryBooksCategorizations)
      .where(eq(mercuryBooksCategorizations.mercuryTxnId, "m-2"));
    expect(row?.lines).toEqual([
      { ledgerExtId: "books-only-ledger", ledgerId: null, ledgerName: "Dues & Subscriptions", amountCents: "4050" },
    ]);
  });

  it("a 404 before Dec 31 only pauses: the next daily sync tries again (review I2)", async () => {
    mock.on("GET", "/books/journal-entries", answer(404));
    const r = await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to: today });
    expect(r).toEqual({ fetched: 0, stopped: "notFound" });
    const report = await shadowComparison(s.db, s.companyId, {});
    expect(report.frozenOn).toBeNull();
    expect(report.pausedMessage).toBe(
      "Mercury Books didn't answer (404) on Mar 10, 2026. The comparison is paused; each daily sync tries again.",
    );
    expect(report.compared).toBe(3);
    const pulls = () => mock.requests.filter((q) => q.path === "/books/journal-entries").length;
    const before = pulls();
    await syncMercury(s.db, { client: s.client(), store: store() }, s.companyId, { today: "2026-03-11" });
    expect(pulls()).toBe(before + 1);
  });

  it("a 404 on or after Dec 31 freezes the comparison; the rows stay", async () => {
    mock.on("GET", "/books/journal-entries", answer(404));
    const r = await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-12-01", to: "2026-12-31" });
    expect(r).toEqual({ fetched: 0, stopped: "booksEnded" });
    const report = await shadowComparison(s.db, s.companyId, {});
    expect(report).toMatchObject({ frozenOn: "2026-12-31", pausedMessage: null, compared: 3 });
  });

  it("three daily 404s in a row freeze it early; the same day twice counts once", async () => {
    mock.on("GET", "/books/journal-entries", answer(404));
    const pull = (to: string) => pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to });
    expect((await pull("2026-03-10")).stopped).toBe("notFound");
    expect((await pull("2026-03-10")).stopped).toBe("notFound");
    expect((await pull("2026-03-11")).stopped).toBe("notFound");
    expect((await pull("2026-03-12")).stopped).toBe("booksEnded");
    expect((await shadowComparison(s.db, s.companyId, {})).frozenOn).toBe("2026-03-12");
  });

  it("a later successful pull lifts a freeze (a 404 from a wrong path or scope isn't the end)", async () => {
    mock.on("GET", "/books/journal-entries", answer(404));
    for (const to of ["2026-03-10", "2026-03-11", "2026-03-12"]) {
      await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to });
    }
    mock.on("GET", "/books/journal-entries", { journalEntries: booksEntries, nextPageToken: null });
    expect(await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to: today })).toEqual({
      fetched: 3,
      stopped: null,
    });
    const report = await shadowComparison(s.db, s.companyId, {});
    expect(report).toMatchObject({ frozenOn: null, pausedMessage: null });
  });

  it("a Books reply the pull can't read never fails the banking sync (review I1)", async () => {
    const broken = (await booksEntry("m-1", -1200, "55500", "rule")) as { lineEntries: { amount: unknown }[] };
    const cat = broken.lineEntries[1];
    if (cat) cat.amount = null;
    booksEntries = [broken];
    s.world.txns.push(sent("m-4", CHECKING, "2026-03-06", -7));
    const r = await syncMercury(s.db, { client: s.client(), store: store() }, s.companyId, { today: "2026-03-11" });
    expect(r.ok).toBe(true);
    expect(r.accounts.find((a) => a.mercuryAccountId === CHECKING)?.posted).toBe(1);
    const [state] = await s.db.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, s.companyId));
    expect(state).toMatchObject({ booksPull: "error" });
    expect(state?.booksPullDiagnostic).toMatch(/Error: /);
    const [audit] = await s.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.books_error")));
    expect(audit?.after).toEqual({ booksPull: "error" });
    expect(state?.lastOkAt).not.toBeNull();
    expect((await shadowComparison(s.db, s.companyId, {})).pausedMessage).toBe(
      "Mercury Books sent a reply the comparison couldn't read. It is paused; each daily sync tries again.",
    );
  });

  it("a 403 pauses the pull and reports it, without freezing (ruling P19)", async () => {
    mock.on("GET", "/books/journal-entries", answer(403));
    const r = await pullMercuryBooks(s.db, s.client(), s.companyId, { from: "2026-02-16", to: today });
    expect(r).toEqual({ fetched: 0, stopped: "forbidden" });
    const report = await shadowComparison(s.db, s.companyId, {});
    expect(report.frozenOn).toBeNull();
    expect(report.pausedMessage).toBe("Mercury Books refused access (403). The comparison is paused.");
  });
});

describe("shadowComparison", () => {
  it("agreement rate: the same non-bank lines agree; our uncategorized never does", async () => {
    const r = await shadowComparison(s.db, s.companyId, {});
    expect(r).toMatchObject({ compared: 3, agree: 2, disagree: 1, agreementPct: 66.7, frozenOn: null });
    const m1 = r.rows.find((row) => row.description === "Blue Bottle Coffee");
    expect(m1).toMatchObject({
      agree: true,
      locked: false,
      ours: { source: "rule", ruleName: "Coffee" },
      mercury: { method: "rule", confidence: 1 },
      decision: null,
    });
    expect(m1?.ours.ledgers).toEqual([{ ledgerId: await s.ledgerId("55500"), name: "Meals", amountCents: 1200n }]);
    expect(r.byMethod).toEqual([
      { mercuryMethod: "llmClassifier", oursSource: "uncategorized", n: 1, agree: 0 },
      { mercuryMethod: "rule", oursSource: "rule", n: 1, agree: 1 },
      { mercuryMethod: "similarity", oursSource: "user", n: 1, agree: 1 },
    ]);
  });

  it("filters: disagree, agree", async () => {
    expect((await shadowComparison(s.db, s.companyId, { filter: "disagree" })).rows.map((r) => r.description)).toEqual([
      "Figma",
    ]);
    expect((await shadowComparison(s.db, s.companyId, { filter: "agree" })).rows).toHaveLength(2);
  });

  it("use Mercury's recategorizes and records the decision", async () => {
    const entryId = await entryOf("m-2");
    await useMercuryCategorization(s.db, s.companyId, entryId, "owner");
    const r = await shadowComparison(s.db, s.companyId, {});
    const row = r.rows.find((x) => x.entryId === entryId);
    expect(row).toMatchObject({ agree: true, decision: "useMercury" });
    expect(r.agreementPct).toBe(100);
    expect(await s.db.$count(auditLog, eq(auditLog.action, "mercury.shadow_decision"))).toBe(1);
  });

  it("use Mercury's on a locked entry is CLOSED_PERIOD", async () => {
    await setCloseDate(s.db, s.companyId, "2026-03-05", "test");
    await expect(useMercuryCategorization(s.db, s.companyId, await entryOf("m-2"), "owner")).rejects.toMatchObject({
      code: "CLOSED_PERIOD",
    });
    const row = (await shadowComparison(s.db, s.companyId, {})).rows.find((x) => x.description === "Figma");
    expect(row).toMatchObject({ locked: true, decision: null });
  });

  it("use Mercury's needs Mercury's ledger in the working chart", async () => {
    await s.db
      .update(mercuryBooksCategorizations)
      .set({ lines: [{ ledgerExtId: "x", ledgerId: null, ledgerName: "Dues", amountCents: "4050" }] })
      .where(eq(mercuryBooksCategorizations.mercuryTxnId, "m-2"));
    await expect(useMercuryCategorization(s.db, s.companyId, await entryOf("m-2"), "owner")).rejects.toMatchObject({
      code: "MERCURY_LEDGER_MISSING",
    });
  });

  it("keep ours records the decision; the row stays a disagreement", async () => {
    const entryId = await entryOf("m-2");
    await keepOurs(s.db, s.companyId, entryId, "owner");
    const row = (await shadowComparison(s.db, s.companyId, {})).rows.find((x) => x.entryId === entryId);
    expect(row).toMatchObject({ agree: false, decision: "keepOurs" });
  });

  it("the mirror is read-only", async () => {
    const { id: mirror } = await createCompany(s.db, {
      name: "Mirror",
      booksStartDate: "2025-01-01",
      kind: "mirror",
      mercuryRole: "mirror",
    });
    await expect(keepOurs(s.db, mirror, "x", "owner")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
  });
});

describe("backfillFromMirror", () => {
  /** A copy of the mini export that also holds Mercury Books' entry for synced transaction m-2 (Software). */
  async function addSyncedEntry(dir: string) {
    const data = await readMercuryExport(dir);
    const ledger = (code: string) => data.ledgers.find((l) => l.sortCode === code)?.id ?? "";
    const checking = data.sourceAccounts.find((a) => a.name === "Mercury Checking")?.id ?? "";
    const entry = {
      id: "books-m-2",
      description: "Figma",
      datetime: "2026-03-04T12:00:00Z",
      creationSource: "transaction",
      reviewStatus: "unreviewed",
      autocatResult: { method: "llmClassifier", confidence: 0.82 },
      lineEntries: [
        {
          id: "m2-bank",
          amount: 40.5,
          debitCredit: "credit",
          ledgerId: ledger("1101"),
          transactionId: "tx-m-2",
          transaction: { id: "tx-m-2", externalMetadataId: "m-2" },
        },
        { id: "m2-cat", amount: 40.5, debitCredit: "debit", ledgerId: ledger("54020"), transactionId: null },
      ],
    };
    const tx = {
      id: "tx-m-2",
      sourceAccountId: checking,
      amount: -40.5,
      datetime: "2026-03-04T12:00:00Z",
      description: "Figma",
      postedStatus: "posted",
    };
    const append = async (file: string, record: unknown) => {
      const existing = (await readFile(file, "utf8")).trimEnd();
      await writeFile(file, `${existing}\n${JSON.stringify(record)}\n`);
    };
    await append(join(dir, "journal-entries", "2026-03.jsonl"), entry);
    await append(join(dir, "transactions", checking, "2026.jsonl"), tx);
  }

  it("fills a missed day from a mirror import holding the same banking ids", async () => {
    await s.db.delete(mercuryBooksCategorizations).where(eq(mercuryBooksCategorizations.mercuryTxnId, "m-2"));
    await withFixtureCopy(addSyncedEntry, async (dir) => {
      const { id: mirror } = await createCompany(s.db, {
        name: "Mercury mirror",
        booksStartDate: "2025-01-01",
        kind: "mirror",
        mercuryRole: "mirror",
      });
      await importMercuryExport(s.db, { exportDir: dir, companyId: mirror, mode: "mirror", actor: "test" });
      const r = await backfillFromMirror(s.db, s.companyId, mirror);
      expect(r).toEqual({ filled: 1 });
    });
    const [row] = await s.db
      .select()
      .from(mercuryBooksCategorizations)
      .where(
        and(
          eq(mercuryBooksCategorizations.companyId, s.companyId),
          eq(mercuryBooksCategorizations.mercuryTxnId, "m-2"),
        ),
      );
    expect(row).toMatchObject({ source: "mirror", booksEntryId: "books-m-2", method: "llmClassifier" });
    expect(row?.lines).toEqual([
      {
        ledgerExtId: await booksLedger("54020"),
        ledgerId: await s.ledgerId("54020"),
        ledgerName: "Software and Subscriptions",
        amountCents: "4050",
      },
    ]);
    expect(await s.db.$count(bankTransactions, eq(bankTransactions.companyId, s.companyId))).toBeGreaterThan(0);
  });
});
