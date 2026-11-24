import { describe, expect, it } from "vitest";
import {
  catalogFor,
  EXPENSE_CATEGORIES,
  type FormCatalog,
  lineOf,
  TAX_CATALOGS,
  TAX_CATEGORIES,
  TAX_FORMS,
  TaxError,
} from "../src/index.ts";

const IRS = /^https:\/\/www\.irs\.gov\/pub\/irs-(pdf|prior)\/[a-z0-9-]+\.pdf$/;
const expenseCategories: readonly string[] = EXPENSE_CATEGORIES;

function catalog(form: FormCatalog["form"], year: number): FormCatalog {
  return catalogFor(form, year).catalog;
}

describe("tax-line catalogs", () => {
  it("catalogs carry sources and unique keys", () => {
    expect(TAX_CATALOGS.map((c) => `${c.form} ${c.taxYear}`).sort()).toEqual([
      "c_corp_1120 2025",
      "partnership_1065 2025",
      "s_corp_1120s 2025",
      "schedule_c 2025",
      "schedule_c 2026",
    ]);
    for (const c of TAX_CATALOGS) {
      expect(c.source, c.form).toMatch(IRS);
      expect(c.instructions, c.form).toMatch(IRS);
      expect(c.formName.length).toBeGreaterThan(0);
      const keys = c.lines.map((l) => l.key);
      expect(new Set(keys).size, `${c.form} ${c.taxYear} keys`).toBe(keys.length);
      for (const l of c.lines) {
        expect(l.key.length).toBeGreaterThan(0);
        if (l.section === "notOnForm") {
          expect([l.line, l.source], l.key).toEqual([null, null]);
        } else {
          expect(l.line, l.key).toMatch(/\S/);
          expect(l.source, l.key).toBe(c.source);
        }
        if (l.rule) expect(l.rule.source, l.key).toMatch(IRS);
        if (l.remainderLineKey) expect(lineOf(c, l.remainderLineKey), l.key).toBeDefined();
      }
    }
  });

  it("every catalog suggests a line it has for each of the tax categories (ruling F3)", () => {
    for (const c of TAX_CATALOGS) {
      const where = `${c.form} ${c.taxYear}`;
      expect(Object.keys(c.suggest).sort(), where).toEqual([...TAX_CATEGORIES].sort());
      for (const [category, s] of Object.entries(c.suggest)) {
        expect(lineOf(c, s.lineKey), `${where} ${category}`).toBeDefined();
        if (s.rule) expect(s.rule.source, `${where} ${category}`).toMatch(IRS);
      }
      expect(c.suggest.balanceSheet.lineKey).toBe("balanceSheet");
      for (const income of ["grossReceipts", "returnsAllowances", "otherIncome"] as const) {
        expect(lineOf(c, c.suggest[income].lineKey)?.section, `${where} ${income}`).toBe("income");
      }
      expect(lineOf(c, c.suggest.costOfGoods.lineKey)?.section).toBe("cogs");
    }
  });

  it("the catch-all line takes only deductible expense categories", () => {
    const catchAll: Record<string, string> = {
      schedule_c: "sc.otherExpenses",
      partnership_1065: "p.otherDeductions",
      s_corp_1120s: "s.otherDeductions",
      c_corp_1120: "c.otherDeductions",
    };
    for (const c of TAX_CATALOGS) {
      const onCatchAll = Object.entries(c.suggest).filter(([, s]) => s.lineKey === catchAll[c.form]);
      expect(onCatchAll.length, c.form).toBeGreaterThan(0);
      for (const [category] of onCatchAll) expect(expenseCategories, `${c.form} ${category}`).toContain(category);
    }
  });

  it("a missing year falls back with a visible label", () => {
    expect(catalogFor("s_corp_1120s", 2026)).toMatchObject({ basedOnYear: 2025, exact: false });
    expect(catalogFor("s_corp_1120s", 2025)).toMatchObject({ basedOnYear: 2025, exact: true });
    expect(catalogFor("partnership_1065", 2026)).toMatchObject({ basedOnYear: 2025, exact: false });
    expect(catalogFor("c_corp_1120", 2027)).toMatchObject({ basedOnYear: 2025, exact: false });
    expect(catalogFor("schedule_c", 2026)).toMatchObject({ basedOnYear: 2026, exact: true });
    expect(catalogFor("schedule_c", 2027)).toMatchObject({ basedOnYear: 2026, exact: false });
    expect(() => catalogFor("partnership_1065", 2019)).toThrow(TaxError);
    expect(() => catalogFor("partnership_1065", 2019)).toThrow(
      expect.objectContaining({ code: "TAX_YEAR_UNSUPPORTED" }),
    );
  });

  it("Schedule C keys name the meaning: Other interest is 16b in 2025 and 16c in 2026", () => {
    const pick = (year: number, key: string) => {
      const l = lineOf(catalog("schedule_c", year), key);
      return l ? `${l.line} ${l.label}` : null;
    };
    expect(pick(2025, "sc.interestOther")).toBe("16b Interest: Other");
    expect(pick(2026, "sc.interestOther")).toBe("16c Other");
    expect(pick(2025, "sc.interestVehicleLoan")).toBeNull();
    expect(pick(2026, "sc.interestVehicleLoan")).toBe("16b Vehicle loan");
    expect(pick(2026, "sc.interestMortgage")).toBe("16a Mortgage (paid to banks, etc.)");
    expect(catalog("schedule_c", 2026).source).toBe("https://www.irs.gov/pub/irs-pdf/f1040sc.pdf");
    expect(catalog("schedule_c", 2025).source).toBe("https://www.irs.gov/pub/irs-prior/f1040sc--2025.pdf");
  });

  it("meals carry the 50% rule with its source; entity forms send the other half to their own line", () => {
    const meals = (form: FormCatalog["form"]) => {
      const c = catalog(form, 2025);
      const l = lineOf(c, c.suggest.meals.lineKey);
      const rest = l?.remainderLineKey ? lineOf(c, l.remainderLineKey)?.line : null;
      return { line: l?.line, pct: l?.deductiblePct, rest, rule: l?.rule?.source };
    };
    expect(meals("schedule_c")).toEqual({
      line: "24b",
      pct: 50,
      rest: null,
      rule: "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf",
    });
    expect(meals("s_corp_1120s")).toEqual({
      line: "20",
      pct: 50,
      rest: "K16c",
      rule: "https://www.irs.gov/pub/irs-pdf/i1120s.pdf",
    });
    expect(meals("partnership_1065")).toMatchObject({ line: "21", pct: 50, rest: "K18c" });
    expect(meals("c_corp_1120")).toMatchObject({ line: "26", pct: 50, rest: "M-1 5c" });
  });

  it("forms are listed in IRS order and match the profile's classifications", () => {
    expect(TAX_FORMS).toEqual(["schedule_c", "partnership_1065", "s_corp_1120s", "c_corp_1120"]);
  });
});
