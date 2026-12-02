import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, bankTransactions, companies, journalEntries, journalLines } from "../src/db/schema.ts";
import { categorizeEntries, listRules, postBatch, saveRule, undoCategorizeEntries } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let companyId: string;
let checking: { id: string; ledgerId: string };
let software: string;

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  companyId = books.companyId;
  checking = await books.account("Mercury Checking", "checking");
  software = await books.ledger("54020");
});
afterEach(async () => {
  await books.close();
  await closeDatabase(db);
});

/** Stages and posts `rows` on Mercury Checking (all Uncategorized); returns the entry id of each, in order. */
async function post(rows: [date: string, description: string, cents: bigint][]): Promise<string[]> {
  const batchId = await books.stage(
    checking.id,
    rows.map(([d, desc, c]) => row(d, desc, c)),
  );
  await postBatch(db, companyId, batchId, "test");
  const ids: string[] = [];
  for (const [d, desc, c] of rows) {
    const [hit] = await db
      .select({ id: journalLines.journalEntryId })
      .from(journalLines)
      .innerJoin(bankTransactions, eq(bankTransactions.id, journalLines.bankTransactionId))
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
      .where(
        and(
          eq(bankTransactions.description, desc),
          eq(bankTransactions.amountCents, c),
          eq(journalEntries.entryDate, d),
        ),
      );
    if (!hit) throw new Error(`not posted: ${desc}`);
    ids.push(hit.id);
  }
  return ids;
}

const statuses = async (ids: string[]) => {
  const rows = await db.select().from(journalEntries).where(inArray(journalEntries.id, ids));
  return ids.map((id) => rows.find((r) => r.id === id)?.reviewStatus);
};

/** Each entry's category lines (not the bank line), as `ledgerId amount`, and its method and status. */
async function shape(id: string) {
  const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, id));
  const lines = await db
    .select()
    .from(journalLines)
    .where(and(eq(journalLines.journalEntryId, id), isNull(journalLines.bankTransactionId)))
    .orderBy(asc(journalLines.sortOrder));
  return {
    lines: lines.map((l) => `${l.ledgerId} ${l.amountCents}`),
    method: entry?.categorizationMethod,
    reviewStatus: entry?.reviewStatus,
  };
}

describe("categorizeEntries", () => {
  it("categorizes a group, approves it, and optionally makes a rule with the row's direction", async () => {
    const [a, b] = (await post([
      ["2026-03-02", "GOOGLE WORKSPACE", -1200n],
      ["2026-03-05", "GOOGLE WORKSPACE", -2400n],
    ])) as [string, string];
    const r = await categorizeEntries(db, companyId, { entryIds: [a, b], ledgerId: software, makeRule: true }, "owner");
    expect(r.prior).toHaveLength(2);
    expect(r.prior.map((p) => p.entryId)).toEqual([a, b]);
    expect(await statuses([a, b])).toEqual(["reviewed", "reviewed"]);
    expect((await shape(a)).lines).toEqual([`${software} 1200`]);
    expect((await shape(b)).lines).toEqual([`${software} 2400`]);
    const rules = await listRules(db, companyId);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe(r.ruleId);
    expect(rules[0]?.ledgerId).toBe(software);
    expect(rules[0]?.match.direction).toBe("out");
    expect(rules[0]?.match.descriptionContains).toEqual(["GOOGLE WORKSPACE"]);
  });

  it("makes no rule without makeRule, and takes money in as direction in", async () => {
    const [a] = (await post([["2026-03-02", "STRIPE PAYOUT", 5000n]])) as [string];
    const income = await books.ledger("41000");
    const r = await categorizeEntries(db, companyId, { entryIds: [a], ledgerId: income, makeRule: false }, "owner");
    expect(r.ruleId).toBeNull();
    expect((await shape(a)).lines).toEqual([`${income} -5000`]);
    expect(await listRules(db, companyId)).toEqual([]);
    const withRule = await categorizeEntries(db, companyId, { entryIds: [a], ledgerId: income, makeRule: true }, "o");
    expect((await listRules(db, companyId))[0]?.match.direction).toBe("in");
    expect(withRule.ruleId).not.toBeNull();
  });

  it("returns ruleId null, and still saves the pick, when no rule can be formed for the payee", async () => {
    const [a] = (await post([["2026-03-02", "1234567 ###", -900n]])) as [string];
    const r = await categorizeEntries(db, companyId, { entryIds: [a], ledgerId: software, makeRule: true }, "owner");
    expect(r.ruleId).toBeNull();
    expect(await listRules(db, companyId)).toEqual([]);
    expect(await statuses([a])).toEqual(["reviewed"]);
  });

  it("writes each repeated id once", async () => {
    const [a] = (await post([["2026-03-02", "GOOGLE WORKSPACE", -1200n]])) as [string];
    const r = await categorizeEntries(db, companyId, { entryIds: [a, a], ledgerId: software, makeRule: false }, "o");
    expect(r.prior).toHaveLength(1);
    expect(r.prior[0]?.reviewStatus).toBe("unreviewed");
  });

  it("Always do this wins over an older rule that already catches the payee; Undo lets the old rule win again", async () => {
    const travel = await books.ledger("55400");
    const old = await saveRule(
      db,
      companyId,
      { name: "Google", match: { descriptionContains: ["GOOGLE WORKSPACE"], direction: "out" }, ledgerId: software },
      "test",
    );
    const [a, b] = (await post([
      ["2026-03-02", "GOOGLE WORKSPACE", -1200n],
      ["2026-03-05", "GOOGLE WORKSPACE", -2400n],
    ])) as [string, string];
    expect((await shape(a)).method).toBe("rule");
    const r = await categorizeEntries(db, companyId, { entryIds: [a, b], ledgerId: travel, makeRule: true }, "owner");
    const rules = await listRules(db, companyId);
    expect(rules.map((x) => x.id)).toEqual([r.ruleId, old.id]);
    expect(rules[0]?.priority).toBeLessThan(old.priority);

    const [next] = (await post([["2026-03-09", "GOOGLE WORKSPACE", -3600n]])) as [string];
    expect((await shape(next)).lines).toEqual([`${travel} 3600`]);

    await undoCategorizeEntries(db, companyId, r, "owner");
    expect((await listRules(db, companyId)).map((x) => x.id)).toEqual([old.id]);
    const [later] = (await post([["2026-03-12", "GOOGLE WORKSPACE", -4800n]])) as [string];
    expect((await shape(later)).lines).toEqual([`${software} 4800`]);
  });

  it("undo restores both rows and removes the rule", async () => {
    const [a, b] = (await post([
      ["2026-03-02", "GOOGLE WORKSPACE", -1200n],
      ["2026-03-05", "GOOGLE WORKSPACE", -2400n],
    ])) as [string, string];
    const before = [await shape(a), await shape(b)];
    const r = await categorizeEntries(db, companyId, { entryIds: [a, b], ledgerId: software, makeRule: true }, "owner");
    await undoCategorizeEntries(db, companyId, r, "owner");
    expect([await shape(a), await shape(b)]).toEqual(before);
    expect(await statuses([a, b])).toEqual(["unreviewed", "unreviewed"]);
    expect(await listRules(db, companyId)).toEqual([]);
    const actions = (await db.select().from(auditLog).where(eq(auditLog.companyId, companyId))).map((x) => x.action);
    expect(actions.filter((x) => x === "entry.restore_categorization")).toHaveLength(2);
    expect(actions).toContain("rule.delete");
  });

  it("refuses the whole group when any row is in a locked month", async () => {
    const [open, locked] = (await post([
      ["2026-03-05", "GOOGLE WORKSPACE", -1200n],
      ["2026-02-10", "GOOGLE WORKSPACE", -2400n],
    ])) as [string, string];
    const before = await shape(open);
    await db.update(companies).set({ closeDate: "2026-02-28" }).where(eq(companies.id, companyId));
    await expect(
      categorizeEntries(db, companyId, { entryIds: [open, locked], ledgerId: software, makeRule: true }, "owner"),
    ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect(await shape(open)).toEqual(before);
    expect(await listRules(db, companyId)).toEqual([]);
  });

  it("undo refuses as a whole when a row has since been locked", async () => {
    const [a, b] = (await post([
      ["2026-03-05", "GOOGLE WORKSPACE", -1200n],
      ["2026-02-10", "GOOGLE WORKSPACE", -2400n],
    ])) as [string, string];
    const r = await categorizeEntries(db, companyId, { entryIds: [a, b], ledgerId: software, makeRule: true }, "owner");
    await db.update(companies).set({ closeDate: "2026-02-28" }).where(eq(companies.id, companyId));
    await expect(undoCategorizeEntries(db, companyId, r, "owner")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect(await statuses([a, b])).toEqual(["reviewed", "reviewed"]);
    expect(await listRules(db, companyId)).toHaveLength(1);
  });
});
