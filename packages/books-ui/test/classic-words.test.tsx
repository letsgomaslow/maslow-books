import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  AccountsScreen,
  ChartOfAccountsScreen,
  DataGrid,
  FigureTile,
  Fold,
  type GridColumn,
  ImportChooser,
  LockMonthScreen,
  PageHeader,
  type ProfitAndLoss,
  QuestionsScreen,
  ReconciliationScreen,
  ReportScreen,
  STYLE_STORAGE_KEY,
  TasksScreen,
  TaxMappingScreen,
  YearEndScreen,
} from "../src/index";
import type { ReportModel } from "../src/screens/reports/model";
import { ReportTable } from "../src/screens/reports/ReportTable";
import { defaultRoutes, renderInShell, stubLayout, WORKING } from "./helpers";

const classic = () => localStorage.setItem(STYLE_STORAGE_KEY, "classic");

const STYLES = [
  ["Coach", () => {}],
  ["Classic", classic],
] as const;

describe("PageHeader: the accounting name first in Classic (R4)", () => {
  test("Coach leads with the plain title and puts the accounting name under it", () => {
    const { container } = render(<PageHeader title="What you earned and spent" term="Profit & loss" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent(/^What you earned and spent$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^Profit & loss$/);
    expect(document.title.startsWith("What you earned and spent")).toBe(true);
  });

  test("Classic leads with the accounting name and puts the plain title under it", () => {
    classic();
    const { container } = render(<PageHeader title="What you earned and spent" term="Profit & loss" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent(/^Profit & loss$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^What you earned and spent$/);
    expect(document.title.startsWith("Profit & loss")).toBe(true);
  });

  test("without a term the header is the same in both styles", () => {
    const html = STYLES.map(([, set]) => {
      localStorage.clear();
      set();
      const { container, unmount } = render(<PageHeader title="Transactions" subtitle="Every line." />);
      const out = container.innerHTML;
      expect(document.title.startsWith("Transactions")).toBe(true);
      unmount();
      return out;
    });
    expect(html[0]).toBe(html[1]);
    expect(html[0]).not.toContain("mb-term");
  });
});

describe("PageHeader: a Classic-only accounting name (classicTitle)", () => {
  test("Coach ignores it: the same header as without it", () => {
    const plain = render(<PageHeader title="Categories" />).container.innerHTML;
    cleanup();
    const { container } = render(<PageHeader title="Categories" classicTitle="Chart of accounts" />);
    expect(container.innerHTML).toBe(plain);
    expect(document.title.startsWith("Categories")).toBe(true);
  });

  test("Classic leads with it and puts the plain title under it", () => {
    classic();
    const { container } = render(<PageHeader title="Categories" classicTitle="Chart of accounts" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Chart of accounts$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^Categories$/);
    expect(document.title.startsWith("Chart of accounts")).toBe(true);
  });

  test("a Coach term wins over it in both styles", () => {
    classic();
    render(<PageHeader title="What you earned and spent" term="Profit & loss" classicTitle="Income statement" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Profit & loss$/);
  });
});

describe("Classic: the sidebar link's name heads the page it opens (R4, D3)", () => {
  /** `plain`: Coach's h1, shown under the Classic h1; none where Coach's h1 is already the sidebar's word. */
  const PAGES: { path: string; element: ReactElement; h1: string; plain?: string }[] = [
    { path: "chart-of-accounts", element: <ChartOfAccountsScreen />, h1: "Chart of accounts", plain: "Categories" },
    { path: "taxes/mapping", element: <TaxMappingScreen />, h1: "Tax mapping" },
    { path: "import", element: <ImportChooser />, h1: "Import" },
    {
      path: "reconciliation",
      element: <ReconciliationScreen />,
      h1: "Reconciliation",
      plain: "Check against the bank",
    },
    { path: "accounts", element: <AccountsScreen />, h1: "Accounts", plain: "Bank & card accounts" },
    { path: "cleanup-tasks", element: <TasksScreen />, h1: "Cleanup tasks", plain: "To fix" },
    { path: "taxes/year-end", element: <YearEndScreen />, h1: "Year end", plain: "Send to your accountant" },
    { path: "questions", element: <QuestionsScreen />, h1: "To review", plain: "Questions" },
  ];

  const currentLink = () =>
    within(screen.getByRole("navigation", { name: "Books" }))
      .getAllByRole("link")
      .find((a) => a.getAttribute("aria-current") === "page");

  test.each(PAGES)("/$path: the h1 is the current sidebar link's name", async (page) => {
    classic();
    renderInShell(`/${page.path}`, defaultRoutes(), [{ path: page.path, element: page.element }]);
    const h1 = await screen.findByRole("heading", { level: 1, name: page.h1 });
    const term = h1.closest(".mb-page-header")?.querySelector(".mb-term") ?? null;
    if (page.plain) expect(term).toHaveTextContent(new RegExp(`^${page.plain}$`));
    else expect(term).toBeNull();
    expect(currentLink()?.textContent).toBe(page.h1);
  });

  test.each(PAGES)("/$path: Coach keeps its plain h1 with no term", async (page) => {
    renderInShell(`/${page.path}`, defaultRoutes(), [{ path: page.path, element: page.element }]);
    const h1 = await screen.findByRole("heading", { level: 1, name: page.plain ?? page.h1 });
    expect(h1.closest(".mb-page-header")?.querySelector(".mb-term")).toBeNull();
  });

  test("/month-end/lock has no line of its own: it heads as Lock a month and lights To review", async () => {
    classic();
    renderInShell("/month-end/lock", defaultRoutes(), [{ path: "month-end/lock", element: <LockMonthScreen /> }]);
    const h1 = await screen.findByRole("heading", { level: 1, name: "Lock a month" });
    expect(h1.nextElementSibling).toHaveTextContent(/^Wrap up /);
    expect(currentLink()?.getAttribute("href")).toBe("/questions");
  });
});

describe("FigureTile and Fold swap the same way (R4)", () => {
  test("FigureTile: Coach shows the label then the term under the figure", () => {
    const { container } = render(<FigureTile label="Money in" term="Revenue" value="$10.00" />);
    expect(container.querySelector(".mb-figure__label")).toHaveTextContent(/^Money in$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^Revenue$/);
  });

  test("FigureTile: Classic shows the term then the label under the figure", () => {
    classic();
    const { container } = render(
      <FigureTile label="Money in" term="Revenue" value="$10.00" help={<span data-testid="help">?</span>} />,
    );
    const label = container.querySelector(".mb-figure__label") as HTMLElement;
    expect(label).toHaveTextContent(/^Revenue\?$/);
    expect(within(label).getByTestId("help")).toBeInTheDocument();
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^Money in$/);
  });

  test("FigureTile without a term is the same in both styles", () => {
    const html = STYLES.map(([, set]) => {
      localStorage.clear();
      set();
      const { container, unmount } = render(<FigureTile label="Money in" value="$10.00" />);
      const out = container.innerHTML;
      unmount();
      return out;
    });
    expect(html[0]).toBe(html[1]);
  });

  test("Fold: Coach shows the title then the term", () => {
    const { container } = render(
      <Fold title="What you owe" term="Liabilities">
        body
      </Fold>,
    );
    expect(container.querySelector(".mb-fold__title")).toHaveTextContent(/^What you owe$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^Liabilities$/);
  });

  test("Fold: Classic shows the term then the title", () => {
    classic();
    const { container } = render(
      <Fold title="What you owe" term="Liabilities">
        body
      </Fold>,
    );
    expect(container.querySelector(".mb-fold__title")).toHaveTextContent(/^Liabilities$/);
    expect(container.querySelector(".mb-term")).toHaveTextContent(/^What you owe$/);
  });
});

describe("ReportScreen in Classic (R4)", () => {
  const co = `/api/companies/${WORKING.id}`;
  const EMPTY_PNL: ProfitAndLoss = {
    columns: [{ label: "2026-01", startDate: "2026-01-01", endDate: "2026-01-31", isPartial: false }],
    rows: [],
  };
  const routes = () => ({
    ...defaultRoutes(),
    [`GET ${co}/ledgers`]: [],
    [`GET ${co}/reports/profit-and-loss`]: EMPTY_PNL,
  });
  const screens = [
    { path: "reports/balance-sheet", element: <ReportScreen kind="balance-sheet" /> },
    { path: "reports/profit-and-loss", element: <ReportScreen kind="profit-and-loss" /> },
    { path: "reports/cash-flow", element: <ReportScreen kind="cash-flow" /> },
  ];
  const switchLinks = () =>
    within(screen.getByRole("navigation", { name: "Reports" }))
      .getAllByRole("link")
      .map((a) => a.textContent);

  test("Classic: the heading uses the accounting name, and there is no report switch (the sidebar lists them, D3)", async () => {
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-01-01&to=2026-01-31", routes(), screens);
    const h1 = await screen.findByRole("heading", { level: 1, name: "Profit & loss" });
    expect(h1.nextElementSibling).toHaveTextContent(/^What you earned and spent$/);
    expect(document.querySelector(".mb-report-switch")).toBeNull();
    expect(await screen.findByRole("columnheader", { name: "Account" })).toBeInTheDocument();
  });

  test("Coach: the heading and the report switch keep the plain names", async () => {
    renderInShell("/reports/profit-and-loss?from=2026-01-01&to=2026-01-31", routes(), screens);
    await screen.findByRole("heading", { level: 1, name: "What you earned and spent" });
    expect(switchLinks()).toEqual([
      "What you earned and spent",
      "What you own and owe",
      "Where cash came from and went",
    ]);
    expect(await screen.findByRole("columnheader", { name: "Category" })).toBeInTheDocument();
  });
});

describe("ReportTable: the report's own row names in Classic (D3)", () => {
  const MODEL: ReportModel = {
    columns: [{ key: "c1", label: "Jan 2026", startDate: "2026-01-01", endDate: "2026-01-31" }],
    rows: [
      {
        key: "/a",
        name: "Asset",
        heading: "What you own (assets)",
        kind: "summary",
        values: ["0"],
        drill: null,
        children: [],
      },
      {
        key: "/l",
        name: "Liability",
        heading: "Money you owe (liabilities)",
        help: "money-you-owe",
        kind: "summary",
        values: ["0"],
        drill: null,
        children: [],
      },
      {
        key: "/k",
        name: "Net Income",
        heading: "Kept",
        term: "Net Income",
        kept: true,
        kind: "computed",
        values: ["0"],
        drill: null,
        children: [],
      },
    ],
  };
  const names = () => screen.getAllByRole("rowheader").map((th) => th.textContent);
  const table = () => (
    <ReportTable label="Balance sheet" model={MODEL} collapsed={new Set()} onToggle={() => {}} onDrill={() => {}} />
  );

  test("Classic: Account over the names, with no plain heading, term or ?", () => {
    classic();
    render(table());
    expect(screen.getByRole("columnheader", { name: "Account" })).toBeInTheDocument();
    expect(names()).toEqual(["Asset", "Liability", "Net Income"]);
  });

  test("Coach: Category over the plain headings, the term and the ?", () => {
    render(table());
    expect(screen.getByRole("columnheader", { name: "Category" })).toBeInTheDocument();
    expect(names()[0]).toBe("What you own (assets)");
    expect(names()[1]).toMatch(/^Money you owe \(liabilities\)/);
    expect(names()[2]).toBe("KeptNet Income");
  });
});

describe("DataGrid: dense rows in Classic (R5)", () => {
  interface Row {
    id: string;
    name: string;
  }
  const ROWS: Row[] = [
    { id: "a", name: "Alpha" },
    { id: "b", name: "Beta" },
  ];
  const COLUMNS: GridColumn<Row>[] = [{ id: "name", header: "Name", cell: (r) => r.name }];

  let restoreLayout: () => void = () => {};
  beforeAll(() => {
    restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1000, scrollHeight: 44 * 3 });
  });
  afterAll(() => restoreLayout());

  const gridRoot = (density?: "owner" | "dense") => {
    const { container } = render(
      <DataGrid ariaLabel="Rows" rows={ROWS} columns={COLUMNS} getRowId={(r) => r.id} height={720} density={density} />,
    );
    return container.querySelector(".mb-grid") as HTMLElement;
  };

  test("Coach defaults to owner rows", () => {
    const root = gridRoot();
    expect(root).toHaveClass("mb-grid--owner");
    expect(root).not.toHaveClass("mb-grid--dense");
  });

  test("Classic defaults to dense rows", () => {
    classic();
    const root = gridRoot();
    expect(root).toHaveClass("mb-grid--dense");
    expect(root).not.toHaveClass("mb-grid--owner");
  });

  test("an explicit density wins in Classic", () => {
    classic();
    expect(gridRoot("owner")).toHaveClass("mb-grid--owner");
  });

  test("an explicit density wins in Coach", () => {
    expect(gridRoot("dense")).toHaveClass("mb-grid--dense");
  });
});
