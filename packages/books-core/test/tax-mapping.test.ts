import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, ledgers, ledgerTaxLines } from "../src/db/schema.ts";
import {
  closeBooks,
  createCompany,
  effectiveLine,
  effectiveLines,
  importMercuryExport,
  listTaxMapping,
  postEntry,
  resetDemo,
  STARTER_CHART,
  setLedgerTaxLine,
  TAX_DISCLAIMER,
  type TaxForm,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;

async function codes(id: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: ledgers.id, code: ledgers.sortCode })
    .from(ledgers)
    .where(eq(ledgers.companyId, id));
  return new Map(rows.map((r) => [r.code, r.id]));
}

function ledger(code: string, map = byCode): string {
  const id = map.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

/** Sort code → effective line key, for the given ledgers. */
async function lineKeys(form: TaxForm, year: number, codeList: string[], map = byCode, id = companyId) {
  const lines = await effectiveLines(db, id, form, year);
  return Object.fromEntries(codeList.map((c) => [c, lines.get(ledger(c, map))?.line.key]));
}

async function post(date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  await postEntry(
    db,
    companyId,
    {
      date,
      description: `${debit} from ${credit}`,
      creationSource: "manual",
      lines: [
        { ledgerId: ledger(debit), amountCents: cents },
        { ledgerId: ledger(credit), amountCents: -cents },
      ],
    },
    "test",
  );
}

const PL_CODES = STARTER_CHART.filter((l) => l.type === "revenue" || l.type === "expense").map((l) => l.sortCode);

afterEach(async () => {
  await closeDatabase(db);
});

beforeEach(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(
    db,
    { name: "Acme", booksStartDate: "2025-01-01", chart: "starter" },
    "test",
  ));
  byCode = await codes(companyId);
});

describe("Schedule C: interest moves from 16b (2025) to 16c (2026)", () => {
  it("suggests 16b Interest: Other in 2025 and 16c Other in 2026 for an interestOther ledger", async () => {
    const show = async (year: number) => {
      const { line, source } = await effectiveLine(db, companyId, ledger("59000"), "schedule_c", year);
      return `${line.line} ${line.label} (${source})`;
    };
    expect(await show(2025)).toBe("16b Interest: Other (suggested)");
    expect(await show(2026)).toBe("16c Other (suggested)");
  });

  it("an every-year mapping keyed by meaning follows the line; one missing from a year is ignored there", async () => {
    const id = ledger("53810");
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "schedule_c", taxYear: null, lineKey: "sc.interestOther" },
      "test",
    );
    const at = async (year: number) => {
      const r = await effectiveLine(db, companyId, id, "schedule_c", year);
      return `${r.line.line} ${r.source}`;
    };
    expect([await at(2025), await at(2026)]).toEqual(["16b user", "16c user"]);
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "schedule_c", taxYear: null, lineKey: "sc.interestVehicleLoan" },
      "test",
    );
    // 2025 has no vehicle-loan line: the mapping is ignored there and the suggestion (8 Advertising) shows.
    expect([await at(2025), await at(2026)]).toEqual(["8 suggested", "16b user"]);
  });

  it("a mapping for one year only stays in that year", async () => {
    const id = ledger("59000");
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "schedule_c", taxYear: 2025, lineKey: "sc.interestMortgage" },
      "test",
    );
    expect((await effectiveLine(db, companyId, id, "schedule_c", 2025)).line.line).toBe("16a");
    expect((await effectiveLine(db, companyId, id, "schedule_c", 2026)).line.line).toBe("16c");
  });

  it("a year's own mapping wins over the every-year one", async () => {
    const id = ledger("59000");
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "schedule_c", taxYear: null, lineKey: "sc.interestMortgage" },
      "test",
    );
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "schedule_c", taxYear: 2026, lineKey: "sc.interestVehicleLoan" },
      "test",
    );
    expect((await effectiveLine(db, companyId, id, "schedule_c", 2026)).line.key).toBe("sc.interestVehicleLoan");
    expect((await effectiveLine(db, companyId, id, "schedule_c", 2025)).line.key).toBe("sc.interestMortgage");
  });
});

describe("user mappings", () => {
  const audits = () =>
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "tax.map")))
      .orderBy(auditLog.id);

  it("user mapping wins and is audited", async () => {
    const id = ledger("54020");
    const saved = await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: id, form: "s_corp_1120s", taxYear: 2026, lineKey: "s.repairs" },
      "test",
    );
    expect(saved).toEqual({ ledgerId: id, form: "s_corp_1120s", taxYear: 2026, lineKey: "s.repairs" });
    const r = await effectiveLine(db, companyId, id, "s_corp_1120s", 2026);
    expect([r.line.line, r.line.label, r.source]).toEqual(["9", "Repairs and maintenance", "user"]);
    expect((await effectiveLine(db, companyId, id, "s_corp_1120s", 2025)).line.line).toBe("20");
    const [row] = await audits();
    expect(row).toMatchObject({
      actor: "test",
      entityType: "ledger",
      entityId: id,
      before: { form: "s_corp_1120s", taxYear: 2026, lineKey: null },
      after: { form: "s_corp_1120s", taxYear: 2026, lineKey: "s.repairs" },
    });
  });

  it("null goes back to the suggestion, audited; a change to nothing writes nothing", async () => {
    const input = { ledgerId: ledger("54020"), form: "s_corp_1120s", taxYear: null, lineKey: "s.repairs" } as const;
    await setLedgerTaxLine(db, companyId, input, "test");
    await setLedgerTaxLine(db, companyId, input, "test");
    await setLedgerTaxLine(db, companyId, { ...input, lineKey: null }, "test");
    await setLedgerTaxLine(db, companyId, { ...input, lineKey: null }, "test");
    expect((await audits()).map((a) => [a.before, a.after])).toEqual([
      [
        { form: "s_corp_1120s", taxYear: null, lineKey: null },
        { form: "s_corp_1120s", taxYear: null, lineKey: "s.repairs" },
      ],
      [
        { form: "s_corp_1120s", taxYear: null, lineKey: "s.repairs" },
        { form: "s_corp_1120s", taxYear: null, lineKey: null },
      ],
    ]);
    expect(await db.$count(ledgerTaxLines)).toBe(0);
    expect((await effectiveLine(db, companyId, input.ledgerId, "s_corp_1120s", 2026)).source).toBe("suggested");
  });

  it("an unknown key, or one the year's catalog lacks, is UNKNOWN_TAX_LINE; an unsupported year is refused", async () => {
    const base = { ledgerId: ledger("54020"), form: "schedule_c", taxYear: 2026, lineKey: "sc.nope" } as const;
    await expect(setLedgerTaxLine(db, companyId, base, "test")).rejects.toMatchObject({ code: "UNKNOWN_TAX_LINE" });
    await expect(
      setLedgerTaxLine(db, companyId, { ...base, taxYear: 2025, lineKey: "sc.interestVehicleLoan" }, "test"),
    ).rejects.toMatchObject({ code: "UNKNOWN_TAX_LINE" });
    await expect(
      setLedgerTaxLine(db, companyId, { ...base, form: "s_corp_1120s", taxYear: null, lineKey: "sc.meals" }, "test"),
    ).rejects.toMatchObject({ code: "UNKNOWN_TAX_LINE" });
    await expect(
      setLedgerTaxLine(db, companyId, { ...base, taxYear: 2019, lineKey: "sc.meals" }, "test"),
    ).rejects.toMatchObject({
      code: "TAX_YEAR_UNSUPPORTED",
    });
    expect(await audits()).toEqual([]);
  });

  it("an unknown ledger is NOT_FOUND; the mirror is read-only; a closed year stays editable", async () => {
    const input = { ledgerId: "nope", form: "schedule_c", taxYear: 2025, lineKey: "sc.meals" } as const;
    await expect(setLedgerTaxLine(db, companyId, input, "test")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const mirror = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" }, "test");
    const mirrorLedger = ledger("80200", await codes(mirror.id));
    await expect(setLedgerTaxLine(db, mirror.id, { ...input, ledgerId: mirrorLedger }, "test")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    // Another company's ledger is unknown here.
    await expect(setLedgerTaxLine(db, companyId, { ...input, ledgerId: mirrorLedger }, "test")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await closeBooks(db, companyId, "2025-12-31", "test", { today: "2026-01-15" });
    await setLedgerTaxLine(db, companyId, { ...input, ledgerId: ledger("55500") }, "test");
    expect(await audits()).toHaveLength(1);
  });
});

describe("every year replaces the years' own choices it applies to (one owner decision)", () => {
  const audits = () =>
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "tax.map")))
      .orderBy(auditLog.id);
  const stored = async (id: string) =>
    (
      await db
        .select({ taxYear: ledgerTaxLines.taxYear, lineKey: ledgerTaxLines.lineKey })
        .from(ledgerTaxLines)
        .where(eq(ledgerTaxLines.ledgerId, id))
    ).sort((a, b) => (a.taxYear ?? 0) - (b.taxYear ?? 0));
  const choose = (id: string, form: "s_corp_1120s" | "schedule_c", taxYear: number | null, lineKey: string | null) =>
    setLedgerTaxLine(db, companyId, { ledgerId: id, form, taxYear, lineKey }, "test");
  const line = async (id: string, form: "s_corp_1120s" | "schedule_c", year: number) => {
    const r = await effectiveLine(db, companyId, id, form, year);
    return `${r.line.key} ${r.source}`;
  };

  it("clears every year's own choice, in one transaction and one audit row", async () => {
    const id = ledger("54020");
    await choose(id, "s_corp_1120s", 2025, "s.repairs");
    await choose(id, "s_corp_1120s", 2026, "s.repairs");
    const saved = await choose(id, "s_corp_1120s", null, "s.advertising");
    expect(saved).toEqual({ ledgerId: id, form: "s_corp_1120s", taxYear: null, lineKey: "s.advertising" });
    expect(await stored(id)).toEqual([{ taxYear: null, lineKey: "s.advertising" }]);
    expect([await line(id, "s_corp_1120s", 2025), await line(id, "s_corp_1120s", 2026)]).toEqual([
      "s.advertising user",
      "s.advertising user",
    ]);
    const rows = await audits();
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({
      actor: "test",
      entityId: id,
      before: {
        form: "s_corp_1120s",
        taxYear: null,
        lineKey: null,
        clearedYears: [
          { taxYear: 2025, lineKey: "s.repairs" },
          { taxYear: 2026, lineKey: "s.repairs" },
        ],
      },
      after: {
        form: "s_corp_1120s",
        taxYear: null,
        lineKey: "s.advertising",
        clearedYears: [
          { taxYear: 2025, lineKey: null },
          { taxYear: 2026, lineKey: null },
        ],
      },
    });
    // The same decision again changes nothing and writes nothing.
    await choose(id, "s_corp_1120s", null, "s.advertising");
    expect(await audits()).toHaveLength(3);
  });

  it("a year whose form lacks the every-year line keeps its own choice there", async () => {
    const id = ledger("53810");
    await choose(id, "schedule_c", 2025, "sc.interestMortgage");
    await choose(id, "schedule_c", 2026, "sc.interestMortgage");
    // 2025's Schedule C has no vehicle-loan interest line: the every-year choice can't apply there.
    await choose(id, "schedule_c", null, "sc.interestVehicleLoan");
    expect(await stored(id)).toEqual([
      { taxYear: null, lineKey: "sc.interestVehicleLoan" },
      { taxYear: 2025, lineKey: "sc.interestMortgage" },
    ]);
    expect([await line(id, "schedule_c", 2025), await line(id, "schedule_c", 2026)]).toEqual([
      "sc.interestMortgage user",
      "sc.interestVehicleLoan user",
    ]);
    expect((await audits()).at(-1)?.before).toMatchObject({
      clearedYears: [{ taxYear: 2026, lineKey: "sc.interestMortgage" }],
    });
  });

  it("clearing the every-year choice (back to the suggestion) leaves the years' own choices", async () => {
    const id = ledger("54020");
    await choose(id, "s_corp_1120s", null, "s.advertising");
    await choose(id, "s_corp_1120s", 2026, "s.repairs");
    await choose(id, "s_corp_1120s", null, null);
    expect(await stored(id)).toEqual([{ taxYear: 2026, lineKey: "s.repairs" }]);
    const last = (await audits()).at(-1);
    expect(last?.before).toEqual({ form: "s_corp_1120s", taxYear: null, lineKey: "s.advertising" });
    expect(last?.after).toEqual({ form: "s_corp_1120s", taxYear: null, lineKey: null });
  });

  it("a failure part-way through leaves every choice as it was", async () => {
    const id = ledger("54020");
    await choose(id, "s_corp_1120s", 2026, "s.repairs");
    // The audit row is the transaction's last write: make it fail after the upsert and the delete have run.
    await db.execute(sql`
      create function refuse_tax_map() returns trigger language plpgsql as $$
      begin raise exception 'refused for the test'; end $$`);
    await db.execute(sql`
      create trigger refuse_tax_map before insert on audit_log for each row
        when (new.action = 'tax.map') execute function refuse_tax_map()`);
    // The audit insert fails (drizzle wraps the trigger's error as the cause).
    await expect(choose(id, "s_corp_1120s", null, "s.advertising")).rejects.toMatchObject({
      message: expect.stringMatching(/insert into "audit_log"/),
      cause: { message: "refused for the test" },
    });
    expect(await stored(id)).toEqual([{ taxYear: 2026, lineKey: "s.repairs" }]);
    expect(await audits()).toHaveLength(1);
  });
});

describe("the starter chart's suggestions", () => {
  it("Schedule C 2026: every P&L starter ledger, with review exactly {43600, 59900} (ruling F21)", async () => {
    expect(await lineKeys("schedule_c", 2026, PL_CODES)).toEqual({
      "41000": "sc.grossReceipts",
      "41200": "sc.grossReceipts",
      "41250": "sc.returnsAllowances",
      "41300": "sc.grossReceipts",
      "41900": "sc.otherIncome",
      "43100": "sc.otherIncome",
      "43500": "sc.otherIncome",
      "43520": "sc.otherIncome",
      "43600": "review",
      "51000": "sc.costOfGoods",
      "51400": "sc.costOfGoods",
      "53010": "sc.wages",
      "53100": "ownerEquity",
      "53150": "ownerEquity",
      "53180": "sc.contractLabor",
      "53200": "sc.employeeBenefits",
      "53300": "sc.retirementPlans",
      "53400": "sc.taxesLicenses",
      "53810": "sc.advertising",
      "53910": "sc.rentProperty",
      "53930": "sc.utilities",
      "53950": "sc.repairs",
      "54020": "sc.otherExpenses",
      "54040": "sc.supplies",
      "54820": "sc.insurance",
      "55020": "sc.legalProfessional",
      "55040": "sc.legalProfessional",
      "55390": "sc.carTruck",
      "55400": "sc.travel",
      "55500": "sc.meals",
      "55600": "nonDeductible",
      "55620": "sc.officeExpense",
      "55660": "sc.otherExpenses",
      "55680": "sc.otherExpenses",
      "55820": "sc.taxesLicenses",
      "55930": "nonDeductible",
      "56000": "nonDeductible",
      "56200": "sc.depreciation",
      "59000": "sc.interestOther",
      "59900": "review",
      "60100": "nonDeductible",
    });
    const interest = await effectiveLine(db, companyId, ledger("43100"), "schedule_c", 2026);
    expect(interest.note).toBe("Interest on business accounts may belong on Schedule B; ask your tax professional.");
  });

  it("starter chart maps cleanly to 1120-S 2026 (based on 2025)", async () => {
    const other = "s.otherDeductions";
    expect(await lineKeys("s_corp_1120s", 2026, [...PL_CODES, "32200", "32300", "37000"])).toEqual({
      "41000": "s.grossReceipts",
      "41200": "s.grossReceipts",
      "41250": "s.returnsAllowances",
      "41300": "s.grossReceipts",
      "41900": "s.otherIncome",
      "43100": "s.interestIncome",
      "43500": "s.otherIncome",
      "43520": "s.otherIncome",
      "43600": "review",
      "51000": "s.costOfGoods",
      "51400": "s.costOfGoods",
      "53010": "s.wages",
      "53100": "s.officerCompensation",
      "53150": "review",
      "53180": other,
      "53200": "s.employeeBenefits",
      "53300": "s.retirementPlans",
      "53400": "s.taxesLicenses",
      "53810": "s.advertising",
      "53910": "s.rents",
      "53930": other,
      "53950": "s.repairs",
      "54020": other,
      "54040": other,
      "54820": other,
      "55020": other,
      "55040": other,
      "55390": other,
      "55400": other,
      "55500": "s.otherDeductionsMeals",
      "55600": "s.nondeductibleExpenses",
      "55620": other,
      "55660": other,
      "55680": other,
      "55820": "s.taxesLicenses",
      "55930": "s.charitableCash",
      "56000": "s.nondeductibleExpenses",
      "56200": "s.depreciation",
      "59000": "s.interest",
      "59900": "review",
      "60100": "review",
      "32200": "ownerEquity",
      "32300": "s.distributions",
      "37000": "s.distributions",
    });
    const show = async (code: string) => (await effectiveLine(db, companyId, ledger(code), "s_corp_1120s", 2026)).line;
    expect((await show("53100")).line).toBe("7");
    expect((await show("53400")).line).toBe("12");
    expect((await show("59000")).line).toBe("13");
    expect((await show("43100")).line).toBe("K4");
    expect((await show("55930")).line).toBe("K12a");
    expect((await show("37000")).line).toBe("K16d");
    const meals = await show("55500");
    expect([meals.line, meals.deductiblePct, meals.remainderLineKey]).toEqual(["20", 50, "s.nondeductibleExpenses"]);
    expect(meals.rule?.source).toBe("https://www.irs.gov/pub/irs-pdf/i1120s.pdf");
  });

  it("owner equity splits by side on 1065 too; Schedule C and 1120 keep both sides off the form (ruling F4)", async () => {
    expect(await lineKeys("partnership_1065", 2025, ["32200", "32300", "37000"])).toEqual({
      "32200": "ownerEquity",
      "32300": "p.distributions",
      "37000": "p.distributions",
    });
    for (const form of ["schedule_c", "c_corp_1120"] as const) {
      expect(Object.values(await lineKeys(form, 2025, ["32200", "32300", "37000"]))).toEqual([
        "ownerEquity",
        "ownerEquity",
        "ownerEquity",
      ]);
    }
  });
});

describe("listTaxMapping", () => {
  it("lists P&L ledgers, plus balance-sheet and equity ledgers with activity in the year, with the disclaimer", async () => {
    await post("2026-03-01", "10000", "32200", 100_000n);
    await post("2026-03-02", "55500", "10000", 4_000n);
    await post("2026-03-03", "37000", "10000", 30_000n);
    await post("2025-06-01", "41000", "10000", 999n);
    const m = await listTaxMapping(db, companyId, { form: "s_corp_1120s", taxYear: 2026 });
    expect(m).toMatchObject({ form: "s_corp_1120s", taxYear: 2026, basedOnYear: 2025, exact: false });
    expect(m.disclaimer).toBe(TAX_DISCLAIMER);
    expect(m.disclaimer).toBe("Suggested mapping, not tax advice. Review it with your tax professional.");
    const codesListed = m.ledgers.map((r) => r.code);
    expect(codesListed).toEqual([...codesListed].sort());
    expect(codesListed.filter((c) => !PL_CODES.includes(c))).toEqual(["10000", "32200", "37000"]);
    expect(codesListed.filter((c) => PL_CODES.includes(c))).toEqual([...PL_CODES].sort());
    const row = (code: string) => m.ledgers.find((r) => r.code === code);
    expect(row("55500")).toMatchObject({
      name: "Meals",
      type: "expense",
      taxCategory: "meals",
      source: "suggested",
      activityCents: 4_000n,
      line: { key: "s.otherDeductionsMeals", line: "20" },
    });
    expect(row("32200")).toMatchObject({ activityCents: 100_000n, line: { key: "ownerEquity" } });
    expect(row("37000")).toMatchObject({ activityCents: 30_000n, line: { key: "s.distributions" } });
    expect(row("41000")).toMatchObject({ activityCents: 0n });
  });
});

describe("ledgers with no tax category (the Mercury mirror's, ruling F1)", () => {
  it("fall back to the starter chart's code, then the parent, then the ledger type, else review", async () => {
    const { id } = await createCompany(db, { name: "Imported", booksStartDate: "2025-01-01" }, "test");
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
    const map = await codes(id);
    const all = await db.select().from(ledgers).where(eq(ledgers.companyId, id));
    expect(all.every((l) => l.taxCategory === null)).toBe(true);
    expect(
      await lineKeys(
        "s_corp_1120s",
        2025,
        ["41000", "54020", "55500", "59900", "32200", "1101", "2101", "24500", "54000", "80200"],
        map,
        id,
      ),
    ).toEqual({
      "41000": "s.grossReceipts",
      "54020": "s.otherDeductions",
      "55500": "s.otherDeductionsMeals",
      "59900": "review",
      "32200": "ownerEquity",
      "1101": "balanceSheet",
      "2101": "balanceSheet",
      "24500": "balanceSheet",
      "54000": "review",
      "80200": "balanceSheet",
    });
    const lines = await effectiveLines(db, id, "s_corp_1120s", 2025);
    expect(lines.get(ledger("54020", map))?.source).toBe("suggested");
    expect(lines.get(ledger("54000", map))?.source).toBe("default");
  });
});

describe("demo reset (ruling G-1)", () => {
  it("removes the demo's tax-line mappings with it", async () => {
    const demo = await createCompany(
      db,
      { name: "Demo", booksStartDate: "2025-01-01", chart: "starter", isDemo: true },
      "test",
    );
    const meals = ledger("55500", await codes(demo.id));
    await setLedgerTaxLine(
      db,
      demo.id,
      { ledgerId: meals, form: "s_corp_1120s", taxYear: null, lineKey: "s.otherDeductions" },
      "test",
    );
    await setLedgerTaxLine(
      db,
      companyId,
      { ledgerId: ledger("55500"), form: "s_corp_1120s", taxYear: 2026, lineKey: "s.otherDeductions" },
      "test",
    );
    expect(await db.$count(ledgerTaxLines)).toBe(2);
    await resetDemo(db, demo.id);
    const left = await db.select({ companyId: ledgerTaxLines.companyId }).from(ledgerTaxLines);
    expect(left).toEqual([{ companyId }]);
  });
});
