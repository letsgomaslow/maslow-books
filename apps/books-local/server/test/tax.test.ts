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
