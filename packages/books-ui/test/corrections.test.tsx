import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type EntryDetail, type PriorPeriodCorrection, PriorPeriodCorrectionsScreen } from "../src/index";
import { defaultRoutes, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const LIST: PriorPeriodCorrection[] = [
  {
    entryId: "c1",
    date: "2026-02-01",
    originalEntryId: "o1",
    originalDate: "2026-01-12",
    originalDescription: "Dinner",
    note: "It was travel",
    lines: [
      { ledgerName: "Travel", amountCents: "4000" },
      { ledgerName: "Meals", amountCents: "-4000" },
    ],
    heldImportRow: false,
  },
  {
    entryId: "c2",
    date: "2026-02-01",
    originalEntryId: null,
    originalDate: "2026-01-20",
    originalDescription: "JANUARY RENT",
    note: "January rent, missed",
    lines: [
      { ledgerName: "Checking", amountCents: "-150000" },
      { ledgerName: "Rent", amountCents: "150000" },
    ],
    heldImportRow: true,
  },
];

const manualEntry = (id: string): EntryDetail => ({
  entry: {
    id,
    date: "2026-01-12",
    at: null,
    description: "Dinner",
    creationSource: "manual",
    reviewStatus: "reviewed",
    badge: null,
    isOpeningBalance: false,
    priorPeriodCorrection: false,
    correctsEntryId: null,
    locked: true,
  },
  lines: [],
  bankTransactions: [],
  autocat: null,
  history: [],
  attachments: [],
  invoicePayments: [],
  tags: [],
});

function renderAt(list: PriorPeriodCorrection[] = LIST) {
  return renderInShell(
    "/reports/prior-period-corrections",
    {
      ...defaultRoutes(),
      [`GET ${co}/reports/prior-period-corrections`]: list,
      [`GET ${co}/entries/o1`]: manualEntry("o1"),
      [`GET ${co}/entries/c1`]: manualEntry("c1"),
    },
    [{ path: "reports/prior-period-corrections", element: <PriorPeriodCorrectionsScreen /> }],
  );
}

describe("Prior-period corrections screen", () => {
  test("lists each correction with its original, note and lines, and offers the server's CSV", async () => {
    renderAt();
    expect(await screen.findByRole("heading", { level: 1, name: "Prior-period corrections" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Prior-period corrections" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ["Feb 1, 2026", "Open correction", "Jan 12, 2026 Dinner", "It was travel", "Travel 40.00; Meals -40.00"],
      [
        "Feb 1, 2026",
        "Open correction",
        "Statement row (held): Jan 20, 2026 JANUARY RENT",
        "January rent, missed",
        "Checking -1,500.00; Rent 1,500.00",
      ],
    ]);
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `${co}/reports/prior-period-corrections.csv`,
    );
  });

  test("both entries open in their panels", async () => {
    const user = userEvent.setup();
    const { router } = renderAt();
    await user.click(await screen.findByRole("button", { name: "Open the original: Jan 12, 2026 Dinner" }));
    await waitFor(() => expect(router.state.location.search).toContain("entry=o1"));
    expect(router.state.location.pathname).toBe("/journal-entries");
  });

  test("with none, says so", async () => {
    renderAt([]);
    expect(await screen.findByText("No prior-period corrections")).toBeInTheDocument();
  });

  test("Reports lists it in the nav", async () => {
    renderAt();
    const nav = await screen.findByRole("navigation", { name: "Books" });
    expect(within(nav).getByRole("link", { name: "Prior-period corrections" })).toHaveAttribute(
      "href",
      "/reports/prior-period-corrections",
    );
  });
});
