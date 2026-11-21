import { describe, expect, it } from "vitest";
import { formatCents, fromCents, toCents } from "../src/money.ts";

describe("toCents", () => {
  it("converts numbers without float drift", () => {
    expect(toCents(1081.89)).toBe(108189n);
    expect(toCents(12.3)).toBe(1230n);
    expect(toCents(0.29)).toBe(29n);
    expect(toCents(-150)).toBe(-15000n);
    expect(toCents(0.1 + 0.2)).toBe(30n);
  });

  it("parses strings with thousands separators and accounting parentheses", () => {
    expect(toCents("1,234.50")).toBe(123450n);
    expect(toCents("(42.10)")).toBe(-4210n);
  });

  it("accepts structured currency formatting", () => {
    expect(toCents("$1,234.50")).toBe(123450n);
    expect(toCents("-$5.00")).toBe(-500n);
    expect(toCents(" 12.30 ")).toBe(1230n);
    expect(toCents("(1,234.50)")).toBe(-123450n);
  });

  it.each(["(42.10", "42.10)", "1,2,3.00", "1 2", "4(2)", "", "$", "(-5.00)", "$-5", "1,23.00"])(
    "rejects malformed string %j",
    (bad) => {
      expect(() => toCents(bad)).toThrow(/Invalid amount/);
    },
  );

  it("rejects more than 2 real decimal places", () => {
    expect(() => toCents(1.234)).toThrow(/more than 2 decimal places/);
  });
});

describe("fromCents / formatCents", () => {
  it("converts back to a number", () => {
    expect(fromCents(-4210n)).toBe(-42.1);
  });

  it("formats with grouping and sign", () => {
    expect(formatCents(-123450n)).toBe("-1,234.50");
  });
});
