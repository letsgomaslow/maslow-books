import type { OwnerPayFacts, YearEndChecklist, YearEndItem } from "../src/index";

/** Year-end checklist stubs for the Year end screen and the CPA package dialog. */
const item = (over: Partial<YearEndItem> & Pick<YearEndItem, "key" | "label" | "link">): YearEndItem => ({
  ok: true,
  count: null,
  amountCents: null,
  detail: "Fine",
  look: false,
  ...over,
});

export const NOT_READY: YearEndChecklist = {
  taxYear: 2026,
  ready: false,
  ownerPay: null,
  items: [
    item({
      key: "reviewed",
      label: "All transactions reviewed",
      ok: false,
      count: 2,
      detail: "2 transactions dated in 2026 still to review",
      link: "/transactions?review=unreviewed&from=2026-01-01&to=2026-12-31",
    }),
    item({
      key: "uncategorized",
      label: "No uncategorized balance",
      ok: false,
      count: 1,
      amountCents: "4000",
      detail: "$40.00 still uncategorized in 2026: each category's net, shown as a positive amount",
      link: "/reports/general-ledger?from=2026-01-01&to=2026-12-31&ledger=l-uncat-out",
    }),
    item({ key: "clearing", label: "Transfers clear to zero", count: 0, amountCents: "0", link: "/cleanup-tasks" }),
    item({
      key: "bankMatch",
      label: "Bank accounts match statements through Dec 31",
      count: 0,
      detail: "Every 2026 statement matches your bank",
      link: "/reconciliation?year=2026",
    }),
    item({ key: "contractors", label: "1099 contractors complete", count: 0, link: "/taxes/contractors?year=2026" }),
    item({ key: "business", label: "Business details complete", link: "/settings" }),
    item({
      key: "closed",
      label: "Books locked through Dec 31",
      ok: false,
      detail: "Locked through Jun 30, 2026",
      link: "/month-end/lock?date=2026-12-31",
    }),
    item({
      key: "mapped",
      label: "Every category with activity has a tax category",
      count: 0,
      link: "/taxes/mapping?year=2026",
    }),
  ],
};

/** An S corporation's owner-pay facts (Coach item 6), as the server words them. */
export const OWNER_PAY: OwnerPayFacts = {
  taxYear: 2026,
  from: "2026-01-01",
  through: "2026-11-23",
  officerSalaryCents: "5400000",
  distributionsCents: "3000000",
  ledgers: [
    { ledgerId: "l-draws", name: "Owner, Partner, or Member Draws", kind: "distribution", amountCents: "1000000" },
    { ledgerId: "l-dist", name: "Dividends and Distributions Paid", kind: "distribution", amountCents: "2000000" },
    { ledgerId: "l-salary", name: "Officers' Salaries", kind: "salary", amountCents: "5400000" },
  ],
  uncategorizedOutCents: "50000",
  uncounted: [],
  title: "Year-end questions for your tax professional",
  lines: [
    "From your books, Jan 1 – Nov 23, 2026.",
    "Salary and distributions so far: $54,000.00 / $30,000.00.",
    "$500.00 of money out this year isn't categorized yet. If any of it is owner pay, these totals will change.",
  ],
  questions: [
    "Is there anything you need from me about salary and distributions for 2026?",
    "What retirement contributions make sense for 2026?",
  ],
};
