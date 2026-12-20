import { describe, expect, test } from "vitest";
import type { Dashboard, TaxMoney, TaxMoneyDate } from "../src/api/types";
import { accountantWords } from "../src/format/accountant";
import {
  coverageText,
  dashboardMeta,
  marginText,
  progressLines,
  rateText,
  taxDateNote,
} from "../src/screens/home/classicHomeText";

const TODAY = "2026-12-20";
const YOURS = accountantWords(null);
const PRIYA = accountantWords("Priya");

const date = (over: Partial<TaxMoneyDate> = {}): TaxMoneyDate => ({
  period: "Sep 1–Dec 31",
  due: "2027-01-15",
  status: "published",
  installment: 4,
  amountCents: null,
  enteredOn: null,
  paidOn: null,
  next: true,
  progress: null,
  ...over,
});

const money = (over: Partial<TaxMoney> = {}): TaxMoney => ({
  taxYear: 2026,
  who: "owners",
  source: "https://www.irs.gov/",
  note: "",
  tracked: true,
  accountantName: null,
  personalNote: null,
  account: {
    sourceAccountId: "sa-tax",
    name: "Mercury Savings",
    last4: "4410",
    balanceCents: "150000",
    dataThrough: "2026-12-18",
    archived: false,
  },
  dates: [],
  rate: null,
  ...over,
});

describe("Classic Home figures", () => {
  test("cash coverage reads in months, and Not burning when cash isn't going down", () => {
    expect(coverageText(null)).toBe("Not burning");
    expect(coverageText(1)).toBe("1 month");
    expect(coverageText(6.5)).toBe("6.5 months");
  });

  test("a margin is a percentage, or No revenue when there was none to divide by", () => {
    expect(marginText(35.3)).toBe("35.3%");
    expect(marginText(0)).toBe("0%");
    expect(marginText(null)).toBe("No revenue");
  });

  test("the header meta names the period and the one it is compared with, in long dates", () => {
    const data = {
      period: { from: "2026-11-01", to: "2026-11-30" },
      prior: { from: "2026-10-01", to: "2026-10-31" },
    } as Dashboard;
    expect(dashboardMeta(data)).toBe("Nov 1, 2026 – Nov 30, 2026, compared with Oct 1, 2026 – Oct 31, 2026");
  });
});

describe("Classic Home estimated tax dates", () => {
  test("a date with no amount says so, as a link to enter one", () => {
    expect(taxDateNote(date(), YOURS, TODAY)).toEqual({ kind: "none", text: "No amount entered" });
  });

  test("an entered amount says whose estimate it is and when it was entered", () => {
    const d = date({ amountCents: "120000", enteredOn: "2026-10-02" });
    expect(taxDateNote(d, YOURS, TODAY)).toEqual({
      kind: "amount",
      text: "$1,200.00 from your accountant (you entered it Oct 2, 2026)",
    });
    expect(taxDateNote(d, PRIYA, TODAY).text).toBe("$1,200.00 from Priya (you entered it Oct 2, 2026)");
  });

  test("a date marked paid says so, with the amount when there is one", () => {
    expect(taxDateNote(date({ paidOn: "2026-09-12" }), YOURS, TODAY)).toEqual({ kind: "paid", text: "Paid Sep 12" });
    const paid = date({ amountCents: "120000", enteredOn: "2026-08-01", paidOn: "2026-09-12" });
    expect(taxDateNote(paid, YOURS, TODAY)).toEqual({ kind: "paid", text: "$1,200.00, paid Sep 12" });
  });

  test("the next date against the tax account: still to go, matched, or over", () => {
    const next = (progress: TaxMoneyDate["progress"]) => date({ amountCents: "200000", progress });
    const toGo = next({ setAsideCents: "150000", toGoCents: "50000", overCents: "0" });
    expect(progressLines(money(), toGo)).toEqual([
      "$1,500.00 put aside in Mercury Savings ••4410, toward $2,000.00.",
      "Moving $500.00 more would match the Jan 15 amount.",
    ]);
    const matched = next({ setAsideCents: "200000", toGoCents: "0", overCents: "0" });
    expect(progressLines(money(), matched)?.[1]).toBe("That matches the Jan 15 amount.");
    const over = next({ setAsideCents: "250000", toGoCents: "0", overCents: "50000" });
    expect(progressLines(money(), over)?.[1]).toBe("That's $500.00 more than the Jan 15 amount.");
  });

  test("no progress without a tax account, an amount, or the engine's progress", () => {
    const full = date({ amountCents: "200000", progress: { setAsideCents: "1", toGoCents: "1", overCents: "0" } });
    expect(progressLines(money({ account: null }), full)).toBeNull();
    expect(progressLines(money(), date({ progress: full.progress }))).toBeNull();
    expect(progressLines(money(), date({ amountCents: "200000" }))).toBeNull();
  });

  test("the rate line does the plain arithmetic in words", () => {
    const rate = {
      basisPoints: 2750,
      enteredOn: "2026-03-01",
      from: "2026-09-01",
      to: "2026-12-20",
      incomeCents: "1000000",
      shareCents: "275000",
    };
    expect(rateText(rate, PRIYA)).toBe(
      "Income since Sep 1, 2026: $10,000.00. At the 27.5% you entered from Priya (Mar 1, 2026), that's $2,750.00 to put aside.",
    );
  });
});
