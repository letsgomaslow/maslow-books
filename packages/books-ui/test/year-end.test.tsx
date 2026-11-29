import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type YearEndChecklist, YearEndScreen } from "../src/index";
import { defaultRoutes, renderInShell, WORKING } from "./helpers";
import { NOT_READY, OWNER_PAY } from "./year-end-fixtures";

const co = `/api/companies/${WORKING.id}`;

function renderYearEnd(checklist: YearEndChecklist, path = "/taxes/year-end?year=2026", extra = {}) {
  const routes = { ...defaultRoutes(), [`GET ${co}/tax/year-end`]: checklist, ...extra };
  return renderInShell(path, routes, [{ path: "taxes/year-end", element: <YearEndScreen today="2026-11-23" /> }]);
}

/** `GET /transactions` answering with `total` rows for any filter, as the Categorize link asks. */
const transactionsTotal = (total: number) => ({ [`GET ${co}/transactions`]: { rows: [], total } });
const withItem = (key: string, over: Partial<YearEndChecklist["items"][number]>): YearEndChecklist => ({
  ...NOT_READY,
  items: NOT_READY.items.map((i) => (i.key === key ? { ...i, ...over } : i)),
});

const rowOfLink = (link: HTMLElement): HTMLElement => {
  const li = link.closest("li");
  if (!li) throw new Error("no row");
  return li;
};

const rowOf = (label: string): HTMLElement => {
  const li = screen.getByRole("link", { name: label }).closest("li");
  if (!li) throw new Error(`No row for ${label}`);
  return li;
};

describe("Year end screen", () => {
  test("one h1 with the year; each check shows its status as text, its detail and a link to where it's fixed", async () => {
    const { calls } = renderYearEnd(NOT_READY);
    expect(await screen.findByRole("heading", { level: 1, name: "Send to your accountant" })).toBeInTheDocument();
    await screen.findByText("3 of 8 checks still to do for 2026.");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const reviewed = rowOf("All transactions reviewed");
    expect(within(reviewed).getByText("To do")).toBeInTheDocument();
    expect(within(reviewed).getByText("2 transactions dated in 2026 still to review")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All transactions reviewed" })).toHaveAttribute(
      "href",
      "/transactions?review=unreviewed&from=2026-01-01&to=2026-12-31",
    );
    expect(within(rowOf("No uncategorized balance")).getByText("$40.00")).toBeInTheDocument();
    // Uncategorized activity can be journal-only, so the link is the year's General ledger on that ledger.
    expect(screen.getByRole("link", { name: "No uncategorized balance" })).toHaveAttribute(
      "href",
      "/reports/general-ledger?from=2026-01-01&to=2026-12-31&ledger=l-uncat-out",
    );
    expect(within(rowOf("Transfers clear to zero")).getByText("Done")).toBeInTheDocument();
    expect(within(rowOf("Books locked through Dec 31")).getByText("To do")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Every category with activity has a tax category" })).toHaveAttribute(
      "href",
      "/taxes/mapping?year=2026",
    );
    expect(calls.some((c) => c.path === `${co}/tax/year-end`)).toBe(true);
  });

  test("a ready year says so", async () => {
    renderYearEnd({ ...NOT_READY, ready: true, items: NOT_READY.items.map((i) => ({ ...i, ok: true })) });
    expect(await screen.findByText("The books for 2026 are ready for your tax professional.")).toBeInTheDocument();
    expect(screen.queryByText("To do")).not.toBeInTheDocument();
  });

  test("the year picker sets the year asked for", async () => {
    renderYearEnd({ ...NOT_READY, taxYear: 2025 }, "/taxes/year-end?year=2025");
    expect(await screen.findByRole("heading", { level: 1, name: "Send to your accountant" })).toBeInTheDocument();
    // The year is in the picker now, not the title; the picker offers 2025 once the books' first year is known.
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Tax year" })).toHaveValue("2025"));
  });
});

describe("Year end: owner-pay facts (S corporations)", () => {
  test("the title is an h2, with the lines, each account and the questions verbatim", async () => {
    renderYearEnd({ ...NOT_READY, ownerPay: OWNER_PAY });
    const h2 = await screen.findByRole("heading", { level: 2, name: "Year-end questions for your tax professional" });
    const section = h2.closest("section");
    if (!section) throw new Error("no section");
    for (const line of OWNER_PAY.lines) expect(within(section).getByText(line)).toBeInTheDocument();
    const table = within(section).getByRole("table", { name: "Salary and distributions by category" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Category", "Amount"]);
    expect(within(table).getByRole("row", { name: /Officers' Salaries \(Salary\) \$54,000\.00/ })).toBeInTheDocument();
    const questions = within(section).getByRole("list", { name: "Questions for your tax professional" });
    expect(
      within(questions)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(OWNER_PAY.questions);
    expect(section.textContent).not.toMatch(/reasonable|should|too (low|high)|%|ratio/i);
  });

  test('Year end lists "Bank accounts match statements through Dec 31"', async () => {
    renderYearEnd(NOT_READY);
    const row = await screen.findByRole("link", { name: "Bank accounts match statements through Dec 31" });
    expect(row).toHaveAttribute("href", "/reconciliation?year=2026");
    expect(within(rowOf("Bank accounts match statements through Dec 31")).getByText("Done")).toBeInTheDocument();
    const labels = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    const at = (text: string) => labels.findIndex((l) => l.includes(text));
    expect(at("Bank accounts match statements")).toBe(at("Transfers clear to zero") + 1);
  });

  test("no section when there are no facts (not an S corporation)", async () => {
    renderYearEnd(NOT_READY);
    await screen.findByText("3 of 8 checks still to do for 2026.");
    expect(screen.queryByRole("heading", { level: 2, name: /Year-end questions/ })).not.toBeInTheDocument();
  });
});

describe("Year end: A5, A10 and D6", () => {
  test('A5: unchecked payees show "Needs a look", not "Done"; with none unchecked it is Done', async () => {
    renderYearEnd(withItem("contractors", { look: true, detail: "2 payees paid $2,000.00 or more not checked yet" }));
    const row = within(await screen.findByRole("link", { name: "1099 contractors complete" }).then(rowOfLink));
    expect(row.getByText("Needs a look")).toBeInTheDocument();
    expect(row.queryByText("Done")).not.toBeInTheDocument();
  });

  test("A5: a clean 1099 row is Done", async () => {
    renderYearEnd(NOT_READY);
    const row = within(await screen.findByRole("link", { name: "1099 contractors complete" }).then(rowOfLink));
    expect(row.getByText("Done")).toBeInTheDocument();
    expect(row.queryByText("Needs a look")).not.toBeInTheDocument();
  });

  test('A10: the uncategorized row links to the uncategorized transactions as "Categorize {n} transactions"', async () => {
    renderYearEnd(NOT_READY, "/taxes/year-end?year=2026", transactionsTotal(3));
    const link = await screen.findByRole("link", { name: "Categorize 3 transactions" });
    expect(link).toHaveAttribute("href", "/transactions?method=uncategorized&from=2026-01-01&to=2026-12-31");
    expect(within(rowOfLink(link)).getByText("To do")).toBeInTheDocument();
  });

  test("A10: a passing uncategorized row offers no Categorize link", async () => {
    renderYearEnd(withItem("uncategorized", { ok: true, count: 0 }), "/taxes/year-end?year=2026", transactionsTotal(3));
    await screen.findByRole("link", { name: "No uncategorized balance" });
    expect(screen.queryByRole("link", { name: /^Categorize/ })).not.toBeInTheDocument();
  });

  test('D6: the "Books locked" row has a button to lock through Dec 31 of the year, and none once locked', async () => {
    renderYearEnd(NOT_READY);
    const lock = await screen.findByRole("link", { name: "Lock through Dec 31, 2026" });
    expect(lock).toHaveAttribute("href", "/month-end/lock?date=2026-12-31");
    expect(lock).toHaveClass("mb-button");
    expect(within(rowOfLink(lock)).getByText("Books locked through Dec 31")).toBeInTheDocument();
  });

  test("D6: no lock button once the books are locked through Dec 31", async () => {
    renderYearEnd(withItem("closed", { ok: true, detail: "Locked through Dec 31, 2026" }));
    await screen.findByRole("link", { name: "Books locked through Dec 31" });
    expect(screen.queryByRole("link", { name: /^Lock through/ })).not.toBeInTheDocument();
  });
});
