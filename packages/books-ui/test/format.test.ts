import { describe, expect, test } from "vitest";
import { dayNumber } from "../src/format/date";
import { formatCents, formatDate, nextDay } from "../src/index";

describe("formatCents", () => {
  test("formatCents exact beyond 2^53", () => {
    expect(formatCents("1234567890123456")).toBe("12,345,678,901,234.56");
    expect(formatCents("-9007199254740993")).toBe("-90,071,992,547,409.93");
    expect(formatCents(1234567890123456789n)).toBe("12,345,678,901,234,567.89");
  });

  test("small, zero and negative amounts", () => {
    expect(formatCents("0")).toBe("0.00");
    expect(formatCents("-5")).toBe("-0.05");
    expect(formatCents("-123450")).toBe("-1,234.50");
    expect(formatCents("100")).toBe("1.00");
    expect(formatCents("-0")).toBe("0.00");
  });

  test("sign 'always' marks positives with a plus, never zero", () => {
    expect(formatCents("123450", { sign: "always" })).toBe("+1,234.50");
    expect(formatCents("-123450", { sign: "always" })).toBe("-1,234.50");
    expect(formatCents("0", { sign: "always" })).toBe("0.00");
  });

  test("rejects anything that is not an integer string of cents", () => {
    for (const bad of ["1.5", "", "12a", "1e5", " 12"]) expect(() => formatCents(bad)).toThrow();
  });
});

describe("formatDate", () => {
  test("formatDate is timezone-proof", () => {
    // The books-ui test script pins TZ; prove it is in force so a local-time parse would shift the day.
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Los_Angeles");
    expect(formatDate("2026-03-01", "grid")).toBe("03/01/2026");
    expect(formatDate("2026-03-01", "long")).toBe("Mar 1, 2026");
    expect(formatDate("2025-12-31", "long")).toBe("Dec 31, 2025");
    expect(formatDate("2026-01-01", "grid")).toBe("01/01/2026");
  });

  test("rejects malformed and impossible dates", () => {
    for (const bad of ["2026-3-1", "2026-02-30", "03/01/2026", ""]) expect(() => formatDate(bad, "grid")).toThrow();
  });
});

describe("dayNumber", () => {
  test("counts whole days, so two dates subtract to the days between them, across months and leap days", () => {
    expect(dayNumber("1970-01-02")).toBe(1);
    expect(dayNumber("2026-03-01") - dayNumber("2026-02-28")).toBe(1);
    expect(dayNumber("2024-03-01") - dayNumber("2024-02-28")).toBe(2);
    expect(dayNumber("2026-11-28") - dayNumber("2026-08-31")).toBe(89);
  });
});

describe("nextDay", () => {
  test("rolls over month, year and leap-day ends by string arithmetic", () => {
    expect(nextDay("2025-12-31")).toBe("2026-01-01");
    expect(nextDay("2026-01-31")).toBe("2026-02-01");
    expect(nextDay("2024-02-28")).toBe("2024-02-29");
    expect(nextDay("2026-02-28")).toBe("2026-03-01");
    expect(nextDay("2026-03-14")).toBe("2026-03-15");
  });
});
