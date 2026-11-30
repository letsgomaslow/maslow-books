import { describe, expect, test } from "vitest";
import {
  aboutPerWeek,
  barPercent,
  nextPaymentDay,
  progressWords,
  weeklyWords,
  weeksLeft,
} from "../src/screens/taxes/taxMoneyMath";

describe("weeksLeft", () => {
  test("whole weeks, rounded down; 0 when the due date is under a week away or past", () => {
    expect(weeksLeft("2026-11-27", "2027-01-15")).toBe(7);
    expect(weeksLeft("2026-11-27", "2027-01-14")).toBe(6);
    expect(weeksLeft("2026-11-27", "2026-12-04")).toBe(1);
    expect(weeksLeft("2026-11-27", "2026-12-03")).toBe(0);
    expect(weeksLeft("2026-11-27", "2026-11-27")).toBe(0);
    expect(weeksLeft("2026-11-27", "2026-09-15")).toBe(0);
  });
});

describe("aboutPerWeek", () => {
  test("7 weeks left and $1,250 to go is about $179 a week", () => {
    // Nov 27 to Jan 15 is 49 days: 7 weeks. 125000 / 7 = 17857 cents, rounded to whole dollars.
    expect(aboutPerWeek(125000, "2026-11-27", "2027-01-15")).toBe(17900);
  });

  test("no weekly line when nothing is left to set aside, or the due date is under a week away", () => {
    expect(aboutPerWeek(0, "2026-11-27", "2027-01-15")).toBeNull();
    expect(aboutPerWeek(-500, "2026-11-27", "2027-01-15")).toBeNull();
    expect(aboutPerWeek(125000, "2027-01-12", "2027-01-15")).toBeNull();
    expect(aboutPerWeek(125000, "2027-01-15", "2027-01-15")).toBeNull();
    expect(aboutPerWeek(125000, "2027-02-01", "2027-01-15")).toBeNull();
  });

  test("no weekly line when the figure rounds to $0 a week (Review Focus 5, ruling T22)", () => {
    expect(aboutPerWeek(300, "2026-11-27", "2027-01-15")).toBeNull();
    expect(aboutPerWeek(349, "2026-11-27", "2027-01-15")).toBeNull();
    // 350¢ over 7 weeks is 50¢ a week, which rounds up to $1.
    expect(aboutPerWeek(350, "2026-11-27", "2027-01-15")).toBe(100);
  });
});

describe("the words", () => {
  test("the next payment's day carries its weekday", () => {
    expect(nextPaymentDay("2027-01-15")).toBe("Friday, Jan 15, 2027");
    expect(nextPaymentDay("2026-04-15")).toBe("Wednesday, Apr 15, 2026");
  });

  test("progress: to go, exactly covered, or more than the payment; never $0 to go", () => {
    expect(progressWords({ setAsideCents: "295000", toGoCents: "125000", overCents: "0" })).toBe(
      "$2,950.00 set aside · $1,250.00 to go",
    );
    expect(progressWords({ setAsideCents: "420000", toGoCents: "0", overCents: "0" })).toBe(
      "$4,200.00 set aside · that covers it",
    );
    expect(progressWords({ setAsideCents: "500000", toGoCents: "0", overCents: "80000" })).toBe(
      "$5,000.00 set aside · $800.00 more than this payment",
    );
    expect(progressWords({ setAsideCents: "0", toGoCents: "420000", overCents: "0" })).toBe(
      "Nothing set aside yet · $4,200.00 to go",
    );
  });

  test("the bar is the share set aside, from 0 to 100", () => {
    expect(barPercent("295000", "420000")).toBeCloseTo(70.24, 1);
    expect(barPercent("500000", "420000")).toBe(100);
    expect(barPercent("-5000", "420000")).toBe(0);
    expect(barPercent("100", "0")).toBe(0);
  });

  test("the weekly line says the weeks and the whole dollars", () => {
    expect(weeklyWords("125000", 17900, 7)).toBe("$1,250.00 over the 7 weeks left is about $179 a week.");
    expect(weeklyWords("30000", 30000, 1)).toBe("$300.00 over the 1 week left is about $300 a week.");
  });
});
