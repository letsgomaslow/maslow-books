import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  auditLog,
  autocatResults,
  customers,
  invoices,
  journalEntries,
  journalLines,
  paymentApplications,
} from "../src/db/schema.ts";
import {
  applyRuleToExisting,
  BANK_PREFIX_WORDS,
  categorizeGroup,
  createCompany,
  deleteRule,
  editRow,
  firstMatchingRule,
  getBatchReview,
  getEntryDetail,
  groupKey,
  listRules,
  listTransactions,
  payeeKey,
  postBatch,
  postEntry,
  previewRule,
  reorderRules,
  ruleFromCategorization,
  rulesSuggester,
  saveRule,
  setCloseDate,
  setReviewStatus,
  undoBatch,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let checking: { id: string; ledgerId: string };

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  checking = await books.account("Checking", "checking");
});
afterEach(async () => {
  await books.close();
});

const rule = async (name: string, terms: string[], code: string, extra: Record<string, unknown> = {}) =>
  saveRule(
    db,
    books.companyId,
    { name, match: { descriptionContains: terms }, ledgerId: await books.ledger(code), ...extra },
    "test",
  );

const review = (batchId: string) => getBatchReview(db, books.companyId, batchId);

async function transactionsOf(description: string) {
  const { rows } = await listTransactions(db, books.companyId, { limit: 500 });
  return rows.filter((r) => r.description === description);
}

describe("matching", () => {
  it("priority decides", async () => {
    const software = await rule("Northwind", ["NORTHWIND"], "54020", { priority: 10 });
    const hosting = await rule("Northwind hosting", ["northwind cloud"], "53930", { priority: 5 });
    const rules = await listRules(db, books.companyId);
    expect(rules.map((r) => r.id)).toEqual([hosting.id, software.id]);
    const hit = firstMatchingRule(rules, {
      description: "NORTHWIND CLOUD 8812",
      amountCents: -1000n,
      sourceAccountId: "a",
    });
    expect(hit?.id).toBe(hosting.id);
    expect(
      firstMatchingRule(rules, { description: "Northwind Analytics", amountCents: -1n, sourceAccountId: "a" })?.id,
    ).toBe(software.id);
    expect(firstMatchingRule(rules, { description: "NORTHWINDS", amountCents: -1n, sourceAccountId: "a" })).toBeNull();
  });

  it("direction, amount bounds and account filter as specified; disabled rules never match", async () => {
    const r = await rule("Mid-size outflows", ["ACME"], "55620", {
      match: {
        descriptionContains: ["ACME"],
        direction: "out",
        minCents: 1000n,
        maxCents: 5000n,
        sourceAccountId: checking.id,
      },
    });
    const at = (amountCents: bigint, sourceAccountId = checking.id) =>
      firstMatchingRule([r], { description: "ACME SUPPLY", amountCents, sourceAccountId })?.id ?? null;
    expect(at(-2000n)).toBe(r.id);
    expect(at(-1000n)).toBe(r.id);
    expect(at(-5000n)).toBe(r.id);
    expect(at(2000n)).toBeNull();
    expect(at(-500n)).toBeNull();
    expect(at(-6000n)).toBeNull();
    expect(at(-2000n, "b")).toBeNull();
    expect(
      firstMatchingRule([{ ...r, enabled: false }], {
        description: "ACME",
        amountCents: -2000n,
        sourceAccountId: checking.id,
      }),
    ).toBeNull();
    const suggestions = await rulesSuggester([r]).suggest([
      { description: "ACME SUPPLY", amountCents: -2000n },
      { description: "OTHER", amountCents: -2000n },
    ]);
    expect(suggestions[1]).toBeNull();
  });
});

describe("saving rules", () => {
  it("validates, numbers new rules after the last, reorders and deletes, all audited", async () => {
    await expect(rule("Empty", ["  "], "55500")).rejects.toMatchObject({ code: "RULE_EMPTY" });
    await expect(
      saveRule(db, books.companyId, { name: "X", match: { descriptionContains: ["X"] }, ledgerId: "nope" }, "t"),
    ).rejects.toMatchObject({ code: "UNKNOWN_LEDGER" });
    const a = await rule("A", ["ALPHA"], "55500");
    const b = await rule("B", ["BRAVO"], "55500");
    expect([a.priority, b.priority]).toEqual([10, 20]);
    expect(a).toMatchObject({
      enabled: true,
      hitCount: 0,
      ledgerName: "Meals",
      match: { descriptionContains: ["ALPHA"] },
    });
    const renamed = await saveRule(
      db,
      books.companyId,
      { id: a.id, name: "Alpha", match: a.match, ledgerId: a.ledgerId },
      "t",
    );
    expect(renamed).toMatchObject({ id: a.id, name: "Alpha", priority: 10 });
    await reorderRules(db, books.companyId, [b.id, a.id], "test");
    expect((await listRules(db, books.companyId)).map((r) => r.name)).toEqual(["B", "Alpha"]);
    await deleteRule(db, books.companyId, b.id, "test");
    expect((await listRules(db, books.companyId)).map((r) => r.name)).toEqual(["Alpha"]);
    expect(await books.auditCount("rule.save")).toBe(3);
    expect(await books.auditCount("rule.reorder")).toBe(1);
    expect(await books.auditCount("rule.delete")).toBe(1);
  });

  it("an account to match must be one of the business's own, checked after the ledger", async () => {
    const other = await starterBooks(db);
    const theirs = await other.account("Their checking", "checking");
    const save = (sourceAccountId: string, extra: { id?: string; ledgerId?: string } = {}) =>
      rule("Cloud", ["CLOUD"], "54020", { match: { descriptionContains: ["CLOUD"], sourceAccountId }, ...extra });
    await expect(save(theirs.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(save("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(save(theirs.id, { ledgerId: "nope" })).rejects.toMatchObject({ code: "UNKNOWN_LEDGER" });
    expect(await listRules(db, books.companyId)).toEqual([]);
    const mine = await save(checking.id);
    expect(mine.match.sourceAccountId).toBe(checking.id);
    await expect(save(theirs.id, { id: mine.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listRules(db, books.companyId)).toEqual([mine]);
  });

  it("the mirror is read-only", async () => {
    const { id } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(
      saveRule(db, id, { name: "X", match: { descriptionContains: ["X"] }, ledgerId: "l" }, "t"),
    ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
  });
});

describe("rules on import", () => {
  it("rules apply on import and show as Rule", async () => {
    const r = await rule("Bistro", ["CORNER BISTRO"], "55500");
    const batchId = await books.stage(checking.id, [row("2026-03-03", "POS CORNER BISTRO #12", -1875n)]);
    expect((await review(batchId)).rows[0]?.category).toMatchObject({
      source: "rule",
      ruleId: r.id,
      ledgerName: "Meals",
    });
    await postBatch(db, books.companyId, batchId, "test");
    const [tx] = await transactionsOf("POS CORNER BISTRO #12");
    expect(tx?.badge).toBe("rule");
    expect(tx?.categories.map((c) => c.ledgerName)).toEqual(["Meals"]);
    const [autocat] = await db
      .select()
      .from(autocatResults)
      .where(eq(autocatResults.journalEntryId, tx?.entryId ?? ""));
    expect(autocat).toMatchObject({
      source: "rule",
      method: "rule",
      evidence: { ruleId: r.id, ruleName: "Bistro", matched: "CORNER BISTRO" },
    });
    expect(Number(autocat?.confidence)).toBe(1);
    // The entry panel's Why tab: "Rule: Bistro (matched 'CORNER BISTRO')".
    const detail = await getEntryDetail(db, books.companyId, tx?.entryId ?? "");
    expect(detail.autocat?.rule).toEqual({ name: "Bistro", matched: "CORNER BISTRO" });
    const [after] = await listRules(db, books.companyId);
    expect(after?.hitCount).toBe(1);
    expect(after?.lastAppliedAt).not.toBeNull();
  });

  it("undo takes the rule's hit and its evidence back", async () => {
    await rule("Bistro", ["CORNER BISTRO"], "55500");
    const batchId = await books.stage(checking.id, [row("2026-03-03", "CORNER BISTRO", -1875n)]);
    await postBatch(db, books.companyId, batchId, "test");
    expect((await listRules(db, books.companyId))[0]?.hitCount).toBe(1);
    await undoBatch(db, books.companyId, batchId, "test");
    expect((await listRules(db, books.companyId))[0]?.hitCount).toBe(0);
    expect(await db.$count(autocatResults)).toBe(0);
  });

  it("a saved rule categorizes rows already staged; a user category and a transfer win over rules", async () => {
    const card = await books.account("Card", "creditCard");
    const out = await books.stage(checking.id, [
      row("2026-03-03", "CORNER BISTRO", -1875n),
      row("2026-03-04", "CORNER BISTRO", -900n),
      row("2026-03-05", "CARD PAYMENT", -50000n),
    ]);
    await books.stage(card.id, [row("2026-03-06", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    const [, second] = (await review(out)).rows;
    await editRow(db, books.companyId, out, second?.id ?? "", { ledgerId: await books.ledger("55600") }, "test");
    await rule("Bistro", ["CORNER BISTRO"], "55500");
    await rule("Payments", ["PAYMENT"], "59000");
    const rows = (await review(out)).rows;
    expect(rows.map((r) => [r.category.source, r.category.ledgerName])).toEqual([
      ["rule", "Meals"],
      ["user", "Entertainment"],
      ["transfer", "Credit Card Payments in Transit"],
    ]);
  });

  it("group categorize with save rule", async () => {
    const bistro = Array.from({ length: 12 }, (_, i) =>
      row(`2026-03-${String(i + 2).padStart(2, "0")}`, `CORNER BISTRO #${i + 1}`, -1000n - BigInt(i)),
    );
    const batchId = await books.stage(checking.id, [...bistro, row("2026-03-20", "NORTHWIND CLOUD", -5000n)]);
    const before = await review(batchId);
    expect(before.groups[0]).toEqual({
      payeeKey: "CORNER BISTRO",
      label: "Corner Bistro",
      count: 12,
      totalCents: -12066n,
      ledgerId: null,
    });
    const meals = await books.ledger("55500");
    const result = await categorizeGroup(
      db,
      books.companyId,
      batchId,
      { payeeKey: "CORNER BISTRO", ledgerId: meals, saveRule: true },
      "test",
    );
    expect(result.updated).toBe(12);
    expect(result.rule?.match.descriptionContains).toEqual(["CORNER BISTRO"]);
    const after = await review(batchId);
    expect(after.rows.filter((r) => r.category.ledgerId === meals && r.category.source === "user")).toHaveLength(12);
    expect(after.groups.map((g) => g.payeeKey)).toEqual(["NORTHWIND CLOUD"]);
    expect(await listRules(db, books.companyId)).toHaveLength(1);
    expect(await books.auditCount("import.categorize_group")).toBe(1);
  });
});

describe("a category can't be the account itself (final review A I3, B m9)", () => {
  const coffee = () => [row("2026-03-02", "CORNER BISTRO", -4500n), row("2026-03-09", "CORNER BISTRO", -500n)];
  const refused = { name: "CategoryFieldError", code: "CATEGORY_IS_ACCOUNT", field: "ledgerId" };

  it("a row or a payee group refuses the batch account's own ledger, and allows another account's", async () => {
    const savings = await books.account("Savings", "savings");
    const batchId = await books.stage(checking.id, coffee());
    const [first] = (await review(batchId)).rows;
    const edit = (ledgerId: string) => editRow(db, books.companyId, batchId, first?.id ?? "", { ledgerId }, "test");
    await expect(edit(checking.ledgerId)).rejects.toMatchObject(refused);
    const group = { payeeKey: "CORNER BISTRO", ledgerId: checking.ledgerId, saveRule: false };
    await expect(categorizeGroup(db, books.companyId, batchId, group, "test")).rejects.toMatchObject(refused);
    expect((await review(batchId)).rows.every((r) => r.category.ledgerId !== checking.ledgerId)).toBe(true);
    await edit(savings.ledgerId);
    expect((await review(batchId)).rows[0]?.category.ledgerId).toBe(savings.ledgerId);
  });

  it("a rule refuses any account's ledger; a group saved with such a rule changes nothing", async () => {
    const savings = await books.account("Savings", "savings");
    const input = { name: "X", match: { descriptionContains: ["TRANSFER"] }, ledgerId: savings.ledgerId };
    await expect(saveRule(db, books.companyId, input, "test")).rejects.toMatchObject(refused);
    const batchId = await books.stage(checking.id, coffee());
    const group = { payeeKey: "CORNER BISTRO", ledgerId: savings.ledgerId, saveRule: true };
    await expect(categorizeGroup(db, books.companyId, batchId, group, "test")).rejects.toMatchObject(refused);
    expect((await review(batchId)).rows.every((r) => r.category.ledgerId === null)).toBe(true);
    expect(await listRules(db, books.companyId)).toHaveLength(0);
  });
});

describe("existing transactions", () => {
  it("apply to existing never touches reviewed or locked entries", async () => {
    const batchId = await books.stage(checking.id, [
      row("2026-01-15", "CORNER BISTRO", -1100n),
      row("2026-03-02", "CORNER BISTRO", -1200n),
      row("2026-03-03", "CORNER BISTRO", -1300n),
      row("2026-03-04", "CORNER BISTRO", -1400n),
      row("2026-03-05", "SOMETHING ELSE", -1500n),
    ]);
    const rows = (await review(batchId)).rows;
    await editRow(db, books.companyId, batchId, rows[3]?.id ?? "", { ledgerId: await books.ledger("55600") }, "test");
    await postBatch(db, books.companyId, batchId, "test");
    const bistro = await transactionsOf("CORNER BISTRO");
    const byDate = (d: string) => bistro.find((t) => t.date === d)?.entryId ?? "";
    await setReviewStatus(db, books.companyId, [byDate("2026-03-03")], "reviewed", "test");
    await setCloseDate(db, books.companyId, "2026-01-31", "test");

    const r = await rule("Bistro", ["CORNER BISTRO"], "55500");
    const preview = await previewRule(db, books.companyId, r.match);
    expect(preview.count).toBe(1);
    expect(preview.sample.map((s) => s.date)).toEqual(["2026-03-02"]);
    expect(await applyRuleToExisting(db, books.companyId, r.id, "test")).toEqual({ updated: 1 });
    const after = await transactionsOf("CORNER BISTRO");
    const category = (d: string) => after.find((t) => t.date === d)?.categories.map((c) => c.ledgerName);
    expect(category("2026-03-02")).toEqual(["Meals"]);
    expect(after.find((t) => t.date === "2026-03-02")?.badge).toBe("rule");
    expect(category("2026-01-15")).toEqual(["Uncategorized Cash Outflow"]);
    expect(category("2026-03-03")).toEqual(["Uncategorized Cash Outflow"]);
    expect(category("2026-03-04")).toEqual(["Entertainment"]);
    const [entry] = await db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, byDate("2026-03-02")));
    expect(entry?.categorizationMethod).toBe("rule");
    expect((await listRules(db, books.companyId))[0]?.hitCount).toBe(1);
    expect(await books.auditCount("rule.apply")).toBe(1);
  });

  it("apply to existing skips a deposit that pays an invoice and one Mercury reversed; preview counts the same", async () => {
    const batchId = await books.stage(checking.id, [
      row("2026-03-02", "ACME PAYMENT", 5000n),
      row("2026-03-03", "ACME PAYMENT", 6000n),
      row("2026-03-04", "ACME PAYMENT", 7000n),
    ]);
    await postBatch(db, books.companyId, batchId, "test");
    const acme = await transactionsOf("ACME PAYMENT");
    const on = (d: string) => acme.find((t) => t.date === d)?.entryId ?? "";
    // 03-02 carries an imported invoice application while still on Uncategorized Cash Inflow.
    const customerId = crypto.randomUUID();
    await db.insert(customers).values({ id: customerId, companyId: books.companyId, name: "Acme" });
    const [inv] = await db
      .insert(invoices)
      .values({ companyId: books.companyId, customerId, status: "paid", grossCents: 5000n, remainingCents: 0n })
      .returning({ id: invoices.id });
    const lines = (entryId: string) => db.select().from(journalLines).where(eq(journalLines.journalEntryId, entryId));
    const bank = (await lines(on("2026-03-02"))).find((l) => l.bankTransactionId !== null);
    await db.insert(paymentApplications).values({
      companyId: books.companyId,
      invoiceId: inv?.id ?? "",
      journalLineId: bank?.id ?? "",
      matchedCents: 5000n,
    });
    // 03-03 was reversed by Mercury: a correcting entry negates every line.
    const reversed = on("2026-03-03");
    const negated = (await lines(reversed)).map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents }));
    const reversal = { date: "2026-03-05", description: "Reversal", creationSource: "correction", lines: negated };
    await postEntry(db, books.companyId, { ...reversal, correctsEntryId: reversed }, "test");

    const r = await rule("Acme", ["ACME PAYMENT"], "41000");
    const preview = await previewRule(db, books.companyId, r.match);
    expect(preview.sample.map((s) => s.date)).toEqual(["2026-03-04"]);
    expect(preview.count).toBe(1);
    expect(await applyRuleToExisting(db, books.companyId, r.id, "test")).toEqual({ updated: 1 });
    const category = async (d: string) =>
      (await transactionsOf("ACME PAYMENT")).find((t) => t.date === d)?.categories.map((c) => c.ledgerName);
    expect(await category("2026-03-02")).toEqual(["Uncategorized Cash Inflow"]);
    expect(await category("2026-03-03")).toEqual(["Uncategorized Cash Inflow"]);
    expect(await category("2026-03-04")).not.toEqual(["Uncategorized Cash Inflow"]);
  });

  it("rule from a categorization", async () => {
    const batchId = await books.stage(checking.id, [row("2026-03-02", "BLUEBIRD OFFICE SUPPLY #4411", -4599n)]);
    const [only] = (await review(batchId)).rows;
    const supplies = await books.ledger("55620");
    await editRow(db, books.companyId, batchId, only?.id ?? "", { ledgerId: supplies }, "test");
    await postBatch(db, books.companyId, batchId, "test");
    const [tx] = await transactionsOf("BLUEBIRD OFFICE SUPPLY #4411");
    expect(await ruleFromCategorization(db, books.companyId, tx?.entryId ?? "")).toEqual({
      suggested: {
        name: "Bluebird Office Supply",
        match: { descriptionContains: ["BLUEBIRD OFFICE SUPPLY"], direction: "out" },
        ledgerId: supplies,
      },
    });
    const stored = await db
      .select()
      .from(autocatResults)
      .where(and(eq(autocatResults.companyId, books.companyId)));
    expect(stored).toEqual([]);
  });
});

describe("import groups and saved rules skip bank prefixes (A4)", () => {
  const keysOf = async (descriptions: string[]) => {
    const rows = descriptions.map((d, i) => row(`2026-03-${String(i + 2).padStart(2, "0")}`, d, -1000n - BigInt(i)));
    const batchId = await books.stage(checking.id, rows);
    return { batchId, keys: (await review(batchId)).groups.map((g) => g.payeeKey).sort() };
  };

  it("two different wires land in different groups; CHECKCARD and RECURRING PAYMENT prefixes are skipped", async () => {
    const { keys } = await keysOf([
      "WIRE IN ACME CORP 0412",
      "WIRE IN BETA LOANS LLC",
      "CHECKCARD 1104 BLUE BOTTLE COFFEE",
      "CHECKCARD 110 HARBOR TAXI",
      "RECURRING PAYMENT NETFLIX COM",
    ]);
    expect(keys).toEqual(["ACME CORP", "BETA LOANS", "BLUE BOTTLE", "HARBOR TAXI", "NETFLIX COM"]);
  });

  it("an accented name keeps its letters: Café Rouge groups as CAFE ROUGE", async () => {
    const { batchId, keys } = await keysOf(["Café Rouge", "CAFÉ ROUGE #2"]);
    expect(keys).toEqual(["CAFE ROUGE"]);
    expect((await review(batchId)).groups[0]).toMatchObject({ label: "Cafe Rouge", count: 2 });
  });

  it("guard: ACH DEBIT and POS PURCHASE already group past their prefixes", async () => {
    const { keys } = await keysOf(["ACH DEBIT GUSTO PAYROLL", "POS PURCHASE BLUE BOTTLE"]);
    expect(keys).toEqual(["BLUE BOTTLE", "GUSTO PAYROLL"]);
  });

  it("groupKey skips bank prefixes, keeps accented letters, and falls back to the old key for prefixes only", () => {
    expect(groupKey("WIRE IN ACME CORP 0412")).toBe("ACME CORP");
    expect(groupKey("ACH DEBIT GUSTO PAYROLL")).toBe("GUSTO PAYROLL");
    expect(groupKey("POS PURCHASE BLUE BOTTLE")).toBe("BLUE BOTTLE");
    expect(groupKey("Café Rouge")).toBe("CAFE ROUGE");
    expect(groupKey("Online Transfer to Prairie Savings")).toBe("PRAIRIE SAVINGS");
    expect(groupKey("WIRE IN")).toBe("WIRE IN");
    expect(groupKey("MOBILE DEPOSIT 123456")).toBe(payeeKey("MOBILE DEPOSIT 123456"));
    const brief = "WIRE IN OUT ACH DEBIT CREDIT POS PURCHASE DEPOSIT ONLINE TRANSFER CHECKCARD CARD RECURRING";
    for (const w of `${brief} PAYMENT CLIENT REFUND MOBILE EXTERNAL INCOMING OUTGOING FROM TO`.split(" ")) {
      expect(BANK_PREFIX_WORDS.has(w)).toBe(true);
    }
  });

  it("guard: the 1099 payee key is unchanged for a prefixed or accented description", () => {
    expect(payeeKey("WIRE IN ACME CORP")).toBe("WIRE IN");
    expect(payeeKey("Café Rouge")).toBe("CAF ROUGE");
  });

  it("a rule saved from a wire's group names the payer, not WIRE IN", async () => {
    const { batchId } = await keysOf(["WIRE IN ACME CORP 0412", "WIRE IN ACME CORP 0519"]);
    const [group] = (await review(batchId)).groups;
    const sales = await books.ledger("41200");
    const input = { payeeKey: group?.payeeKey ?? "", ledgerId: sales, saveRule: true };
    const result = await categorizeGroup(db, books.companyId, batchId, input, "test");
    expect(result).toMatchObject({ updated: 2, ruleSkipped: null });
    expect(result.rule?.match.descriptionContains).toEqual(["ACME CORP"]);
    const rules = await listRules(db, books.companyId);
    const wire = (description: string) => firstMatchingRule(rules, { description, amountCents: 1n });
    expect(wire("WIRE IN BETA LOANS LLC")).toBeNull();
    expect(wire("WIRE IN ACME CORP 0612")?.id).toBe(result.rule?.id);
  });

  it("saving a rule from a prefix-only key is skipped and says why, and the rows are still categorized", async () => {
    const { batchId, keys } = await keysOf(["WIRE IN", "WIRE IN"]);
    expect(keys).toEqual(["WIRE IN"]);
    const sales = await books.ledger("41200");
    const input = { payeeKey: "WIRE IN", ledgerId: sales, saveRule: true };
    const result = await categorizeGroup(db, books.companyId, batchId, input, "test");
    expect(result).toEqual({ updated: 2, rule: null, ruleSkipped: "tooGeneral" });
    expect((await review(batchId)).rows.map((r) => r.category.ledgerId)).toEqual([sales, sales]);
    expect(await listRules(db, books.companyId)).toEqual([]);
    expect(await books.auditCount("rule.save")).toBe(0);
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.action, "import.categorize_group")));
    expect(audit?.after).toMatchObject({ payeeKey: "WIRE IN", rows: 2, ruleId: null, ruleSkipped: "tooGeneral" });
  });

  it('a new CAFE ROUGE rule matches "Café Rouge"', async () => {
    await rule("Cafe Rouge", ["CAFE ROUGE"], "55500");
    const rules = await listRules(db, books.companyId);
    expect(firstMatchingRule(rules, { description: "Café Rouge", amountCents: -1n })?.name).toBe("Cafe Rouge");
  });

  it('guard: an existing rule saved as CAF ROUGE still matches "Café Rouge"', async () => {
    await rule("Caf Rouge", ["CAF ROUGE"], "55500");
    const rules = await listRules(db, books.companyId);
    expect(firstMatchingRule(rules, { description: "Café Rouge", amountCents: -1n })?.name).toBe("Caf Rouge");
  });
});
