import type { YearEndChecklist, YearEndItem } from "../src/index";

/** Year-end checklist stubs for the Year end screen and the CPA package dialog. */
const item = (over: Partial<YearEndItem> & Pick<YearEndItem, "key" | "label" | "link">): YearEndItem => ({
  ok: true,
  count: null,
  amountCents: null,
  detail: "Fine",
  ...over,
});

export const NOT_READY: YearEndChecklist = {
  taxYear: 2026,
  ready: false,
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
      detail: "$40.00 on 1 uncategorized account in 2026",
      link: "/transactions?method=uncategorized&from=2026-01-01&to=2026-12-31",
    }),
    item({ key: "clearing", label: "Transfers clear to zero", count: 0, amountCents: "0", link: "/cleanup-tasks" }),
    item({ key: "contractors", label: "1099 contractors complete", count: 0, link: "/taxes/contractors?year=2026" }),
    item({ key: "business", label: "Business details complete", link: "/settings" }),
    item({
      key: "closed",
      label: "Books closed through Dec 31",
      ok: false,
      detail: "Closed through Jun 30, 2026",
      link: "/settings",
    }),
    item({
      key: "mapped",
      label: "Every account with activity has a tax line",
      count: 0,
      link: "/taxes/mapping?year=2026",
    }),
  ],
};
