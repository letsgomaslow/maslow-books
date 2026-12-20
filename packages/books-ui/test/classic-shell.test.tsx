import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import { Dialog, PageHeader, SidePanel, STYLE_STORAGE_KEY } from "../src/index";
import { defaultRoutes, NOT_CONNECTED, renderInShell, stubPhone, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" } as const;
const SYNC_STATUS = {
  lastRun: null,
  lastOkAt: null,
  nextRunAfter: null,
  accounts: [],
  pendingReviewBatches: 0,
  reviewBatches: [],
  lastInvoiceSync: null,
  running: null,
  lastCategorize: null,
};

/** Every page the tests open, each a plain heading in a PageHeader (so the pills and the period picker can show). */
const SCREENS: RouteObject[] = [
  { index: true, element: <PageHeader title="Home page" /> },
  ...[
    "transactions",
    "transactions/mercury-comparison",
    "reports/profit-and-loss",
    "reports/general-ledger",
    "settings",
    "help",
    "onboarding",
    "chart-of-accounts",
  ].map((path) => ({ path, element: <PageHeader title={`Page ${path}`} /> })),
];

const classic = () => localStorage.setItem(STYLE_STORAGE_KEY, "classic");
const books = () => screen.getByRole("navigation", { name: "Books" });
const banner = () => screen.getByRole("banner");
const link = (name: string | RegExp) => within(books()).getByRole("link", { name });
const current = () =>
  within(books())
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent);

/** Conditions on: a Mercury token (Mercury comparison, Invoices) with nothing waiting. */
const connectedRoutes = (): Record<string, unknown> => ({
  ...defaultRoutes(),
  [`GET ${co}/mercury/connection`]: CONNECTED,
  [`GET ${co}/mercury/sync/status`]: SYNC_STATUS,
  [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: null },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Coach (the default)", () => {
  test("shows the Main tabs and a Classic view button, and no Books sidebar", async () => {
    renderInShell("/", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("heading", { level: 1, name: "Home page" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(within(banner()).getByRole("button", { name: "Classic view" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull();
    expect(document.querySelector(".mb-app--classic")).toBeNull();
  });

  test("Classic view switches to the sidebar and stores the choice", async () => {
    renderInShell("/", defaultRoutes(), SCREENS);
    await userEvent.click(await within(banner()).findByRole("button", { name: "Classic view" }));
    expect(await screen.findByRole("navigation", { name: "Books" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic");
  });

  test("switching style keeps the open page mounted, with what was typed", async () => {
    renderInShell("/", defaultRoutes(), [{ index: true, element: <input aria-label="Draft" /> }]);
    const draft = await screen.findByRole("textbox", { name: "Draft" });
    await userEvent.type(draft, "draft");
    const main = document.getElementById("main");
    await userEvent.click(within(banner()).getByRole("button", { name: "Classic view" }));
    await screen.findByRole("navigation", { name: "Books" });
    expect(document.getElementById("main")).toBe(main);
    expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft);
    expect(draft).toHaveValue("draft");
    await userEvent.click(screen.getByRole("button", { name: "Coach view" }));
    await screen.findByRole("navigation", { name: "Main" });
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("draft");
  });

  test("below 800px there is no Classic view button (phones switch in Settings › Look)", async () => {
    stubPhone();
    renderInShell("/", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
  });

  test("onboarding has no Classic view button", async () => {
    renderInShell("/onboarding", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("heading", { level: 1, name: "Page onboarding" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
  });

  test("the new words are plain", () => {
    expect(findRetiredWords("Classic view Coach view Open menu Menu")).toEqual([]);
  });
});

describe("Classic", () => {
  test("shows the Books sidebar with its groups and links, and no tabs or pills", async () => {
    classic();
    renderInShell("/transactions", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("heading", { level: 1, name: "Page transactions" })).toBeInTheDocument();
    const nav = books();
    for (const group of ["Reports", "Taxes"]) {
      expect(within(nav).getByText(group)).toBeInTheDocument();
      expect(within(nav).queryByRole("link", { name: group })).toBeNull();
    }
    expect(link("Transactions")).toHaveAttribute("aria-current", "page");
    expect(link("Reconciliation")).toHaveAttribute("href", "/reconciliation");
    expect(link("General ledger")).toHaveAttribute("href", "/reports/general-ledger");
    expect(link("Chart of accounts")).toHaveAttribute("href", "/chart-of-accounts");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "In this section" })).toBeNull();
    expect(document.querySelector(".mb-app.mb-app--classic")).not.toBeNull();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });

  test("keeps the period picker on Profit & loss, and links keep the period", async () => {
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-03-01&to=2026-03-31", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("button", { name: "This month" })).toBeInTheDocument();
    expect(link("Balance sheet")).toHaveAttribute("href", "/reports/balance-sheet?from=2026-03-01&to=2026-03-31");
  });

  test("only the open page's link is current", async () => {
    classic();
    renderInShell("/reports/general-ledger", defaultRoutes(), SCREENS);
    await screen.findByRole("heading", { level: 1, name: "Page reports/general-ledger" });
    expect(current()).toEqual(["General ledger"]);
    expect(link("Transactions")).not.toHaveAttribute("aria-current");
  });

  test("Mercury comparison doesn't light Transactions", async () => {
    classic();
    renderInShell("/transactions/mercury-comparison", connectedRoutes(), SCREENS);
    expect(await within(books()).findByRole("link", { name: "Mercury comparison" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(current()).toEqual(["Mercury comparison"]);
    expect(link("Transactions")).not.toHaveAttribute("aria-current");
  });

  test("Invoices and Mercury comparison hide until their conditions hold", async () => {
    classic();
    const { calls } = renderInShell("/", defaultRoutes(), SCREENS);
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/invoices`)).toBe(true));
    expect(within(books()).queryByRole("link", { name: "Invoices" })).toBeNull();
    expect(within(books()).queryByRole("link", { name: "Mercury comparison" })).toBeNull();
  });

  test("Invoices and Mercury comparison show with a Mercury token", async () => {
    classic();
    renderInShell("/", connectedRoutes(), SCREENS);
    expect(await within(books()).findByRole("link", { name: "Invoices" })).toHaveAttribute("href", "/invoices");
    expect(link("Mercury comparison")).toHaveAttribute("href", "/transactions/mercury-comparison");
  });

  test("Invoices shows once the business has an invoice", async () => {
    classic();
    renderInShell("/", { ...defaultRoutes(), [`GET ${co}/invoices`]: [{ id: "inv-1" }] }, SCREENS);
    expect(await within(books()).findByRole("link", { name: "Invoices" })).toBeInTheDocument();
    expect(within(books()).queryByRole("link", { name: "Mercury comparison" })).toBeNull();
  });

  test("To review carries the waiting count", async () => {
    classic();
    renderInShell(
      "/",
      { ...defaultRoutes(), [`GET ${co}/needs-you`]: { items: [], count: 3, syncedAt: null } },
      SCREENS,
    );
    const review = await within(books()).findByRole("link", { name: "To review, 3 waiting" });
    expect(review).toHaveAttribute("href", "/questions");
    expect(review).toHaveTextContent(/^To review3$/);
    expect(link("Receipts")).not.toHaveTextContent(/to match/);
  });

  test("Receipts carries the receipts to match, as on 2026-11-27", async () => {
    classic();
    renderInShell("/", { ...defaultRoutes(), [`GET ${co}/receipts`]: [{ id: "r-1" }, { id: "r-2" }] }, SCREENS);
    const receipts = await within(books()).findByRole("link", { name: "Receipts, 2 to match" });
    expect(receipts).toHaveAttribute("href", "/receipts");
    expect(receipts).toHaveTextContent(/^Receipts2 to match$/);
  });

  test("Help sits in the footer, then Coach view, which switches back and stores the choice", async () => {
    classic();
    renderInShell("/help", defaultRoutes(), SCREENS);
    const help = await screen.findByRole("link", { name: "Help", current: "page" });
    expect(help).toHaveAttribute("href", "/help");
    await userEvent.click(screen.getByRole("button", { name: "Coach view" }));
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull();
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("coach");
  });

  test("the top bar keeps the business switcher and ?", async () => {
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    expect(await within(banner()).findByRole("button", { name: "Businesses" })).toBeInTheDocument();
    expect(within(banner()).getByRole("link", { name: "Help" })).toHaveAttribute("href", "/help");
    expect(within(banner()).queryByRole("button", { name: "Classic view" })).toBeNull();
    expect(within(banner()).queryByRole("button", { name: "Open menu" })).toBeNull();
  });

  test("a ?style=classic link opens Classic and leaves the address clean", async () => {
    renderInShell("/settings?style=classic", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("navigation", { name: "Books" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/settings$/));
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic");
  });

  test("onboarding has no sidebar and no menu, and the top bar carries the full logo", async () => {
    classic();
    renderInShell("/onboarding", defaultRoutes(), SCREENS);
    expect(await screen.findByRole("heading", { level: 1, name: "Page onboarding" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(within(banner()).getByText("Maslow Books")).toBeInTheDocument();
    expect(banner().querySelector(".mb-brand .mb-logo__word")).not.toBeNull();
  });

  test("beside the sidebar the top bar has no second logo", async () => {
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    await screen.findByRole("navigation", { name: "Books" });
    expect(banner().querySelector(".mb-brand")).toBeNull();
    expect(document.querySelector(".mb-sidebar__brand")).not.toBeNull();
  });

  test("each group's list is named by its label", async () => {
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    const reports = await within(books()).findByRole("list", { name: "Reports" });
    expect(within(reports).getByRole("link", { name: "General ledger" })).toBeInTheDocument();
    const taxes = within(books()).getByRole("list", { name: "Taxes" });
    expect(within(taxes).getByRole("link", { name: "Year end" })).toBeInTheDocument();
  });

  test("the footer Help link has its icon, like the other top-level links", async () => {
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    await screen.findByRole("navigation", { name: "Books" });
    const footer = document.querySelector(".mb-sidebar__footer") as HTMLElement;
    const help = within(footer).getByRole("link", { name: "Help" });
    expect(help.querySelector(".mb-icon")).not.toBeNull();
  });
});

describe("Classic page header and period bar, like the 2026-11-27 original (F3)", () => {
  /** A report-like page: the accounting name with plain words under it, dates beside it, a button and a purpose line. */
  const HEADED: RouteObject[] = [
    {
      path: "reports/profit-and-loss",
      element: (
        <PageHeader
          title="What you earned and spent"
          term="Profit & loss"
          subtitle="Money in, money out."
          meta="Jan 1, 2026 – Dec 19, 2026"
          actions={<button type="button">Keyboard shortcuts</button>}
        />
      ),
    },
    {
      index: true,
      element: (
        <PageHeader title="Home page" meta="Dec 1, 2026 – Dec 19, 2026, compared with Nov 12, 2026 – Nov 30, 2026" />
      ),
    },
    { path: "settings", element: <PageHeader title="Page settings" /> },
  ];
  const NO_CLOSE = { ...WORKING, closeDate: null };
  const companies = (list: unknown[]) => ({ ...defaultRoutes(), "GET /api/companies": list });

  test("the h1, its dates and its buttons sit in the top bar, with the business on the right", async () => {
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-01-01&to=2026-12-19", defaultRoutes(), HEADED);
    const h1 = await within(banner()).findByRole("heading", { level: 1, name: "Profit & loss" });
    expect(h1.nextElementSibling).toHaveTextContent(/^What you earned and spent$/);
    const bar = within(banner());
    expect(bar.getByText("Jan 1, 2026 – Dec 19, 2026")).toHaveClass("mb-page-header__meta");
    expect(bar.getByRole("button", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    expect(await bar.findByRole("button", { name: "Businesses" })).toBeInTheDocument();
    // The purpose line is left out, as on 2026-11-27: nothing of the header stays at the top of the page.
    expect(screen.queryByText("Money in, money out.")).toBeNull();
    expect(screen.getByRole("main").querySelector(".mb-page-header")).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("heading", { level: 1 })).toBeNull();
  });

  test("a comparison shows inline in the h1's small grey meta", async () => {
    classic();
    renderInShell("/", defaultRoutes(), HEADED);
    await within(banner()).findByRole("heading", { level: 1, name: "Home page" });
    expect(within(banner()).getByText(/, compared with Nov 12, 2026 – Nov 30, 2026$/)).toHaveClass(
      "mb-page-header__meta",
    );
  });

  test("a page with only a title leaves nothing at the top of the page", async () => {
    classic();
    renderInShell("/settings", defaultRoutes(), HEADED);
    await within(banner()).findByRole("heading", { level: 1, name: "Page settings" });
    expect(screen.getByRole("main").querySelector(".mb-page-header")).toBeNull();
  });

  test("the business's note says No closed periods, or Closed through the close date", async () => {
    classic();
    renderInShell("/settings", companies([NO_CLOSE]), HEADED);
    expect(await within(banner()).findByText("No closed periods")).toHaveClass("mb-company__meta");
    expect(within(banner()).getByText("Working books")).toBeInTheDocument();
    cleanup();
    classic();
    renderInShell("/settings", defaultRoutes(), HEADED);
    expect(await within(banner()).findByText("Closed through Dec 31, 2025")).toBeInTheDocument();
    expect(within(banner()).queryByText(/Locked through/)).toBeNull();
  });

  test("the period bar sits under the top bar, outside the page, once", async () => {
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-03-01&to=2026-03-31", defaultRoutes(), HEADED);
    const band = (await screen.findByRole("button", { name: "This month" })).closest(".mb-period-bar");
    expect(band).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "This month" })).toHaveLength(1);
    expect(screen.getByRole("main").contains(band)).toBe(false);
    expect(banner().contains(band)).toBe(false);
    const bar = within(band as HTMLElement);
    for (const name of ["Last month", "This year", "Custom"]) expect(bar.getByRole("button", { name })).toBeVisible();
    expect(bar.getByRole("button", { name: "Mar 2026", pressed: true })).toBeInTheDocument();
    expect(bar.getByText("Mar 1, 2026 – Mar 31, 2026")).toHaveClass("mb-period__range");
  });

  test("pages without a period have no period bar", async () => {
    classic();
    renderInShell("/settings", defaultRoutes(), HEADED);
    await within(banner()).findByRole("heading", { level: 1, name: "Page settings" });
    expect(document.querySelector(".mb-period-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "This month" })).toBeNull();
  });

  test("below 800px the header stays on the page, with its period, and the compact switcher has no note", async () => {
    stubPhone();
    classic();
    renderInShell("/reports/profit-and-loss?from=2026-03-01&to=2026-03-31", companies([NO_CLOSE]), HEADED);
    const main = screen.getByRole("main");
    await within(main).findByRole("heading", { level: 1, name: "Profit & loss" });
    expect(await within(main).findByRole("button", { name: "This month" })).toBeInTheDocument();
    expect(document.querySelector(".mb-period-bar")).toBeNull();
    expect(screen.queryByText("No closed periods")).toBeNull();
  });

  test("Coach keeps its header on the page and says nothing about closed periods", async () => {
    renderInShell("/reports/profit-and-loss?from=2026-03-01&to=2026-03-31", companies([NO_CLOSE]), HEADED);
    const main = screen.getByRole("main");
    await within(main).findByRole("heading", { level: 1, name: "What you earned and spent" });
    expect(await within(main).findByRole("button", { name: "This month" })).toBeInTheDocument();
    expect(document.querySelector(".mb-period-bar")).toBeNull();
    expect(screen.queryByText(/closed period/i)).toBeNull();
  });
});

describe("Classic below 800px", () => {
  test("folds the sidebar into a Menu button and a panel that closes on a link", async () => {
    stubPhone();
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    const open = await within(banner()).findByRole("button", { name: "Open menu" });
    expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull();
    expect(document.querySelector(".mb-sidebar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
    await userEvent.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(within(books()).getByText("Reports")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Coach view" })).toBeInTheDocument();
    await userEvent.click(link("Chart of accounts"));
    expect(await screen.findByRole("heading", { level: 1, name: "Page chart-of-accounts" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull());
    expect(within(banner()).getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
  });

  test("the panel is a modal dialog named Menu that the button controls, and the page under it is inert", async () => {
    stubPhone();
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    const open = await within(banner()).findByRole("button", { name: "Open menu" });
    expect(open).not.toHaveAttribute("aria-controls");
    await userEvent.click(open);
    const dialog = screen.getByRole("dialog", { name: "Menu" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(open).toHaveAttribute("aria-controls", dialog.id);
    expect(within(dialog).getByRole("navigation", { name: "Books" })).toBeInTheDocument();
    expect(document.getElementById("main")).toHaveAttribute("inert");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());
    expect(document.getElementById("main")).not.toHaveAttribute("inert");
  });

  test("Coach view in the panel switches to Coach and puts focus on the page", async () => {
    stubPhone();
    classic();
    renderInShell("/", defaultRoutes(), SCREENS);
    await userEvent.click(await within(banner()).findByRole("button", { name: "Open menu" }));
    await userEvent.click(screen.getByRole("button", { name: "Coach view" }));
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById("main")));
  });

  test("onboarding has no Menu button", async () => {
    stubPhone();
    classic();
    renderInShell("/onboarding", defaultRoutes(), SCREENS);
    await screen.findByRole("heading", { level: 1, name: "Page onboarding" });
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
  });
});

describe("switching style keeps keyboard focus", () => {
  test("Classic view moves focus to the sidebar's Coach view, and Coach view back to Classic view", async () => {
    renderInShell("/", defaultRoutes(), SCREENS);
    await userEvent.click(await within(banner()).findByRole("button", { name: "Classic view" }));
    await screen.findByRole("navigation", { name: "Books" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Coach view" })));
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(banner()).getByRole("button", { name: "Classic view" })),
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  test("a style change from Settings or a link leaves focus alone", async () => {
    renderInShell("/settings?style=classic", defaultRoutes(), SCREENS);
    await screen.findByRole("navigation", { name: "Books" });
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Coach view" }));
  });
});

describe("overlays portalled to <body> follow the style (D3)", () => {
  const overlay = () => document.querySelector(".mb-overlay");

  test("a dialog's overlay carries the Classic scope in Classic, so its controls are square and dense", () => {
    classic();
    render(<Dialog open onClose={() => {}} title="Add account" />);
    expect(overlay()?.className).toBe("mb-overlay mb-app--classic");
  });

  test("a side panel's overlay carries the Classic scope in Classic", () => {
    classic();
    render(<SidePanel open onClose={() => {}} title="Transaction" />);
    expect(overlay()?.className).toBe("mb-overlay mb-overlay--panel mb-app--classic");
  });

  test("in Coach the overlays' classes are exactly as before", () => {
    render(<Dialog open onClose={() => {}} title="Add account" />);
    expect(overlay()?.className).toBe("mb-overlay");
  });
});

const themeDir = resolve(process.cwd(), "src/theme");
const css = readFileSync(resolve(themeDir, "classic.css"), "utf8");

/** `source` without its `@media (prefers-reduced-motion: no-preference) { … }` blocks (braces counted). */
function withoutMotionBlocks(source: string): string {
  const opener = /@media\s*\(\s*prefers-reduced-motion:\s*no-preference\s*\)\s*\{/g;
  let out = "";
  let at = 0;
  for (let m = opener.exec(source); m; m = opener.exec(source)) {
    out += source.slice(at, m.index);
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
    at = i;
    opener.lastIndex = i;
  }
  return out + source.slice(at);
}

const hasMotion = (source: string): boolean => /(^|[\s;{])(transition|animation)(-[a-z-]+)?\s*:/m.test(source);

describe("classic.css", () => {
  test("index.css imports classic.css after app.css and before coach.css", () => {
    const imports = [...readFileSync(resolve(themeDir, "index.css"), "utf8").matchAll(/@import\s+"([^"]+)"/g)].map(
      (m) => m[1],
    );
    const at = (name: string) => imports.indexOf(name);
    expect(at("./classic.css")).toBeGreaterThan(at("./app.css"));
    expect(at("./classic.css")).toBeLessThan(at("./coach.css"));
    expect(imports.at(-1)).toBe("./coach.css");
  });

  test("uses tokens, not hex colours or raw rgb", () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(code).not.toMatch(/\brgba?\(/i);
    expect(code).toMatch(/var\(--coach-/);
  });

  test("scopes every rule under .mb-app--classic", () => {
    const code = withoutMotionBlocks(css.replace(/\/\*[\s\S]*?\*\//g, ""));
    const selectors = [...code.matchAll(/(^|})\s*([^{}@]+)\{/g)].map((m) => (m[2] ?? "").trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      for (const part of selector.split(",")) expect(part.trim(), selector).toMatch(/^\.mb-app--classic\b/);
    }
  });

  test("moves only for people who haven't asked for less motion", () => {
    expect(hasMotion(withoutMotionBlocks("a { color: red; } .x { transition: color 1s; }"))).toBe(true);
    expect(
      hasMotion(withoutMotionBlocks("@media (prefers-reduced-motion: no-preference) { .x { transition: color 1s; } }")),
    ).toBe(false);
    expect(hasMotion(withoutMotionBlocks(css))).toBe(false);
  });

  test("lifts the top bar over the page's popovers while the Menu panel is open", () => {
    const appCss = readFileSync(resolve(themeDir, "app.css"), "utf8");
    const popoverLevels = [".mb-popover", ".mb-help-term__popover", ".mb-tx-popover", ".mb-combobox__popup"].map(
      (selector) => {
        const block = appCss.match(new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
        return Number(block.match(/z-index:\s*(\d+)/)?.[1] ?? Number.NaN);
      },
    );
    const lifted = Number(
      css.match(/\.mb-header--classic:has\(\.mb-navmenu\)\s*\{[^}]*z-index:\s*(\d+)/)?.[1] ?? Number.NaN,
    );
    for (const level of popoverLevels) expect(lifted).toBeGreaterThan(level);
  });

  /** The declarations of the first rule whose selector is exactly `selector` (comments removed). */
  const rule = (selector: string): string => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|\\n|})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(code)?.[1] ?? "";
  };
  const decl = (block: string, name: string): string =>
    new RegExp(`(?:^|[;\\s])${name.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

  test("D3: the root restates the original's dense, square tokens (and the aliases resolved at :root)", () => {
    const root = rule(".mb-app--classic");
    for (const token of ["--coach-radius-control", "--coach-radius-button", "--coach-radius-button-small"]) {
      expect(decl(root, token), token).toBe("2px");
    }
    expect(decl(root, "--app-control-radius")).toBe("2px");
    expect(decl(root, "--coach-radius-card")).toBe("0");
    expect(decl(root, "--coach-radius-panel")).toBe("0");
    expect(decl(root, "--coach-h-control")).toBe("32px");
    expect(decl(root, "--app-control-height")).toBe("32px");
    expect(decl(root, "--coach-h-button")).toBe("32px");
    expect(decl(root, "--coach-row")).toBe("36px");
    expect(decl(root, "--coach-shadow-1")).toBe("none");
    expect(decl(root, "--coach-shadow-2")).toBe("none");
    // The ground is painted on the frame only: the scope also sits on full-screen overlays, which must stay clear.
    expect(decl(root, "background")).toBe("");
    expect(decl(rule(".mb-app--classic.mb-app"), "background")).toBe("var(--maslow-white)");
    expect(decl(root, "--surface-page")).toBe("var(--maslow-white)");
    expect(decl(root, "--border-hairline")).toBe("var(--maslow-border-grey)");
    expect(decl(root, "font")).toBe("400 14px / 20px var(--font-primary)");
    // Reduced motion zeroes the durations in coach.css; Classic must not restate them.
    expect(root).not.toMatch(/--coach-dur-|--coach-settle-step|--coach-bars-step/);
  });

  test("D3: the sidebar is the original's pale grey column with a hairline edge", () => {
    expect(decl(rule(".mb-app--classic"), "--classic-sidebar-width")).toBe("232px");
    const sidebar = rule(".mb-app--classic .mb-sidebar");
    expect(decl(sidebar, "width")).toBe("var(--classic-sidebar-width)");
    expect(decl(sidebar, "background")).toBe("var(--maslow-off-white)");
    expect(decl(sidebar, "border-right")).toBe("1px solid var(--border-hairline)");
  });

  test("D3: Settings sections are the original's headings over a navy rule, not cards", () => {
    const section = rule(".mb-app--classic .mb-settings--page > .mb-settings__section");
    expect(decl(section, "padding")).toBe("0");
    expect(decl(section, "border")).toBe("0");
    expect(decl(section, "background")).toBe("none");
    const title = rule(".mb-app--classic .mb-settings--page .mb-settings__title");
    expect(decl(title, "border-bottom")).toBe("1px solid var(--border-structural)");
    expect(decl(title, "padding-bottom")).toBe("8px");
    // Coach's nested title (Connections › Mercury, AI) has a top rule; Classic gives it the same bottom rule instead.
    const nested = rule(
      ".mb-app--classic .mb-settings--page .mb-settings__section .mb-settings__section .mb-settings__title",
    );
    expect(decl(nested, "border-top")).toBe("0");
  });

  test("D3: no pink outside the logo (teal marks the current item)", () => {
    // Every pink in theme/maslow/tokens/colors.css: its names (hot-pink, accent-pink, teal-pink), the signal alias
    // and the hex values; comments removed, since they may say "no pink".
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/pink|--action-signal|#ee7bb3|#e686b5/i);
  });

  test("marks the current link with a bar and weight as well as aria-current, never colour alone", () => {
    expect(css).toMatch(/\.mb-nav__link\[aria-current="page"\]\s*\{[^}]*font-weight:\s*700/);
    expect(css).toMatch(/\.mb-nav__link\[aria-current="page"\]::before\s*\{[^}]*background:\s*var\(--coach-teal\)/);
  });
});
