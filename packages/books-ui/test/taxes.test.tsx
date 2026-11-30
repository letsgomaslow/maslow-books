import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  defaultTaxYear,
  type LedgerNode,
  type TaxCatalogChoice,
  type TaxLine,
  type TaxMapping,
  TaxMappingScreen,
  type TaxSummary,
  TaxSummaryScreen,
} from "../src/index";
import { apiError, type Call, defaultRoutes, renderInShell, requestedUrls, stubLayout, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const DISCLAIMER = "Suggested mapping, not tax advice. Review it with your tax professional.";
const CAVEAT = "Based on the 2025 form; confirm against the final";
const MEALS_SOURCE = "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf";

const MEALS_RULE = {
  text: "In most cases, you can deduct only 50% of your business meal expenses.",
  source: MEALS_SOURCE,
  section: "Line 24b — Amount of deduction",
};

/** The brief's Schedule C 2026 fixture: sales, meals, contractors, software and an uncategorized outflow. */
const SUMMARY: TaxSummary = {
  form: "schedule_c",
  formName: "Schedule C (Form 1040)",
  taxYear: 2026,
  basedOnYear: 2026,
  exact: true,
  disclaimer: DISCLAIMER,
  caveat: null,
  period: { from: "2026-01-01", to: "2026-12-31" },
  sections: [
    {
      section: "income",
      lines: [
        {
          key: "sc.grossReceipts",
          line: "1",
          label: "Gross receipts or sales",
          amountCents: "1000000",
          deductibleCents: null,
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            { ledgerId: "L-sales", code: "41000", name: "Sales Revenue", amountCents: "1000000", remainderOf: null },
          ],
        },
      ],
    },
    {
      section: "deductions",
      lines: [
        {
          key: "sc.contractLabor",
          line: "11",
          label: "Contract labor",
          amountCents: "250000",
          deductibleCents: "250000",
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            {
              ledgerId: "L-contract",
              code: "53180",
              name: "Contractors and Consultants",
              amountCents: "250000",
              remainderOf: null,
            },
          ],
        },
        {
          key: "sc.meals",
          line: "24b",
          label: "Deductible meals",
          amountCents: "40000",
          deductibleCents: "20000",
          deductiblePct: 50,
          rule: MEALS_RULE,
          note: null,
          ledgers: [{ ledgerId: "L-meals", code: "55500", name: "Meals", amountCents: "40000", remainderOf: null }],
        },
      ],
    },
    {
      section: "notOnForm",
      lines: [
        {
          key: "review",
          line: null,
          label: "Not mapped — review",
          amountCents: "5000",
          deductibleCents: null,
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            {
              ledgerId: "L-uncat",
              code: "59900",
              name: "Uncategorized Cash Outflow",
              amountCents: "5000",
              remainderOf: null,
            },
          ],
        },
      ],
    },
  ],
  totals: {
    incomeCents: "1000000",
    deductionsCents: "290000",
    deductibleDeductionsCents: "270000",
    otherNetCents: "5000",
  },
  // Uncategorized is never listed as needing a tax category (A10): only a real category without one is.
  unmapped: [{ ledgerId: "L-pay", code: "58800", name: "Owner Pay", amountCents: "7000" }],
  uncategorizedCents: "5000",
};

const summaryLedger = (ledgerId: string, code: string, name: string, amountCents: string) => ({
  ledgerId,
  code,
  name,
  amountCents,
  remainderOf: null,
});

/**
 * Form 1120-S 2026 falls back to the 2025 form. Line 20 is two keys (other deductions and its meals sub-line, ruling
 * F6); the meals' other half sits on K16c and doesn't drill.
 */
const SUMMARY_1120S: TaxSummary = {
  ...SUMMARY,
  form: "s_corp_1120s",
  formName: "Form 1120-S",
  basedOnYear: 2025,
  exact: false,
  caveat: CAVEAT,
  sections: [
    {
      section: "deductions",
      lines: [
        {
          key: "s.otherDeductions",
          line: "20",
          label: "Other deductions",
          amountCents: "280000",
          deductibleCents: "280000",
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            summaryLedger("L-contract", "53180", "Contractors and Consultants", "250000"),
            summaryLedger("L-software", "54020", "Software and Subscriptions", "30000"),
          ],
        },
        {
          key: "s.otherDeductionsMeals",
          line: "20",
          label: "Other deductions — meals",
          amountCents: "40000",
          deductibleCents: "20000",
          deductiblePct: 50,
          rule: MEALS_RULE,
          note: null,
          ledgers: [summaryLedger("L-meals", "55500", "Meals", "40000")],
        },
      ],
    },
    {
      section: "scheduleK",
      lines: [
        {
          key: "s.nondeductibleExpenses",
          line: "K16c",
          label: "Nondeductible expenses",
          amountCents: "20000",
          deductibleCents: "20000",
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            {
              ledgerId: "L-meals",
              code: "55500",
              name: "Meals",
              amountCents: "20000",
              remainderOf: "s.otherDeductionsMeals",
            },
          ],
        },
      ],
    },
  ],
  unmapped: [],
};

const line = (key: string, printed: string | null, label: string, section: TaxLine["section"]): TaxLine => ({
  key,
  line: printed,
  label,
  section,
  deductiblePct: null,
  remainderLineKey: null,
  source: null,
  rule: null,
  note: null,
});

const MEALS_LINE = {
  ...line("sc.meals", "24b", "Deductible meals", "deductions"),
  deductiblePct: 50,
  rule: MEALS_RULE,
};

const CATALOG: TaxCatalogChoice = {
  basedOnYear: 2026,
  exact: true,
  catalog: {
    form: "schedule_c",
    taxYear: 2026,
    formName: "Schedule C (Form 1040)",
    source: "https://www.irs.gov/pub/irs-pdf/f1040sc.pdf",
    instructions: MEALS_SOURCE,
    lines: [
      line("sc.grossReceipts", "1", "Gross receipts or sales", "income"),
      MEALS_LINE,
      line("sc.otherExpenses", "27b", "Other expenses (from line 48)", "deductions"),
      line("review", null, "Not mapped — review", "notOnForm"),
    ],
    suggest: {} as TaxCatalogChoice["catalog"]["suggest"],
  },
};

const MAPPING: TaxMapping = {
  form: "schedule_c",
  taxYear: 2026,
  basedOnYear: 2026,
  exact: true,
  disclaimer: DISCLAIMER,
  caveat: null,
  ledgers: [
    {
      ledgerId: "L-meals",
      code: "55500",
      name: "Meals",
      type: "expense",
      taxCategory: "meals",
      line: MEALS_LINE,
      source: "suggested",
      note: null,
      rule: MEALS_RULE,
      activityCents: "40000",
    },
  ],
};

const profile = (taxClassification: string | null) => ({ taxClassification });

function routes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${co}/business-profile`]: profile("schedule_c"),
    [`GET ${co}/tax/summary`]: SUMMARY,
    [`GET ${co}/tax/mapping`]: MAPPING,
    [`GET ${co}/tax/catalog`]: CATALOG,
    [`GET ${co}/ledgers`]: [],
    [`GET ${co}/line-entries`]: { rows: [], total: 0, openingBalanceCents: "0" },
    [`PUT ${co}/tax/mapping`]: (c: Call) => c.body,
    ...over,
  };
}

const SCREENS = (today: string) => [
  { path: "taxes/summary", element: <TaxSummaryScreen today={today} /> },
  { path: "taxes/mapping", element: <TaxMappingScreen today={today} /> },
];

const renderAt = (path: string, over: Record<string, unknown> = {}, today = "2027-03-01") =>
  renderInShell(path, routes(over), SCREENS(today));

let restoreLayout: () => void;
beforeAll(() => {
  // The drill drawer's grid is virtualized: jsdom has no layout.
  restoreLayout = stubLayout({ clientHeight: 600, clientWidth: 1000, scrollHeight: 400 });
});
afterAll(() => restoreLayout());

describe("Tax summary", () => {
  test("shows the form and year, the disclaimer verbatim, and no caveat for the year's own form", async () => {
    renderAt("/taxes/summary");
    expect(await screen.findByRole("heading", { level: 1, name: "Tax summary" })).toBeInTheDocument();
    expect(await screen.findByText("Schedule C (Form 1040), 2026")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(DISCLAIMER);
    expect(screen.queryByText(/Based on the/)).not.toBeInTheDocument();
  });

  test("says Based on the 2025 form when the year falls back", async () => {
    renderAt("/taxes/summary", {
      [`GET ${co}/business-profile`]: profile("s_corp_1120s"),
      [`GET ${co}/tax/summary`]: SUMMARY_1120S,
    });
    const note = await screen.findByRole("note");
    await waitFor(() => expect(note).toHaveTextContent(CAVEAT));
    expect(note).toHaveTextContent(DISCLAIMER);
    // The remainder row names its ledger but is not a drill; the Deductible column is for deductions only.
    const k = screen.getByRole("table", { name: "Schedule K" });
    expect(within(k).getByText("Meals — non-deductible part")).toBeInTheDocument();
    expect(within(k).queryByRole("button")).not.toBeInTheDocument();
    const k16c = within(k).getByRole("rowheader", { name: "Nondeductible expenses" }).closest("tr");
    expect(k16c?.querySelectorAll("td")[2]).toHaveTextContent(/^$/);
  });

  test("groups line 20's sub-lines under one total: book 3,200.00, deductible 3,000.00 (ruling F6)", async () => {
    renderAt("/taxes/summary", {
      [`GET ${co}/business-profile`]: profile("s_corp_1120s"),
      [`GET ${co}/tax/summary`]: SUMMARY_1120S,
    });
    const deductions = await screen.findByRole("table", { name: "Deductions" });
    const total = within(deductions).getByRole("rowheader", { name: "Line 20 total" }).closest("tr");
    if (!total) throw new Error("No line 20 total");
    expect([...total.querySelectorAll("td")].map((c) => c.textContent)).toEqual(["20", "3,200.00", "3,000.00", ""]);
    // Its sub-lines follow, then each sub-line's ledgers.
    const labels = within(deductions)
      .getAllByRole("rowheader")
      .map((h) => h.textContent);
    expect(labels).toEqual([
      "Line 20 total",
      "Other deductions",
      "Contractors and Consultants",
      "Software and Subscriptions",
      "Other deductions — meals",
      "Meals",
    ]);
    const meals = within(deductions).getByRole("rowheader", { name: "Other deductions — meals" }).closest("tr");
    expect(meals).toHaveTextContent("200.00 (50%)");
  });

  test("a meals row shows full and deductible amounts, the rule and a link to the IRS source", async () => {
    renderAt("/taxes/summary");
    const deductions = await screen.findByRole("table", { name: "Deductions" });
    const meals = within(deductions).getByRole("rowheader", { name: "Deductible meals" }).closest("tr");
    if (!meals) throw new Error("No meals row");
    expect(meals).toHaveTextContent("400.00");
    expect(meals).toHaveTextContent("200.00 (50%)");
    expect(meals).toHaveTextContent(MEALS_RULE.text);
    expect(within(meals).getByRole("link", { name: /IRS source/ })).toHaveAttribute("href", MEALS_SOURCE);
  });

  test('Tax summary links "Get the package for your accountant" to Year end for its year and has no download button', async () => {
    renderAt("/taxes/summary");
    await screen.findByRole("table", { name: "Deductions" });
    expect(screen.getByRole("link", { name: "Get the package for your accountant" })).toHaveAttribute(
      "href",
      "/taxes/year-end?year=2026",
    );
    expect(screen.queryByRole("button", { name: /Download/ })).not.toBeInTheDocument();
  });

  test("clicking a ledger's amount opens its lines for the year; Esc returns focus", async () => {
    const user = userEvent.setup();
    const { fetch } = renderAt("/taxes/summary");
    const amount = await screen.findByRole("button", { name: "Meals, 2026: 400.00" });
    await user.click(amount);
    expect(await screen.findByRole("dialog", { name: "Meals" })).toBeInTheDocument();
    await waitFor(() => {
      const drills = requestedUrls(fetch)
        .map((u) => new URL(u, "http://localhost"))
        .filter((u) => u.pathname === `${co}/line-entries`);
      expect(drills.map((u) => Object.fromEntries(u.searchParams))).toEqual([
        expect.objectContaining({ ledgerId: "L-meals", from: "2026-01-01", to: "2026-12-31" }),
      ]);
    });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(amount).toHaveFocus());
  });

  test("lists the categories that need a tax category with a link to choose them, and offers the CSV", async () => {
    renderAt("/taxes/summary");
    const needs = await screen.findByRole("table", { name: "Needs a tax category" });
    expect(needs).toHaveTextContent("Owner Pay");
    expect(needs).not.toHaveTextContent("Uncategorized");
    expect(within(needs).getByRole("link", { name: "Choose a tax category for Owner Pay" })).toHaveAttribute(
      "href",
      "/taxes/mapping?year=2026",
    );
    // The review line is listed only under Needs a tax category.
    expect(screen.queryByRole("table", { name: "Not on the form" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `${co}/tax/summary.csv?year=2026&form=schedule_c`,
    );
  });

  test("A5: the uncategorized total says what it counts and links to categorize those transactions", async () => {
    renderAt("/taxes/summary", { [`GET ${co}/transactions`]: { rows: [], total: 2 } });
    const totals = await screen.findByRole("region", { name: "Totals" });
    expect(
      within(totals).getByText("Uncategorized in 2026, as this tax summary adds up income and expenses: $50.00"),
    ).toBeInTheDocument();
    expect(await within(totals).findByRole("link", { name: "Categorize 2 transactions" })).toHaveAttribute(
      "href",
      "/transactions?method=uncategorized&from=2026-01-01&to=2026-12-31",
    );
  });

  test("categories show by name, with no code column; a shared name gets its type, then its code (Goal 1)", async () => {
    const node = (id: string, sortCode: string, name: string, type: LedgerNode["type"]): LedgerNode => ({
      id,
      companyId: "c",
      sortCode,
      name,
      type,
      subType: null,
      normalSide: type === "expense" ? "debit" : "credit",
      parentId: null,
      requiredPurpose: null,
      financialAccountType: null,
      isRequired: false,
      reportCashFlow: false,
      archived: false,
      extBooksId: null,
      openingBalanceCents: "0",
      balanceCents: "0",
      children: [],
    });
    renderAt("/taxes/summary", {
      [`GET ${co}/ledgers`]: [
        node("L-meals", "55500", "Meals", "expense"),
        node("L-pay", "58800", "Owner Pay", "expense"),
        node("L-pay-in", "41900", "Owner Pay", "revenue"),
      ],
    });
    const needs = await screen.findByRole("table", { name: "Needs a tax category" });
    expect(
      within(needs)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Name", "Amount", ""]);
    expect(within(needs).getByRole("rowheader")).toHaveTextContent(/^Owner Pay · Expenses$/);
    const deductions = screen.getByRole("table", { name: "Deductions" });
    expect(within(deductions).getByRole("rowheader", { name: "Meals" })).toBeInTheDocument();
    expect(screen.queryByText(/55500|58800|41000/)).not.toBeInTheDocument();
  });

  test("a ? beside Tax category in the page header explains the word and opens, with or without a list", async () => {
    const user = userEvent.setup();
    // After A10 the common case is no list at all (only Uncategorized): the ? is still there.
    renderAt("/taxes/summary", { [`GET ${co}/tax/summary`]: { ...SUMMARY, unmapped: [] } });
    await screen.findByText("Schedule C (Form 1040), 2026");
    expect(screen.queryByRole("table", { name: "Needs a tax category" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "What does Tax category mean?" }));
    expect(await screen.findByText("Where a category goes on your tax return")).toBeVisible();
    expect(screen.getByRole("link", { name: "More in Help" })).toHaveAttribute("href", "/help#words-tax-category");
  });

  test("without a tax classification, says so and links to Settings", async () => {
    const { fetch } = renderAt("/taxes/summary", { [`GET ${co}/business-profile`]: profile("unknown") });
    expect(await screen.findByText("No tax classification")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Settings → Your business/ })).toHaveAttribute("href", "/settings");
    expect(requestedUrls(fetch).some((u) => u.includes("/tax/summary"))).toBe(false);
  });
});

describe("Tax year picker", () => {
  test("defaults to last year until April 15, then this year", () => {
    expect(defaultTaxYear("2027-03-01", 2025)).toBe(2026);
    expect(defaultTaxYear("2027-04-15", 2025)).toBe(2026);
    expect(defaultTaxYear("2027-04-16", 2025)).toBe(2027);
    // Never before the books start.
    expect(defaultTaxYear("2025-02-01", 2025)).toBe(2025);
  });

  test("opens on the previous year on 2027-03-01 and on the current year on 2027-04-16", async () => {
    const early = renderAt("/taxes/summary", {}, "2027-03-01");
    expect(await screen.findByRole("combobox", { name: "Tax year" })).toHaveValue("2026");
    const options = () => within(screen.getByRole("combobox", { name: "Tax year" })).getAllByRole("option");
    await waitFor(() => expect(options().map((o) => o.textContent)).toEqual(["2027", "2026", "2025"]));
    await waitFor(() => expect(requestedUrls(early.fetch)).toContain(`${co}/tax/summary?year=2026&form=schedule_c`));
    early.router.dispose();
    document.body.innerHTML = "";
    const late = renderAt("/taxes/summary", {}, "2027-04-16");
    expect(await screen.findByRole("combobox", { name: "Tax year" })).toHaveValue("2027");
    await waitFor(() => expect(requestedUrls(late.fetch)).toContain(`${co}/tax/summary?year=2027&form=schedule_c`));
  });
});

describe("Tax mapping", () => {
  test("shows the disclaimer verbatim, and the caveat for a fallback year", async () => {
    renderAt("/taxes/mapping", {
      [`GET ${co}/tax/mapping`]: { ...MAPPING, exact: false, basedOnYear: 2025, caveat: CAVEAT },
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Tax mapping" })).toBeInTheDocument();
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent(DISCLAIMER);
    expect(note).toHaveTextContent(CAVEAT);
  });

  test("lists each ledger with its activity, its line (grouped by section) and where the line came from", async () => {
    renderAt("/taxes/mapping");
    const select = await screen.findByRole("combobox", { name: "Tax line for 55500 Meals" });
    const row = select.closest("tr");
    if (!row) throw new Error("No row");
    expect(row).toHaveTextContent("400.00");
    expect(row).toHaveTextContent("Suggested");
    await waitFor(() => expect(within(select).getByRole("group", { name: "Deductions" })).toBeInTheDocument());
    expect(select).toHaveValue("sc.meals");
  });

  test("Every year is one request with taxYear null (the server clears the years' own choices); This year only sends the year", async () => {
    const user = userEvent.setup();
    const { calls } = renderAt("/taxes/mapping");
    const select = await screen.findByRole("combobox", { name: "Tax line for 55500 Meals" });
    await waitFor(() => expect(within(select).getByRole("option", { name: /27b/ })).toBeInTheDocument());
    await user.selectOptions(select, "sc.otherExpenses");
    await user.click(screen.getByRole("radio", { name: "Every year" }));
    await user.click(screen.getByRole("button", { name: "Save line for 55500 Meals" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
      { ledgerId: "L-meals", form: "schedule_c", taxYear: null, lineKey: "sc.otherExpenses" },
    ]);
    await waitFor(() => expect(select).toHaveFocus());

    await user.selectOptions(select, "sc.otherExpenses");
    expect(screen.getByRole("radio", { name: "This year only (2026)" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save line for 55500 Meals" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({
      ledgerId: "L-meals",
      form: "schedule_c",
      taxYear: 2026,
      lineKey: "sc.otherExpenses",
    });
  });

  test("a failed load of the form's lines says why, with Try again; then every line can be chosen", async () => {
    const user = userEvent.setup();
    let fail = true;
    renderAt("/taxes/mapping", {
      [`GET ${co}/tax/catalog`]: () => (fail ? apiError(500, "INTERNAL_ERROR", "Database unavailable") : CATALOG),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the form's lines: Database unavailable");
    const select = await screen.findByRole("combobox", { name: "Tax line for 55500 Meals" });
    expect(within(select).getAllByRole("option")).toHaveLength(1);
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(select).getByRole("option", { name: /27b/ })).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  test("a failed tax-mapping load offers Try again and refetches", async () => {
    const user = userEvent.setup();
    let fail = true;
    renderAt("/taxes/mapping", {
      [`GET ${co}/tax/mapping`]: () => (fail ? apiError(500, "INTERNAL_ERROR", "Database unavailable") : MAPPING),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the tax mapping: Database unavailable");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("combobox", { name: "Tax line for 55500 Meals" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  test("Cancel drops the change without a request", async () => {
    const user = userEvent.setup();
    const { calls } = renderAt("/taxes/mapping");
    const select = await screen.findByRole("combobox", { name: "Tax line for 55500 Meals" });
    await waitFor(() => expect(within(select).getByRole("option", { name: /27b/ })).toBeInTheDocument());
    await user.selectOptions(select, "sc.otherExpenses");
    await user.click(screen.getByRole("button", { name: "Cancel change for 55500 Meals" }));
    expect(select).toHaveValue("sc.meals");
    expect(select).toHaveFocus();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});

describe("Taxes nav", () => {
  test("has Tax summary, Tax categories, 1099 contractors and Send to your accountant, each with its screen", async () => {
    renderAt("/taxes/summary");
    const tabs = await screen.findByRole("navigation", { name: "Main" });
    const taxes = within(tabs).getByRole("link", { name: "Taxes" });
    expect(taxes).toHaveAttribute("aria-current", "page");
    expect(taxes.getAttribute("href")).toMatch(/^\/taxes\/tax-money(\?|$)/);
    const nav = screen.getByRole("navigation", { name: "In this section" });
    expect(within(nav).getByRole("link", { name: "Tax summary" })).toHaveAttribute("href", "/taxes/summary");
    expect(within(nav).getByRole("link", { name: "1099 contractors" })).toHaveAttribute("href", "/taxes/contractors");
    expect(within(nav).getByRole("link", { name: "Send to your accountant" })).toHaveAttribute(
      "href",
      "/taxes/year-end",
    );
    expect(within(nav).getByRole("link", { name: "Tax categories" })).toHaveAttribute("href", "/taxes/mapping");
  });
});
