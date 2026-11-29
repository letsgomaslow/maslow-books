import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { DataGrid, formatCents, type GridColumn } from "../src/index";
import { stubLayout } from "./helpers";

interface Row {
  id: string;
  name: string;
  amountCents: string;
}

const ROWS: Row[] = Array.from({ length: 1000 }, (_, i) => ({
  id: `r${i}`,
  name: `Row ${String(i).padStart(4, "0")}`,
  amountCents: String(i * 100 - 50_000),
}));

const COLUMNS: GridColumn<Row>[] = [
  { id: "name", header: "Name", cell: (r) => r.name, sortValue: (r) => r.name },
  { id: "amount", header: "Amount", align: "end", cell: (r) => formatCents(r.amountCents) },
];

// jsdom has no layout: a 720px-tall scroll container holding 1,001 owner rows of 44px (header included).
let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1000, scrollHeight: 44 * 1001 });
});
afterAll(() => restoreLayout());

const bodyRows = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole("row")
    .filter((r) => r.closest("tbody"));

describe("DataGrid", () => {
  test("renders only the visible window of 1,000 rows and moves focus with the arrow keys", async () => {
    const onActivate = vi.fn();
    render(
      <DataGrid
        ariaLabel="Test rows"
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(r) => r.id}
        height={720}
        onActivate={onActivate}
      />,
    );
    const grid = screen.getByRole("grid", { name: "Test rows" });
    expect(grid).toHaveAttribute("aria-rowcount", "1001");
    const rendered = bodyRows(grid);
    expect(rendered.length).toBeGreaterThanOrEqual(10);
    expect(rendered.length).toBeLessThanOrEqual(60);

    const first = rendered[0] as HTMLElement;
    expect(first).toHaveAttribute("aria-rowindex", "2");
    await userEvent.click(within(first).getByText("Row 0000"));
    expect(first).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("aria-rowindex", "3");
    await userEvent.keyboard("{ArrowDown}{ArrowUp}");
    expect(document.activeElement).toHaveAttribute("aria-rowindex", "3");
    await userEvent.keyboard("{End}");
    await waitFor(() => expect(document.activeElement).toHaveAttribute("aria-rowindex", "1001"));
    await userEvent.keyboard("{Home}{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("aria-rowindex", "3");
    await userEvent.keyboard("{Enter}");
    expect(onActivate).toHaveBeenCalledWith(ROWS[1]);
  });

  test("stays in the Tab order after the focused row scrolls out of view", async () => {
    render(<DataGrid ariaLabel="Scrolled" rows={ROWS} columns={COLUMNS} getRowId={(r) => r.id} height={720} />);
    const grid = screen.getByRole("grid", { name: "Scrolled" });
    const scroller = grid.parentElement as HTMLElement;
    act(() => {
      scroller.scrollTop = 44 * 500;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() => expect(bodyRows(grid)[0]).not.toHaveAttribute("aria-rowindex", "2"));
    const tabbable = bodyRows(grid).filter((r) => r.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
  });

  test("right-aligns numeric columns and sorts from the header", async () => {
    render(
      <DataGrid ariaLabel="Sortable" rows={ROWS.slice(0, 5)} columns={COLUMNS} getRowId={(r) => r.id} height={720} />,
    );
    const amountHeader = screen.getByRole("columnheader", { name: "Amount" });
    expect(amountHeader).toHaveClass("mb-num");
    const nameHeader = screen.getByRole("columnheader", { name: /Name/ });
    expect(nameHeader).toHaveAttribute("aria-sort", "none");
    await userEvent.click(within(nameHeader).getByRole("button"));
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    await userEvent.click(within(nameHeader).getByRole("button"));
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(bodyRows(screen.getByRole("grid"))[0]).toHaveTextContent("Row 0004");
  });

  test("selects rows with labelled checkboxes and Space", async () => {
    const onSelectionChange = vi.fn();
    render(
      <DataGrid
        ariaLabel="Selectable"
        rows={ROWS.slice(0, 3)}
        columns={COLUMNS}
        getRowId={(r) => r.id}
        height={720}
        rowLabel={(r) => r.name}
        selectable
        onSelectionChange={onSelectionChange}
      />,
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Row 0001" }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(["r1"]);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(["r0", "r1", "r2"]);
  });

  test("shows the empty state when there are no rows", () => {
    render(
      <DataGrid
        ariaLabel="Empty"
        rows={[]}
        columns={COLUMNS}
        getRowId={(r: Row) => r.id}
        height={720}
        empty="No transactions"
      />,
    );
    expect(screen.getByText("No transactions")).toBeInTheDocument();
  });

  test("DataGrid owner rows are 44px and dense rows 36px", () => {
    const css = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");
    const rule = (selector: string) => new RegExp(`\\n\\${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule(".mb-grid--owner")).toMatch(/--mb-grid-row:\s*var\(--coach-row\)/);
    expect(rule(".mb-grid--dense")).toMatch(/--mb-grid-row:\s*var\(--coach-row-dense\)/);
    expect(rule(".mb-grid__header")).toMatch(/height:\s*var\(--mb-grid-row\)/);

    const rowHeights = (density?: "owner" | "dense") => {
      const { unmount } = render(
        <DataGrid
          ariaLabel={`Density ${density ?? "default"}`}
          rows={ROWS.slice(0, 3)}
          columns={COLUMNS}
          getRowId={(r) => r.id}
          height={720}
          density={density}
        />,
      );
      const grid = screen.getByRole("grid");
      const scroller = grid.parentElement as HTMLElement;
      const heights = bodyRows(grid).map((r) => r.style.height);
      const classes = scroller.className;
      unmount();
      return { heights, classes };
    };
    expect(rowHeights()).toEqual({ heights: ["44px", "44px", "44px"], classes: "mb-grid mb-grid--owner" });
    expect(rowHeights("dense")).toEqual({ heights: ["36px", "36px", "36px"], classes: "mb-grid mb-grid--dense" });
  });
});
