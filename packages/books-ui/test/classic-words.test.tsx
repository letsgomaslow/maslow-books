import { render, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  DataGrid,
  FigureTile,
  Fold,
  type GridColumn,
  PageHeader,
  type ProfitAndLoss,
  ReportScreen,
  STYLE_STORAGE_KEY,
} from "../src/index";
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

  test("Classic: the heading and the report switch use the accounting names", async () => {
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-01-01&to=2026-01-31", routes(), screens);
    const h1 = await screen.findByRole("heading", { level: 1, name: "Profit & loss" });
    expect(h1.nextElementSibling).toHaveTextContent(/^What you earned and spent$/);
    expect(switchLinks()).toEqual(["Profit & loss", "Balance sheet", "Cash flow"]);
  });

  test("Coach: the heading and the report switch keep the plain names", async () => {
    renderInShell("/reports/profit-and-loss?from=2026-01-01&to=2026-01-31", routes(), screens);
    await screen.findByRole("heading", { level: 1, name: "What you earned and spent" });
    expect(switchLinks()).toEqual([
      "What you earned and spent",
      "What you own and owe",
      "Where cash came from and went",
    ]);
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
