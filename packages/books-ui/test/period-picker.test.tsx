import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, test } from "vitest";
import { PageHeader, PeriodPicker } from "../src/index";
import { defaultRoutes, LocationProbe, renderInShell } from "./helpers";

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <PeriodPicker booksStartDate="2025-01-15" today="2026-11-21" />
      <LocationProbe />
    </MemoryRouter>,
  );

describe("PeriodPicker", () => {
  test("shows one month per button from books start to the current month", () => {
    renderAt("/reports/balance-sheet?from=2026-03-01&to=2026-03-31");
    const months = screen.getAllByRole("button", { name: /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/ });
    expect(months).toHaveLength(23);
    expect(months[0]).toHaveAccessibleName("Jan 2025");
    expect(months.at(-1)).toHaveAccessibleName("Nov 2026");
    expect(screen.getByRole("button", { name: "Mar 2026" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Apr 2026" })).toHaveAttribute("aria-pressed", "false");
  });

  test("presets and month clicks write from/to into the URL", async () => {
    renderAt("/transactions?tab=bank");
    const location = screen.getByTestId("location");
    await userEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(location).toHaveTextContent("/transactions?tab=bank&from=2026-11-01&to=2026-11-30");
    await userEvent.click(screen.getByRole("button", { name: "Last month" }));
    expect(location).toHaveTextContent("from=2026-10-01&to=2026-10-31");
    await userEvent.click(screen.getByRole("button", { name: "This year" }));
    expect(location).toHaveTextContent("from=2026-01-01&to=2026-12-31");
    await userEvent.click(screen.getByRole("button", { name: "Feb 2025" }));
    expect(location).toHaveTextContent("from=2025-02-01&to=2025-02-28");
  });

  test("Custom applies a typed range", async () => {
    renderAt("/");
    await userEvent.click(screen.getByRole("button", { name: "Custom" }));
    const from = screen.getByLabelText("From");
    const to = screen.getByLabelText("To");
    await userEvent.clear(from);
    await userEvent.type(from, "2025-04-10");
    await userEvent.clear(to);
    await userEvent.type(to, "2025-06-20");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/?from=2025-04-10&to=2025-06-20");
    expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
  });

  test("in the app it sits in the page under the title, after the pills, not in the header", async () => {
    renderInShell("/reports/cash-flow?from=2026-03-01&to=2026-03-31", defaultRoutes(), [
      { path: "reports/cash-flow", element: <PageHeader title="Cash flow" /> },
    ]);
    const title = await screen.findByRole("heading", { level: 1, name: "Cash flow" });
    const period = await screen.findByRole("group", { name: "Period" });
    const pills = screen.getByRole("navigation", { name: "In this section" });
    expect(within(screen.getByRole("banner")).queryByRole("group", { name: "Period" })).toBeNull();
    expect(title.compareDocumentPosition(pills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pills.compareDocumentPosition(period) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mar 2026" })).toHaveAttribute("aria-pressed", "true");
  });
});
