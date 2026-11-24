import { describe, expect, it } from "vitest";
import { estimatedTaxDates } from "../src/index.ts";

const dues = (r: ReturnType<typeof estimatedTaxDates>) => r.dates.map((d) => d.due);

describe("estimated tax dates", () => {
  it("2026 schedule_c: the four published Form 1040-ES dates with their periods", () => {
    const r = estimatedTaxDates("schedule_c", 2026);
    expect(r.who).toBe("owners");
    expect(r.dates).toEqual([
      { period: "Jan 1–Mar 31", due: "2026-04-15", status: "published" },
      { period: "Apr 1–May 31", due: "2026-06-15", status: "published" },
      { period: "Jun 1–Aug 31", due: "2026-09-15", status: "published" },
      { period: "Sep 1–Dec 31", due: "2027-01-15", status: "published" },
    ]);
    expect(r.source).toBe("https://www.irs.gov/pub/irs-pdf/f1040es.pdf");
  });

  it("partnerships and S corporations: the owners' dates, with the note that the business usually doesn't pay", () => {
    for (const form of ["partnership_1065", "s_corp_1120s"] as const) {
      const r = estimatedTaxDates(form, 2026);
      expect(r.who).toBe("owners");
      expect(dues(r)).toEqual(["2026-04-15", "2026-06-15", "2026-09-15", "2027-01-15"]);
      expect(r.note).toBe(
        "The business itself usually doesn't pay estimated income tax; its owners do, on their own returns.",
      );
    }
  });

  it("2026 c_corp_1120: the 15th of the 4th, 6th, 9th and 12th months, from the i1120 rule", () => {
    const r = estimatedTaxDates("c_corp_1120", 2026);
    expect(r.who).toBe("corporation");
    expect(dues(r)).toEqual(["2026-04-15", "2026-06-15", "2026-09-15", "2026-12-15"]);
    expect(r.dates[3]?.period).toBe("4th installment");
    expect(r.source).toBe("https://www.irs.gov/instructions/i1120");
    // No dated IRS table lists them, so they are computed from the rule (preflight T8).
    expect(r.dates.every((d) => d.status === "computed")).toBe(true);
  });

  it("2027 schedule_c: computed, past weekends and Martin Luther King Jr. Day (Jan 15, 2028 → Jan 18)", () => {
    const r = estimatedTaxDates("schedule_c", 2027);
    expect(r.dates.every((d) => d.status === "computed")).toBe(true);
    expect(dues(r)).toEqual(["2027-04-15", "2027-06-15", "2027-09-15", "2028-01-18"]);
    expect(r.note).toBe("Computed from the IRS rule; check irs.gov for 2027.");
  });

  it("April moves past DC Emancipation Day: Apr 15, 2028 is a Saturday and Apr 16 is observed Monday Apr 17", () => {
    expect(estimatedTaxDates("schedule_c", 2028).dates[0]?.due).toBe("2028-04-18");
    // 2033: Apr 16 is a Saturday, observed Friday Apr 15, so the 15th itself is a holiday.
    expect(estimatedTaxDates("c_corp_1120", 2033).dates[0]?.due).toBe("2033-04-18");
  });

  it("unknown classification: the owners' dates and a nudge to set the classification", () => {
    const r = estimatedTaxDates("unknown", 2026);
    expect(r.who).toBe("owners");
    expect(dues(r)).toEqual(["2026-04-15", "2026-06-15", "2026-09-15", "2027-01-15"]);
    expect(r.note).toBe("Set your tax classification in Settings for dates that fit your business.");
  });
});
