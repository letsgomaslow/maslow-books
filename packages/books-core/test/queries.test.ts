import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { autocatResults, journalEntries, ledgers } from "../src/db/schema.ts";
import {
  type CashFlowLedgerRow,
  cashFlowAnalysis,
  createCompany,
  getEntryDetail,
  importMercuryExport,
  listJournalEntries,
  listLineEntries,
  listTransactions,
  type TransactionRow,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

describe("read queries", () => {
  let db: BooksDb;
  let companyId: string;
  let mirrorId: string;
  let otherCompanyId: string;
  beforeAll(async () => {
    db = await newTestDb();
    const make = async (name: string, kind: "working" | "mirror"): Promise<string> => {
      const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01", kind });
      await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: kind, actor: "test" });
      return id;
    };
    companyId = await make("Queries A", "working");
    otherCompanyId = await make("Queries B", "working");
    mirrorId = await make("Queries mirror", "mirror");
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  const byPrefix = (rows: { description: string }[], prefix: string) => {
    const row = rows.find((r) => r.description.startsWith(prefix));
    if (!row) throw new Error(`no row ${prefix}`);
    return row;
  };
  const prefixes = (rows: { description: string }[]): string[] => rows.map((r) => r.description.slice(0, 2));
  const ledgerId = async (cid: string, name: string): Promise<string> => {
    const [row] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, cid), eq(ledgers.name, name)));
    if (!row) throw new Error(`no ledger ${name}`);
    return row.id;
  };

  it("listTransactions defaults to every bank transaction, newest first", async () => {
    const { rows, total } = await listTransactions(db, companyId, {});
    expect(total).toBe(8);
    expect(prefixes(rows)).toEqual(["E9", "E8", "E7", "E6", "E5", "E4", "E3", "E2"]);
  });

  it("filters by tab, review status, search and absolute amount", async () => {
    expect(prefixes((await listTransactions(db, companyId, { tab: "card" })).rows)).toEqual(["E6", "E3"]);
    expect(prefixes((await listTransactions(db, companyId, { tab: "bank" })).rows)).toHaveLength(6);
    // The mirror keeps Mercury's own review flags; the working import marks everything before the close date reviewed.
    const unreviewed = await listTransactions(db, mirrorId, { review: "unreviewed" });
    expect(unreviewed.total).toBe(3);
    expect(prefixes(unreviewed.rows)).toEqual(["E9", "E8", "E2"]);
    expect(prefixes((await listTransactions(db, companyId, { review: "unreviewed" })).rows)).toEqual([
      "E9",
      "E8",
      "E7",
      "E6",
    ]);
    expect(prefixes((await listTransactions(db, companyId, { search: "BISTRO" })).rows)).toEqual(["E3"]);
    const big = await listTransactions(db, companyId, { minCents: 20000n });
    expect(prefixes(big.rows)).toEqual(["E9", "E4", "E2"]);
    const small = await listTransactions(db, companyId, { maxCents: 1000n });
    expect(prefixes(small.rows)).toEqual(["E8"]);
  });

  it("filters by date, ledger, badge and sorts", async () => {
    const dated = await listTransactions(db, companyId, { from: "2026-01-01", to: "2026-02-28" });
    expect(prefixes(dated.rows)).toEqual(["E8", "E7", "E6"]);
    const meals = await ledgerId(companyId, "Meals");
    expect(prefixes((await listTransactions(db, companyId, { ledgerId: meals })).rows)).toEqual(["E3"]);
    const uncat = await listTransactions(db, companyId, { badges: ["uncategorized"] });
    expect(prefixes(uncat.rows)).toEqual(["E8"]);
    const asc = await listTransactions(db, companyId, { sort: "amountAsc", limit: 2 });
    expect(prefixes(asc.rows)).toEqual(["E4", "E7"]);
  });

  it("pages against dateDesc", async () => {
    const page = await listTransactions(db, companyId, { limit: 3, offset: 3 });
    expect(page.total).toBe(8);
    expect(prefixes(page.rows)).toEqual(["E6", "E5", "E4"]);
  });

  it("derives badge, amount, categories and locked per row", async () => {
    const { rows } = await listTransactions(db, companyId, {});
    const e8 = byPrefix(rows, "E8") as TransactionRow;
    expect(e8.badge).toBe("uncategorized");
    const e2 = byPrefix(rows, "E2") as TransactionRow;
    expect(e2.badge).toBe("auto");
    expect(e2.amountCents).toBe(50000n);
    expect(e2.categories).toMatchObject([{ ledgerName: "Sales Revenue", amountCents: -50000n }]);
    expect(e2.reviewStatus).toBe("reviewed");
    expect(e2.sourceKind).toBe("bank");
    const e3 = byPrefix(rows, "E3") as TransactionRow;
    expect(e3.amountCents).toBe(-4025n);
    expect(e3.sourceKind).toBe("card");
    expect(e3.categories).toMatchObject([{ ledgerName: "Meals", amountCents: 4025n }]);
    for (const r of rows) expect(r.locked).toBe(r.date <= "2025-12-31");
    expect(rows.some((r) => r.locked)).toBe(true);
    expect(rows.some((r) => !r.locked)).toBe(true);
  });

  it("derives manual, matched and rule badges in priority order", async () => {
    const { rows } = await listTransactions(db, otherCompanyId, {});
    const badgeOf = async (prefix: string) =>
      byPrefix((await listTransactions(db, otherCompanyId, {})).rows, prefix) as TransactionRow;
    const set = (prefix: string, v: Partial<typeof journalEntries.$inferInsert>) =>
      db
        .update(journalEntries)
        .set(v)
        .where(eq(journalEntries.id, (byPrefix(rows, prefix) as TransactionRow).entryId));
    await set("E9", { categorizationMethod: "user" });
    await set("E7", { creationSource: "paymentApplication", categorizationMethod: "user" });
    expect((await badgeOf("E9")).badge).toBe("manual");
    expect((await badgeOf("E7")).badge).toBe("matched");
    await db.insert(autocatResults).values({
      companyId: otherCompanyId,
      journalEntryId: (await badgeOf("E6")).entryId,
      method: "rules",
      source: "rule",
    });
    expect((await badgeOf("E6")).badge).toBe("rule");
    expect((await badgeOf("E3")).badge).toBe("auto");
  });

  it("getEntryDetail returns lines, bank transaction and autocat", async () => {
    const { rows } = await listTransactions(db, companyId, { search: "bistro" });
    const detail = await getEntryDetail(db, companyId, rows[0]?.entryId ?? "");
    expect(detail.lines).toHaveLength(2);
    expect(detail.bankTransactions).toHaveLength(1);
    expect(detail.bankTransactions[0]?.cardLast4).toBe("0000");
    expect(detail.autocat?.method).toBe("llmClassifier");
    expect(detail.entry.locked).toBe(true);
    expect(detail.entry.badge).toBe("auto");
    expect(Array.isArray(detail.history)).toBe(true);
  });

  it("getEntryDetail rejects another company's entry", async () => {
    const { rows } = await listTransactions(db, companyId, {});
    const entryId = rows[0]?.entryId ?? "";
    await expect(getEntryDetail(db, otherCompanyId, entryId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getEntryDetail(db, companyId, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("listLineEntries gives opening balance and running balances", async () => {
    const checking = await ledgerId(companyId, "Checking");
    const out = await listLineEntries(db, companyId, { from: "2026-01-01", to: "2026-03-31", ledgerId: checking });
    expect(out.openingBalanceCents).toBe(110000n);
    expect(out.total).toBe(3);
    expect(out.rows.map((r) => r.runningBalanceCents)).toEqual([95000n, 94250n, 119250n]);
    expect(out.rows[0]).toMatchObject({
      debitCents: 0n,
      creditCents: 15000n,
      contraLedgerNames: ["Transfers Between Accounts"],
    });
    const all = await listLineEntries(db, companyId, { from: "2025-01-01", to: "2026-03-31" });
    expect(all.openingBalanceCents).toBeNull();
    expect(all.rows[0]?.runningBalanceCents).toBeNull();
  });

  it("listLineEntries can include descendant ledgers", async () => {
    const cash = await ledgerId(companyId, "Cash and Cash Equivalents");
    const own = await listLineEntries(db, companyId, { from: "2025-01-01", to: "2026-03-31", ledgerId: cash });
    expect(own.total).toBe(0);
    const tree = await listLineEntries(db, companyId, {
      from: "2025-01-01",
      to: "2026-03-31",
      ledgerId: cash,
      includeDescendants: true,
    });
    expect(tree.total).toBe(7);
  });

  it("listLineEntries cashMovement keeps exactly the lines the cash flow analysis counts", async () => {
    const range = { from: "2025-01-01", to: "2026-03-31" };
    // E6 is a card purchase (Dr Software, Cr Card): it touches no cash ledger, so it moved no cash.
    const software = await ledgerId(companyId, "Software and Subscriptions");
    const every = await listLineEntries(db, companyId, { ...range, ledgerId: software });
    const cash = await listLineEntries(db, companyId, { ...range, ledgerId: software, cashMovement: true });
    expect(every.rows.map((r) => r.description)).toEqual(["E6 Placeholder Software"]);
    expect(cash.total).toBe(0);
    expect(cash.rows).toEqual([]);

    // Every counter-ledger's filtered lines total the report's figure (inflow-positive = credit - debit).
    const cf = await cashFlowAnalysis(db, companyId, { startDate: range.from, endDate: range.to, period: "total" });
    const flat = (rows: CashFlowLedgerRow[]): CashFlowLedgerRow[] => rows.flatMap((r) => [r, ...flat(r.children)]);
    expect(flat(cf.ledgers).length).toBeGreaterThan(0);
    for (const flow of flat(cf.ledgers)) {
      const lines = await listLineEntries(db, companyId, {
        ...range,
        ledgerId: flow.ledgerId,
        includeDescendants: true,
        cashMovement: true,
        limit: 500,
      });
      const inflow = lines.rows.reduce((acc, r) => acc + r.creditCents - r.debitCents, 0n);
      expect({ ledger: flow.name, inflow }).toEqual({ ledger: flow.name, inflow: flow.totalNetCashFlows[0] });
    }
  });

  it("listJournalEntries filters by creation source and ledger type", async () => {
    const manual = await listJournalEntries(db, companyId, { creationSources: ["manual"] });
    expect(manual.total).toBe(1);
    expect(manual.rows[0]).toMatchObject({ amountCents: 100000n, locked: true, debitLedgerNames: ["Checking"] });
    const all = await listJournalEntries(db, companyId, {});
    expect(all.total).toBe(9);
    const revenue = await listJournalEntries(db, companyId, { ledgerType: "revenue" });
    expect(revenue.total).toBe(1);
  });
});
