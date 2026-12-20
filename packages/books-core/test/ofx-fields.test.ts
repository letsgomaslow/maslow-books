import { afterEach, describe, expect, it } from "vitest";
import { asOfFits, isMidnight, OfxAmountError, ofxAmount, ofxDate, periodOf } from "../src/import/ofx/fields.ts";

const savedTz = process.env.TZ;
afterEach(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

describe("ofxDate (R9: the first 8 digits, literally)", () => {
  const zoneCases: [string, string][] = [
    ["20240105", "2024-01-05"],
    ["20240105000000[-5:EST]", "2024-01-05"],
    ["20240105233000[-8:PST]", "2024-01-05"],
    ["20240105120000.000[+5.30:IST]", "2024-01-05"],
    ["20240105120000[0:GMT]", "2024-01-05"],
    ["20240105120000[-7]", "2024-01-05"],
    ["202401051200", "2024-01-05"],
    // A real GMT time for a Jan 31 evening charge in the US: read literally, chosen knowingly (R9).
    ["20260201033000[0:GMT]", "2026-02-01"],
  ];

  for (const tz of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
    it(`reads the date part without zone drift (TZ=${tz})`, () => {
      process.env.TZ = tz;
      for (const [raw, want] of zoneCases) expect(ofxDate(raw), raw).toBe(want);
    });
  }

  it("gives null for a date that isn't a real date", () => {
    expect(ofxDate("00000000")).toBeNull();
    expect(ofxDate("20240230")).toBeNull();
    expect(ofxDate("2024")).toBeNull();
    expect(ofxDate("")).toBeNull();
  });
});

describe("isMidnight", () => {
  it("is true with no time part or a time of 000000", () => {
    expect(isMidnight("20260201")).toBe(true);
    expect(isMidnight("20260201000000")).toBe(true);
    expect(isMidnight("20260201000000[-5:EST]")).toBe(true);
    expect(isMidnight("20260201000000.000[0:GMT]")).toBe(true);
  });

  it("is false for any other time", () => {
    expect(isMidnight("20260131235959")).toBe(false);
    expect(isMidnight("20260201083000")).toBe(false);
    expect(isMidnight("20260201050000[0:GMT]")).toBe(false);
    expect(isMidnight("202602011200")).toBe(false);
  });
});

describe("ofxAmount", () => {
  it("reads amounts as cents", () => {
    expect(ofxAmount(".50")).toBe(50n);
    expect(ofxAmount("+12.00")).toBe(1200n);
    expect(ofxAmount("-10.0000")).toBe(-1000n);
    expect(ofxAmount("12,34")).toBe(1234n);
    expect(ofxAmount("-12.340")).toBe(-1234n);
    expect(ofxAmount("  -5.00 ")).toBe(-500n);
    expect(ofxAmount("7")).toBe(700n);
  });

  it("gives null for null and -null", () => {
    expect(ofxAmount("null")).toBeNull();
    expect(ofxAmount("-null")).toBeNull();
  });

  it("throws on anything else it can't read", () => {
    for (const raw of ["1,234.56", "12.345", "abc", "1 234.56", "$5.00", "(5.00)", "5.00-", "", "1,234"]) {
      expect(() => ofxAmount(raw), raw).toThrow(OfxAmountError);
    }
  });
});

describe("periodOf (R3)", () => {
  it("reads a midnight DTEND as exclusive", () => {
    expect(periodOf("20260101", "20260201000000", [], null)).toEqual({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      startsMidDay: false,
    });
  });

  it("never ends before it starts: a midnight DTEND on DTSTART's day gives a one-day window", () => {
    const p = periodOf("20260115", "20260115", [], null);
    expect(p).toEqual({ periodStart: "2026-01-15", periodEnd: "2026-01-15", startsMidDay: false });
    const window = { periodStart: "2026-01-15", periodEnd: "2026-01-15" };
    expect(asOfFits("20260115", "20260115", window, null)).toBe("fits");
    expect(asOfFits("20260115120000", "20260115", window, null)).toBe("after");
    expect(asOfFits("20260114", "20260115", window, null)).toBe("before");
  });

  it("keeps a DTEND with a time on its own day", () => {
    expect(periodOf("20260101", "20260131235959", ["20260105"], null).periodEnd).toBe("2026-01-31");
  });

  it("moves the period to a row outside it", () => {
    const p = periodOf("20260105", "20260201", ["20260103", "20260202120000"], null);
    expect(p.periodStart).toBe("2026-01-03");
    expect(p.periodEnd).toBe("2026-02-02");
  });

  it("uses the rows' minimum and maximum with no bounds", () => {
    expect(periodOf(null, null, ["20260110", "20260103", "20260120"], null)).toEqual({
      periodStart: "2026-01-03",
      periodEnd: "2026-01-20",
      startsMidDay: false,
    });
  });

  it("uses the bounds with no rows, and nothing with neither", () => {
    expect(periodOf("20260101", "20260201", [], null)).toEqual({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      startsMidDay: false,
    });
    expect(periodOf(null, null, [], null)).toEqual({ periodStart: null, periodEnd: null, startsMidDay: false });
  });

  it("says a DTSTART with a time that isn't midnight starts mid-day", () => {
    expect(periodOf("20260115103000", "20260201", ["20260120"], null).startsMidDay).toBe(true);
    expect(periodOf("20260115000000[-5:EST]", "20260201", ["20260120"], null).startsMidDay).toBe(false);
    expect(periodOf("20260115", "20260201", ["20260120"], null).startsMidDay).toBe(false);
  });

  it("reads every date at noon GMT as a convention, not a mid-day start (Chase-style)", () => {
    const noon = "120000[0:GMT]";
    const p = periodOf(`20260101${noon}`, `20260131${noon}`, [`20260105${noon}`, `20260120${noon}`], `20260131${noon}`);
    expect(p).toEqual({ periodStart: "2026-01-01", periodEnd: "2026-01-31", startsMidDay: false });
  });

  it("still counts a genuine noon start among rows at other times", () => {
    expect(periodOf("20260115120000", null, ["20260115083000", "20260116000000"], null).startsMidDay).toBe(true);
  });

  it("pins local midnight written in GMT as mid-day, with a late periodEnd (R20)", () => {
    const p = periodOf("20260101050000[0:GMT]", "20260201050000[0:GMT]", ["20260105000000", "20260120000000"], null);
    expect(p).toEqual({ periodStart: "2026-01-01", periodEnd: "2026-02-01", startsMidDay: true });
  });

  it("pins bounds stamped with the download time as mid-day (R20)", () => {
    expect(periodOf("20260101143212", "20260131143212", ["20260105120000", "20260120120000"], null).startsMidDay).toBe(
      true,
    );
  });

  it("does not take DTSTART alone as a convention", () => {
    expect(periodOf("20260115103000", null, [], null).startsMidDay).toBe(true);
  });

  it("reads a date-only DTEND as exclusive even when meant inclusive (R18)", () => {
    expect(periodOf("20260101", "20260131", ["20260105", "20260130"], "20260131").periodEnd).toBe("2026-01-30");
  });
});

describe("asOfFits (R4)", () => {
  const jan = { periodStart: "2026-01-01", periodEnd: "2026-01-31" };

  it("fits at midnight on an exclusive DTEND's day (the end of the day before)", () => {
    expect(asOfFits("20260201", "20260201", jan, "2026-01-30")).toBe("fits");
  });

  it("is after when DTASOF is later on an exclusive DTEND's day", () => {
    expect(asOfFits("20260201083000", "20260201", jan, "2026-01-30")).toBe("after");
  });

  it("fits earlier on the day of a DTEND with a time", () => {
    expect(asOfFits("20260131120000", "20260131235959", jan, "2026-01-30")).toBe("fits");
  });

  it("is before when DTASOF is the day before the last row", () => {
    expect(asOfFits("20260129", "20260201", jan, "2026-01-30")).toBe("before");
  });

  it("is after when DTASOF is weeks past DTEND", () => {
    expect(asOfFits("20260312", "20260201", jan, "2026-01-30")).toBe("after");
  });

  it("fits a date-only DTEND meant as inclusive, with no row on that day (R18)", () => {
    const period = periodOf("20260101", "20260131", ["20260105", "20260130"], "20260131");
    if (!period.periodStart || !period.periodEnd) throw new Error("no period");
    expect(period.periodEnd).toBe("2026-01-30");
    const bounds = { periodStart: period.periodStart, periodEnd: period.periodEnd };
    expect(asOfFits("20260131", "20260131", bounds, "2026-01-30")).toBe("fits");
  });

  it("uses periodStart as the lower bound with no rows", () => {
    expect(asOfFits("20260115", "20260201", jan, null)).toBe("fits");
    expect(asOfFits("20251231", "20260201", jan, null)).toBe("before");
  });

  it("uses periodEnd's date as the upper bound with no DTEND", () => {
    expect(asOfFits("20260131235959", null, jan, "2026-01-30")).toBe("fits");
    expect(asOfFits("20260201", null, jan, "2026-01-30")).toBe("after");
  });
});
