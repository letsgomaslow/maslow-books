import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppShell, PageHeader, PeriodPicker } from "../src/index";
import { defaultRoutes, mockFetch, stubPhone, TestProviders } from "./helpers";

// jsdom does no layout: give each link of a strip a 100px slot (its index in the strip) so the marker has a place.
const SLOT = 100;
const WIDTH = 80;
const slotOf = (el: HTMLElement): number => {
  // A month's button sits in its own cell: the cell's place in the strip is the button's.
  const placed = el.closest(".mb-timeline__cell") ?? el;
  return Array.from(placed.parentElement?.children ?? []).indexOf(placed);
};

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches("a, button") ? slotOf(this) * SLOT : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches("a, button") ? WIDTH : 0;
    },
  });
});

afterEach(() => {
  // The properties are inherited from jsdom's prototype chain: deleting ours restores them.
  Reflect.deleteProperty(HTMLElement.prototype, "offsetLeft");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  return render(
    <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath={path}>
      <AppShell>
        <PageHeader title="Page" />
      </AppShell>
    </TestProviders>,
  );
}

const mainNav = () => screen.getByRole("navigation", { name: "Main" });
const marker = (nav: HTMLElement) => nav.querySelector<HTMLElement>(".mb-marker");

describe("the sliding marker (spec §6 #8)", () => {
  test("the marker sits under the current tab and moves when the tab changes", async () => {
    renderAt("/");
    const nav = mainNav();
    expect(marker(nav)).toHaveStyle({ transform: "translateX(0px)", width: `${WIDTH}px` });
    expect(nav).toHaveAttribute("data-sliding");

    await userEvent.click(within(nav).getByRole("link", { name: "Money" }));
    expect(marker(nav)).toHaveStyle({ transform: `translateX(${2 * SLOT}px)`, width: `${WIDTH}px` });
    await userEvent.click(within(nav).getByRole("link", { name: "Questions" }));
    expect(marker(nav)).toHaveStyle({ transform: `translateX(${SLOT}px)` });
    expect(nav.querySelectorAll(".mb-marker")).toHaveLength(1);
  });

  test("aria-current stays on the tab, the marker is hidden from screen readers", async () => {
    renderAt("/money");
    const nav = mainNav();
    expect(within(nav).getByRole("link", { name: "Money" })).toHaveAttribute("aria-current", "page");
    expect(marker(nav)).toHaveAttribute("aria-hidden", "true");
    expect(marker(nav)?.textContent).toBe("");
    await userEvent.click(within(nav).getByRole("link", { name: "Taxes" }));
    expect(within(nav).getByRole("link", { name: "Taxes" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Money" })).not.toHaveAttribute("aria-current");
  });

  test("the phone's bottom bar has the marker too", async () => {
    stubPhone(true);
    renderAt("/taxes");
    const nav = mainNav();
    expect(nav).toHaveClass("mb-bottom-tabs");
    expect(marker(nav)).toHaveStyle({ transform: `translateX(${3 * SLOT}px)` });
  });

  test("the area's pills carry a marker that follows the current pill", async () => {
    renderAt("/money");
    const pills = screen.getByRole("navigation", { name: "In this section" });
    expect(marker(pills)).toHaveStyle({ transform: "translateX(0px)" });
    await userEvent.click(within(pills).getByRole("link", { name: "Transactions" }));
    expect(marker(pills)).toHaveStyle({ transform: `translateX(${SLOT}px)` });
    expect(within(pills).getByRole("link", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
  });

  test("with nothing to measure there is no marker, and the tab keeps its own mark", () => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
    renderAt("/");
    const nav = mainNav();
    expect(marker(nav)).toBeNull();
    expect(nav).not.toHaveAttribute("data-sliding");
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });
});

describe("the period picker's markers", () => {
  const picker = () =>
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/?from=2026-03-01&to=2026-03-31">
        <PeriodPicker booksStartDate="2026-01-01" today="2026-05-15" />
      </TestProviders>,
    );

  test("the selected month's marker moves to the month that is clicked", async () => {
    picker();
    const months = screen.getByRole("group", { name: "Months" });
    // The strip's first child is its legend, so January is slot 1 and March slot 3.
    expect(marker(months)).toHaveStyle({ transform: `translateX(${3 * SLOT}px)`, width: `${WIDTH}px` });
    await userEvent.click(within(months).getByRole("button", { name: "Apr 2026" }));
    expect(within(months).getByRole("button", { name: "Apr 2026" })).toHaveAttribute("aria-pressed", "true");
    expect(marker(months)).toHaveStyle({ transform: `translateX(${4 * SLOT}px)` });
    expect(marker(months)).toHaveAttribute("aria-hidden", "true");
  });

  test("a preset's marker moves to the preset that is chosen", async () => {
    picker();
    const presets = screen.getByRole("group", { name: "Period" });
    expect(marker(presets)).toBeNull(); // March is a month, not a preset: nothing to mark
    await userEvent.click(within(presets).getByRole("button", { name: "This year" }));
    expect(marker(presets)).toHaveStyle({ transform: `translateX(${3 * SLOT}px)` }); // legend, This month, Last month
    await userEvent.click(within(presets).getByRole("button", { name: "This month" }));
    expect(marker(presets)).toHaveStyle({ transform: `translateX(${SLOT}px)` });
    expect(marker(presets)).toHaveAttribute("aria-hidden", "true");
    expect(within(presets).getByRole("button", { name: "This month" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the marker's styles", () => {
  const css = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.\\[\]="():>-]/g, "\\$&");
    return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  };

  test("it glides over the sheet duration on the Coach curve, transform and width only", () => {
    const base = rule(".mb-marker");
    expect(base).toMatch(/transform var\(--coach-dur-sheet\) var\(--coach-curve\)/);
    expect(base).toMatch(/width var\(--coach-dur-sheet\) var\(--coach-curve\)/);
    expect(base).toContain("pointer-events: none");
  });

  test("with the marker drawing the mark, the current item keeps weight and aria-current (not colour alone)", () => {
    expect(rule('.mb-tabs[data-sliding] .mb-tabs__link[aria-current="page"]')).not.toMatch(/font-weight/);
    expect(rule('.mb-tabs__link[aria-current="page"]')).toMatch(/font-weight:\s*800/);
    expect(rule('.mb-bottom-tabs__link[aria-current="page"]')).toMatch(/font-weight:\s*800/);
    expect(rule(".mb-tabs__marker")).toMatch(/inset 0 -3px 0 var\(--coach-teal\)/);
    expect(rule(".mb-bottom-tabs__marker")).toMatch(/inset 0 3px 0 var\(--coach-teal\)/);
  });

  test("a scroller holds its marker, so the marker scrolls with the pills and the months", () => {
    for (const scroller of [".mb-pills", ".mb-timeline"]) {
      expect(rule(scroller)).toMatch(/position:\s*relative/);
      expect(rule(scroller)).toMatch(/overflow-x:\s*auto/);
    }
  });

  test("the 44px touch-target block is still the last block of the stylesheet", () => {
    const last = css.lastIndexOf("@media (max-width: 799px)");
    expect(css.slice(last)).toContain(".mb-timeline__month");
    expect(css.slice(last)).toMatch(/min-height:\s*44px/);
    expect(css.slice(last).match(/@media/g)).toHaveLength(1);
  });
});
