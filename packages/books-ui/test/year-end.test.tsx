import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type YearEndChecklist, YearEndScreen } from "../src/index";
import { defaultRoutes, renderInShell, WORKING } from "./helpers";
import { NOT_READY } from "./year-end-fixtures";

const co = `/api/companies/${WORKING.id}`;

function renderYearEnd(checklist: YearEndChecklist, path = "/taxes/year-end?year=2026") {
  return renderInShell(path, { ...defaultRoutes(), [`GET ${co}/tax/year-end`]: checklist }, [
    { path: "taxes/year-end", element: <YearEndScreen today="2026-11-23" /> },
  ]);
}

const rowOf = (label: string): HTMLElement => {
  const li = screen.getByRole("link", { name: label }).closest("li");
  if (!li) throw new Error(`No row for ${label}`);
  return li;
};

describe("Year end screen", () => {
  test("one h1 with the year; each check shows its status as text, its detail and a link to where it's fixed", async () => {
    const { calls } = renderYearEnd(NOT_READY);
    expect(await screen.findByRole("heading", { level: 1, name: "Year end 2026" })).toBeInTheDocument();
    await screen.findByText("3 of 7 checks still to do for 2026.");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const reviewed = rowOf("All transactions reviewed");
    expect(within(reviewed).getByText("To do")).toBeInTheDocument();
    expect(within(reviewed).getByText("2 transactions dated in 2026 still to review")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All transactions reviewed" })).toHaveAttribute(
      "href",
      "/transactions?review=unreviewed&from=2026-01-01&to=2026-12-31",
    );
    expect(within(rowOf("No uncategorized balance")).getByText("$40.00")).toBeInTheDocument();
    expect(within(rowOf("Transfers clear to zero")).getByText("Done")).toBeInTheDocument();
    expect(within(rowOf("Books closed through Dec 31")).getByText("To do")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Every account with activity has a tax line" })).toHaveAttribute(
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
    expect(await screen.findByRole("heading", { level: 1, name: "Year end 2025" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Tax year" })).toHaveValue("2025");
  });
});
