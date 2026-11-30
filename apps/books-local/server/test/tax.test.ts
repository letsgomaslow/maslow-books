import { listSourceAccounts, TAX_DISCLAIMER, taxSummary, taxSummaryCsv } from "@maslow/books-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

interface Row {
  ledgerId: string;
  code: string;
  source: string;
  activityCents: string;
  line: { key: string; line: string | null; label: string };
}
interface Mapping {
  basedOnYear: number;
  exact: boolean;
  disclaimer: string;
  ledgers: Row[];
}

async function mapping(base: (p: string) => string, year = 2025): Promise<Mapping> {
  const r = await call<Mapping>(h, "GET", base(`/tax/mapping?form=s_corp_1120s&year=${year}`));
  expect(r.status).toBe(200);
  return r.body;
}

function row(map: Mapping, code: string): Row {
  const found = map.ledgers.find((l) => l.code === code);
  if (!found) throw new Error(`No row ${code}`);
  return found;
}

describe("tax routes", () => {
  it("GET /tax/catalog returns the year's catalog, or the latest earlier one with exact false", async () => {
    const r = await call<{ basedOnYear: number; exact: boolean; catalog: { form: string; lines: { key: string }[] } }>(
      h,
      "GET",
      w("/tax/catalog?form=s_corp_1120s&year=2026"),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ basedOnYear: 2025, exact: false, catalog: { form: "s_corp_1120s" } });
    expect(r.body.catalog.lines.map((l) => l.key)).toContain("s.distributions");
    const old = await call<ErrorBody>(h, "GET", w("/tax/catalog?form=partnership_1065&year=2019"));
    expect([old.status, old.body.error.code]).toEqual([422, "TAX_YEAR_UNSUPPORTED"]);
    const bad = await call<ErrorBody>(h, "GET", w("/tax/catalog?form=form_990&year=2025"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("GET /tax/mapping returns the disclaimer verbatim and suggests lines for Mercury's ledgers", async () => {
    const map = await mapping(w, 2026);
    expect(map.disclaimer).toBe("Suggested mapping, not tax advice. Review it with your tax professional.");
    expect([map.basedOnYear, map.exact]).toEqual([2025, false]);
    expect(row(map, "55500")).toMatchObject({
      source: "suggested",
      line: { key: "s.otherDeductionsMeals", line: "20" },
    });
    expect(row(map, "59900").line.key).toBe("review");
    expect(typeof row(map, "55500").activityCents).toBe("string");
  });

  it("PUT /tax/mapping saves the owner's line; an unknown line is 422; the mirror is 409", async () => {
    const software = row(await mapping(w), "54020");
    const body = { ledgerId: software.ledgerId, form: "s_corp_1120s", taxYear: 2025, lineKey: "s.repairs" };
    const put = await call(h, "PUT", w("/tax/mapping"), body);
    expect(put).toEqual({ status: 200, body });
    expect(row(await mapping(w), "54020")).toMatchObject({ source: "user", line: { line: "9" } });
    expect(row(await mapping(w, 2026), "54020")).toMatchObject({ source: "suggested", line: { line: "20" } });

    const unknown = await call<ErrorBody>(h, "PUT", w("/tax/mapping"), { ...body, lineKey: "s.nope" });
    expect([unknown.status, unknown.body.error.code]).toEqual([422, "UNKNOWN_TAX_LINE"]);
    const invalid = await call<ErrorBody>(h, "PUT", w("/tax/mapping"), { ...body, taxYear: "2025" });
    expect([invalid.status, invalid.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);

    const mirrorLedger = row(await mapping(m), "54020").ledgerId;
    const mirror = await call<ErrorBody>(h, "PUT", m("/tax/mapping"), { ...body, ledgerId: mirrorLedger });
    expect([mirror.status, mirror.body.error.code]).toEqual([409, "READ_ONLY_COMPANY"]);

    const cleared = await call(h, "PUT", w("/tax/mapping"), { ...body, lineKey: null });
    expect(cleared.status).toBe(200);
    expect(row(await mapping(w), "54020").source).toBe("suggested");
  });
});

interface SummaryLine {
  key: string;
  line: string | null;
  amountCents: string;
  deductibleCents: string | null;
  ledgers: { code: string; amountCents: string; remainderOf: string | null }[];
}
interface Summary {
  form: string;
  exact: boolean;
  caveat: string | null;
  disclaimer: string;
  sections: { section: string; lines: SummaryLine[] }[];
  totals: Record<string, string>;
}

describe("PUT /tax/mapping for every year", () => {
  it("sets every year in one request, replacing each year's own choice", async () => {
    const software = row(await mapping(w, 2026), "54020");
    const base = { ledgerId: software.ledgerId, form: "s_corp_1120s", lineKey: "s.repairs" };
    expect((await call(h, "PUT", w("/tax/mapping"), { ...base, taxYear: 2025 })).status).toBe(200);
    expect((await call(h, "PUT", w("/tax/mapping"), { ...base, taxYear: 2026 })).status).toBe(200);
    const every = { ...base, taxYear: null, lineKey: "s.advertising" };
    const put = await call(h, "PUT", w("/tax/mapping"), every);
    expect(put).toEqual({ status: 200, body: every });
    for (const year of [2025, 2026]) {
      expect(row(await mapping(w, year), "54020")).toMatchObject({ source: "user", line: { key: "s.advertising" } });
    }
    // Back to the suggestion, for the tests that follow.
    expect((await call(h, "PUT", w("/tax/mapping"), { ...base, taxYear: null, lineKey: null })).status).toBe(200);
  });
});

describe("tax summary routes", () => {
  it("GET /tax/summary is 409 NO_TAX_CLASSIFICATION until the profile names a return, then uses it", async () => {
    const none = await call<ErrorBody>(h, "GET", w("/tax/summary?year=2025"));
    expect([none.status, none.body.error.code]).toEqual([409, "NO_TAX_CLASSIFICATION"]);
    const saved = await call(h, "PUT", w("/business-profile"), { taxClassification: "s_corp_1120s" });
    expect(saved.status).toBe(200);
    const r = await call<Summary>(h, "GET", w("/tax/summary?year=2025"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ form: "s_corp_1120s", exact: true, caveat: null, disclaimer: TAX_DISCLAIMER });
    const lines = r.body.sections.flatMap((s) => s.lines);
    const meals = lines.find((l) => l.key === "s.otherDeductionsMeals");
    expect(typeof meals?.amountCents).toBe("string");
    expect(typeof r.body.totals.otherNetCents).toBe("string");
  });

  it("GET /tax/summary?form&year falls back with the caveat; a bad year is 400 and an early one 422", async () => {
    const r = await call<Summary>(h, "GET", w("/tax/summary?form=partnership_1065&year=2026"));
    expect([r.status, r.body.form, r.body.exact, r.body.caveat]).toEqual([
      200,
      "partnership_1065",
      false,
      "Based on the 2025 form; confirm against the final",
    ]);
    const bad = await call<ErrorBody>(h, "GET", w("/tax/summary?year=26"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    const early = await call<ErrorBody>(h, "GET", w("/tax/summary?form=schedule_c&year=2019"));
    expect([early.status, early.body.error.code]).toEqual([422, "TAX_YEAR_UNSUPPORTED"]);
  });

  it("GET /tax/summary.csv downloads the CSV, named for the form and year", async () => {
    const res = await fetch(`${h.base}${w("/tax/summary.csv?form=s_corp_1120s&year=2026")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="tax-summary-s_corp_1120s-2026.csv"');
    const text = await res.text();
    const expected = taxSummaryCsv(await taxSummary(h.db, h.workingId, { taxYear: 2026, form: "s_corp_1120s" }));
    expect(text).toBe(expected);
    expect(text.split("\r\n").slice(0, 2)).toEqual([
      `"${TAX_DISCLAIMER}"`,
      "Based on the 2025 form; confirm against the final",
    ]);
  });

  it("GET /tax/year-end returns the eight checks with cents as strings, on the working books and the mirror", async () => {
    interface Item {
      key: string;
      ok: boolean;
      count: number | null;
      amountCents: string | null;
      link: string;
    }
    for (const base of [w, m]) {
      const r = await call<{ taxYear: number; ready: boolean; items: Item[] }>(
        h,
        "GET",
        base("/tax/year-end?year=2025"),
      );
      expect(r.status).toBe(200);
      expect(r.body.taxYear).toBe(2025);
      expect(r.body.items.map((i) => i.key)).toEqual([
        "reviewed",
        "uncategorized",
        "clearing",
        "bankMatch",
        "contractors",
        "business",
        "closed",
        "mapped",
      ]);
      const amounts = r.body.items.map((i) => i.amountCents).filter((a) => a !== null);
      expect(amounts.every((a) => typeof a === "string" && /^-?\d+$/.test(a))).toBe(true);
    }
    const bad = await call<ErrorBody>(h, "GET", w("/tax/year-end?year=26"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });
});

describe("estimated tax and tax money routes", () => {
  interface Money {
    taxYear: number;
    tracked: boolean;
    account: { sourceAccountId: string; balanceCents: string } | null;
    accountantName: string | null;
    dates: { installment: number; due: string; amountCents: string | null; paidOn: string | null; next: boolean }[];
  }

  it("GET /tax/estimated gives the year's due dates for the classification (none yet: unknown)", async () => {
    const r = await call<{ taxYear: number; who: string; dates: { due: string; status: string }[]; note: string }>(
      h,
      "GET",
      w("/tax/estimated?year=2026"),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ taxYear: 2026, who: "owners" });
    expect(r.body.dates.map((d) => d.due)).toEqual(["2026-04-15", "2026-06-15", "2026-09-15", "2027-01-15"]);
    const bad = await call<ErrorBody>(h, "GET", w("/tax/estimated?year=26"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("PUT /tax/money/settings saves; GET /tax/money sends cents as integer strings; the mirror can read", async () => {
    const bank = (await listSourceAccounts(h.db, h.workingId)).find((a) => a.accountClass === "bank" && !a.archived);
    const body = {
      taxYear: 2026,
      taxAccountId: bank?.id,
      rateBasisPoints: 2500,
      amounts: [{ installment: 4, amountCents: "420000" }],
    };
    const put = await call<{ taxAccountId: string; amounts: { amountCents: string }[] }>(
      h,
      "PUT",
      w("/tax/money/settings"),
      body,
    );
    expect(put.status).toBe(200);
    expect(put.body.amounts[0]?.amountCents).toBe("420000");
    const settings = await call<{ taxYear: number; rate: { basisPoints: number } }>(
      h,
      "GET",
      w("/tax/money/settings?year=2026"),
    );
    expect(settings.body).toMatchObject({ taxYear: 2026, rate: { basisPoints: 2500 } });
    const r = await call<Money>(h, "GET", w("/tax/money?year=2026"));
    expect(r.status).toBe(200);
    expect(r.body.account?.sourceAccountId).toBe(bank?.id);
    expect(r.body.account?.balanceCents).toMatch(/^-?\d+$/);
    expect(r.body.dates[3]?.amountCents).toBe("420000");
    // No year: the one Home shows today.
    const today = await call<Money>(h, "GET", w("/tax/money"));
    expect(today.status).toBe(200);
    expect(typeof today.body.taxYear).toBe("number");
    const mirror = await call<Money>(h, "GET", m("/tax/money?year=2026"));
    expect([mirror.status, mirror.body.account]).toEqual([200, null]);
  });

  it("PUT /tax/money/settings: the mirror is 409; a bad field is a 400 naming it", async () => {
    const mirror = await call<ErrorBody>(h, "PUT", m("/tax/money/settings"), { taxYear: 2026, rateBasisPoints: 2500 });
    expect([mirror.status, mirror.body.error.code]).toEqual([409, "READ_ONLY_COMPANY"]);
    const rate = await call<ErrorBody>(h, "PUT", w("/tax/money/settings"), { taxYear: 2026, rateBasisPoints: 25.5 });
    expect([rate.status, rate.body.error.code, rate.body.error.details]).toEqual([
      400,
      "VALIDATION_ERROR",
      { issues: [{ path: "rateBasisPoints", message: expect.any(String) }] },
    ]);
    const account = await call<ErrorBody>(h, "PUT", w("/tax/money/settings"), { taxYear: 2026, taxAccountId: "nope" });
    expect([account.status, account.body.error.details]).toEqual([
      400,
      { issues: [{ path: "taxAccountId", message: expect.any(String) }] },
    ]);
    const installment = await call<ErrorBody>(h, "PUT", w("/tax/money/settings"), {
      taxYear: 2026,
      amounts: [{ installment: 5, amountCents: "100" }],
    });
    expect([installment.status, installment.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });
  it("PUT /tax/money/settings keeps the accountant's name (trimmed, cleared, capped at 60)", async () => {
    const put = await call<{ accountantName: string | null }>(h, "PUT", w("/tax/money/settings"), {
      taxYear: 2026,
      accountantName: "  Dana Lee, CPA ",
    });
    expect([put.status, put.body.accountantName]).toEqual([200, "Dana Lee, CPA"]);
    const read = await call<Money>(h, "GET", w("/tax/money?year=2026"));
    expect(read.body.accountantName).toBe("Dana Lee, CPA");
    const long = await call<ErrorBody>(h, "PUT", w("/tax/money/settings"), {
      taxYear: 2026,
      accountantName: "x".repeat(61),
    });
    expect([long.status, long.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    const clear = await call<{ accountantName: string | null }>(h, "PUT", w("/tax/money/settings"), {
      taxYear: 2026,
      accountantName: null,
    });
    expect([clear.status, clear.body.accountantName]).toEqual([200, null]);
  });

  it("PUT /tax/money/paid sets and clears a paid mark; 400 on installment 5 or a bad date; the mirror is 409", async () => {
    const set = await call<unknown>(h, "PUT", w("/tax/money/paid"), {
      taxYear: 2026,
      installment: 2,
      paidOn: "2026-06-10",
    });
    expect(set.status).toBe(204);
    const marked = await call<Money>(h, "GET", w("/tax/money?year=2026"));
    expect(marked.body.dates.map((d) => d.paidOn)).toEqual([null, "2026-06-10", null, null]);
    const clear = await call<unknown>(h, "PUT", w("/tax/money/paid"), { taxYear: 2026, installment: 2, paidOn: null });
    expect(clear.status).toBe(204);
    const cleared = await call<Money>(h, "GET", w("/tax/money?year=2026"));
    expect(cleared.body.dates[1]?.paidOn).toBeNull();
    const five = await call<ErrorBody>(h, "PUT", w("/tax/money/paid"), { taxYear: 2026, installment: 5, paidOn: null });
    expect([five.status, five.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    const badDate = await call<ErrorBody>(h, "PUT", w("/tax/money/paid"), {
      taxYear: 2026,
      installment: 1,
      paidOn: "2026-02-30",
    });
    expect([badDate.status, badDate.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    const mirror = await call<ErrorBody>(h, "PUT", m("/tax/money/paid"), {
      taxYear: 2026,
      installment: 1,
      paidOn: "2026-04-10",
    });
    expect([mirror.status, mirror.body.error.code]).toEqual([409, "READ_ONLY_COMPANY"]);
  });
});
