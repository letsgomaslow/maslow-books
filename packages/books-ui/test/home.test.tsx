import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, test } from "vitest";
import {
  type ApproveGroup,
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type Dashboard,
  HomeScreen,
  type NeedsYou,
  type NeedsYouItem,
  type RowGroup,
} from "../src/index";
import {
  apiError,
  type Call,
  defaultRoutes,
  ESTIMATED_2026,
  LocationProbe,
  ledgerNode,
  MIRROR,
  mockFetch,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;

/** January 2026 of the mini export: a 150.00 transfer and a 7.50 uncategorized outflow leave Checking. */
const DASHBOARD: Dashboard = {
  period: { from: "2026-01-01", to: "2026-01-31" },
  prior: { from: "2025-12-01", to: "2025-12-31" },
  cash: {
    netCents: "-15750",
    inCents: "12000",
    outCents: "27750",
    netChangePct: -12.5,
    endingCents: "94250",
    coverageMonths: 6,
    monthlyBuildCents: "-15750",
    weekly: [
      { weekStart: "2025-12-29", netCents: "0", inCents: "0", outCents: "0" },
      { weekStart: "2026-01-05", netCents: "-15000", inCents: "0", outCents: "15000" },
      { weekStart: "2026-01-12", netCents: "12000", inCents: "12000", outCents: "0" },
      { weekStart: "2026-01-19", netCents: "-750", inCents: "0", outCents: "750" },
      { weekStart: "2026-01-26", netCents: "-12000", inCents: "0", outCents: "12000" },
    ],
    byAccount: [
      { ledgerId: "checking", name: "Checking", balanceCents: "84250" },
      { ledgerId: "savings", name: "Savings", balanceCents: "10000" },
    ],
  },
  expenses: {
    totalCents: "2000",
    changePct: 12,
    netMarginPct: 98.4,
    expenseRatioPct: 1.6,
    byLedger: [
      { ledgerId: "software", name: "Software and Subscriptions", cents: "1500", sharePct: 75 },
      { ledgerId: "meals", name: "Meals", cents: "500", sharePct: 25 },
    ],
  },
  revenue: {
    totalCents: "123450",
    changePct: null,
    weekly: [
      { weekStart: "2025-12-29", cents: "0" },
      { weekStart: "2026-01-05", cents: "123450" },
      { weekStart: "2026-01-12", cents: "0" },
      { weekStart: "2026-01-19", cents: "0" },
      { weekStart: "2026-01-26", cents: "0" },
    ],
    byLedger: [{ ledgerId: "sales", name: "Sales Revenue", cents: "123450", sharePct: 100 }],
  },
  attention: { unreviewed: 3, openTasks: 2, uncategorizedCents: "750", bankMismatch: 1, noStatement: 3 },
};

/** Nothing needs the owner; the last good sync finished Nov 26 at 9:02 local time. */
const CAUGHT_UP: NeedsYou = { items: [], count: 0, syncedAt: "2026-11-26T09:02:00" };

function renderHome(
  path: string,
  dashboard: Dashboard = DASHBOARD,
  today = "2026-11-22",
  extra: Record<string, unknown> = {},
) {
  const mocked = mockFetch({
    ...defaultRoutes(),
    [`GET ${co}/dashboard`]: dashboard,
    // The tax card stays loading (so it shows nothing) unless a test answers it.
    [`GET ${co}/tax/money`]: () => new Promise(() => {}),
    [`GET ${co}/needs-you`]: CAUGHT_UP,
    ...extra,
  });
  const urls: URL[] = [];
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(new URL(String(input), "http://localhost"));
    return mocked.fetch(input, init);
  }) as typeof globalThis.fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <AppShell nav={BOOKS_NAV}>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [{ index: true, element: <HomeScreen today={today} /> }],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { urls, calls: mocked.calls };
}

const JAN = "from=2026-01-01&to=2026-01-31";
/** The tax card's answer: the 2026 dates, nothing entered. */
const TAX_MONEY = (() => {
  const dates = ESTIMATED_2026.dates.map((d, i) => ({
    ...d,
    installment: (i + 1) as 1 | 2 | 3 | 4,
    amountCents: null,
    enteredOn: null,
    next: i === 3,
    progress: null,
  }));
  const { taxYear, who, source, note } = ESTIMATED_2026;
  return { taxYear, who, source, note, tracked: true, personalNote: null, account: null, dates, rate: null };
})();
const card = (name: string) => screen.findByRole("region", { name });
/** The value of the `<dt>label</dt><dd>value</dd>` fact in `region`. */
function fact(region: HTMLElement, label: string): string {
  const term = within(region).getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? "";
}

describe("Home dashboard", () => {
  test("renders Needs you first, then the Cash, Expenses and Revenue cards", async () => {
    renderHome(`/?${JAN}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    const cash = await card("Cash");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.map((r) => within(r).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Needs you",
      "Cash",
      "Expenses",
      "Revenue",
    ]);

    expect(fact(cash, "Net cash flow")).toBe("-157.50");
    expect(within(cash).getByText("-12.5% vs December")).toBeInTheDocument();
    expect(fact(cash, "Money in")).toBe("120.00");
    expect(fact(cash, "Money out")).toBe("277.50");
    expect(fact(cash, "Months of cash left")).toBe("6 months");
    expect(fact(cash, "Cash added per month")).toBe("-157.50");
    expect(fact(cash, "Checking")).toBe("842.50");
    expect(fact(cash, "Total cash")).toBe("942.50");
    expect(
      within(cash).getByRole("img", {
        name: "Weekly net cash flow, 5 weeks, from -150.00 to 120.00; latest -120.00",
      }),
    ).toBeInTheDocument();

    const expenses = await card("Expenses");
    expect(fact(expenses, "Total expenses")).toBe("20.00");
    expect(within(expenses).getByText("+12% vs December")).toBeInTheDocument();
    expect(fact(expenses, "Net margin")).toBe("98.4%");
    expect(fact(expenses, "Expense ratio")).toBe("1.6%");

    const revenue = await card("Revenue");
    expect(fact(revenue, "Total revenue")).toBe("1,234.50");
    expect(within(revenue).getByText("Nothing in December to compare")).toBeInTheDocument();
    expect(
      within(revenue).getByRole("img", { name: "Weekly revenue, 5 weeks, from 0.00 to 1,234.50; latest 0.00" }),
    ).toBeInTheDocument();
    expect(within(revenue).getByRole("link", { name: /^Sales Revenue/ })).toBeInTheDocument();
  });

  test("the Estimated tax dates card comes after Revenue, with the footer that Maslow Books doesn't calculate tax", async () => {
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", { [`GET ${co}/tax/money`]: TAX_MONEY });
    const tax = await card("Estimated tax dates");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.at(-1)).toBe(tax);
    expect(within(tax).getByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(tax.textContent).toContain("Maslow Books doesn't calculate tax");
  });

  test("months of cash left reads Cash is growing when coverageMonths is null", async () => {
    const growing = { ...DASHBOARD, cash: { ...DASHBOARD.cash, netCents: "5000", coverageMonths: null } };
    renderHome(`/?${JAN}`, growing);
    const cash = await card("Cash");
    expect(fact(cash, "Months of cash left")).toBe("Cash is growing");
  });

  test("each top expense category links to its general-ledger drill-down for the same period", async () => {
    renderHome(`/?${JAN}`);
    const expenses = await card("Expenses");
    const software = within(expenses).getByRole("link", { name: /^Software and Subscriptions/ });
    expect(software).toHaveAttribute("href", `/reports/general-ledger?ledger=software&${JAN}`);
    expect(software).toHaveTextContent("75%");
  });

  test("compares the same days for the month in progress", async () => {
    const NOV = "from=2026-11-01&to=2026-11-30";
    const inProgress: Dashboard = {
      ...DASHBOARD,
      period: { from: "2026-11-01", to: "2026-11-27" },
      prior: { from: "2026-10-01", to: "2026-10-27" },
    };
    const { urls } = renderHome(`/?${NOV}`, inProgress, "2026-11-27");
    expect(await screen.findByText("Nov 1–27 vs Oct 1–27")).toBeInTheDocument();
    const cash = await card("Cash");
    expect(within(cash).getByText("-12.5% vs Oct 1–27")).toBeInTheDocument();
    expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    const asked = urls.filter((u) => u.pathname === `${co}/dashboard`);
    expect(asked.at(-1)?.searchParams.get("compare")).toBe("sameDays");
  });

  test("a finished month names the month it is compared with, and shows no range line", async () => {
    renderHome(`/?${JAN}`);
    await card("Cash");
    expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/ vs December$/)).toHaveLength(2);
  });

  test("never shows −100%", async () => {
    const nothing: Dashboard = {
      ...DASHBOARD,
      cash: { ...DASHBOARD.cash, netChangePct: -100 },
      expenses: { ...DASHBOARD.expenses, changePct: -100 },
      revenue: { ...DASHBOARD.revenue, changePct: -100 },
    };
    renderHome(`/?${JAN}`, nothing);
    await card("Cash");
    expect(screen.getByRole("main").textContent).not.toMatch(/[-−]100%/);
    expect(screen.getAllByText("None this period, vs December")).toHaveLength(3);
  });

  test("with no period in the URL, opens on last month and writes it into the URL", async () => {
    const { urls } = renderHome("/", DASHBOARD, "2026-02-15");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/?${JAN}`));
    await waitFor(() => {
      const requests = urls.filter((u) => u.pathname === `${co}/dashboard`);
      expect(requests.at(-1)?.search).toBe(`?${JAN}&compare=sameDays`);
    });
  });
});

// ---------- Needs you ----------

const group = (over: Partial<RowGroup> & Pick<RowGroup, "key" | "label" | "entryIds">): RowGroup => ({
  direction: "out",
  count: over.entryIds.length,
  totalCents: "-1000",
  date: null,
  locked: false,
  ...over,
});
const approveGroup = (
  over: Partial<ApproveGroup> & Pick<ApproveGroup, "key" | "label" | "entryIds" | "source">,
): ApproveGroup => ({
  ledgerId: "software",
  ledgerName: "Software and Subscriptions",
  invoiceId: null,
  invoiceNumber: null,
  ...group(over),
  ...over,
});

const GOOGLE = approveGroup({
  key: "GOOGLE",
  label: "GOOGLE",
  source: "aiUnsure",
  entryIds: ["g1", "g2", "g3"],
  totalCents: "-3600",
});
const ZOOM = approveGroup({
  key: "ZOOM",
  label: "ZOOM",
  source: "sameAsLast",
  entryIds: ["z1"],
  totalCents: "-1499",
  date: "2026-11-03",
});
const ADOBE = approveGroup({
  key: "ADOBE",
  label: "ADOBE",
  source: "rule",
  entryIds: ["a1"],
  totalCents: "-5999",
  date: "2025-12-12",
  locked: true,
});
const COFFEE = group({
  key: "BLUE BOTTLE",
  label: "BLUE BOTTLE",
  entryIds: ["c1"],
  totalCents: "-750",
  date: "2026-11-02",
});

/** One of every kind, in the engine's order. */
const EVERY_KIND: NeedsYouItem[] = [
  {
    kind: "syncProblem",
    code: "UNAUTHORIZED",
    message: "Mercury didn't accept the saved token.",
    fix: "replaceToken",
    mercuryAccountId: null,
  },
  { kind: "aiNote", code: "RATE_LIMITED" },
  { kind: "continueImport", batchId: "b-7", name: "Mercury: Checking", rows: 3 },
  { kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" },
  {
    kind: "booksNotBank",
    sourceAccountId: "sa-chk",
    accountName: "Mercury Checking",
    endDate: "2025-12-31",
    booksCents: "94250",
    bankCents: "-100",
    changedAfterMatch: false,
  },
  {
    kind: "toFix",
    taskId: "t-1",
    taskKind: "debtWithoutOrigination",
    title: "Debt with no recorded borrowing",
    journalEntryId: null,
    ledgerId: "debt",
    periodDate: "2026-10-01",
    priorPeriod: false,
  },
  {
    kind: "matchPayment",
    bankTransactionId: "bt-9",
    entryId: "e-9",
    invoiceId: "inv-2",
    invoiceNumber: "INV-0002",
    amountCents: "125000",
  },
  { kind: "checkAndApprove", total: 5, groups: [GOOGLE, ZOOM, ADOBE] },
  { kind: "needsCategory", total: 1, groups: [COFFEE] },
  { kind: "readyToLock", month: "2026-11", through: "2026-11-30" },
  { kind: "cpaReady", taxYear: 2025, stepsLeft: 3 },
];
const needsYou = (items: NeedsYouItem[]): NeedsYou => ({ items, count: items.length, syncedAt: CAUGHT_UP.syncedAt });

const TODAY = "2026-12-05";
/** Home with `items` on the list; the tax card answers, so a write's refresh (and what follows it) completes. */
function renderNeedsYou(items: NeedsYouItem[], extra: Record<string, unknown> = {}) {
  return renderHome(`/?${JAN}`, DASHBOARD, TODAY, {
    [`GET ${co}/needs-you`]: needsYou(items),
    [`GET ${co}/tax/money`]: TAX_MONEY,
    ...extra,
  });
}
const needsYouCard = () => card("Needs you");
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
/** The list item holding `text` (an item's line, or a group's payee). */
function itemWith(region: HTMLElement, text: string | RegExp): HTMLElement {
  const li = within(region).getByText(text).closest("li");
  if (!li) throw new Error(`no list item for ${String(text)}`);
  return li;
}

describe("Home → Needs you", () => {
  test("a ? beside Waiting for your OK opens its meaning", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "What does Waiting for your OK mean?" }));
    const note = within(region).getByRole("note", { name: "Waiting for your OK" });
    expect(note).toHaveTextContent("New transactions the app has sorted, waiting for you to approve");
    expect(within(note).getByRole("link")).toHaveAttribute("href", "/help#words-waiting-for-your-ok");
  });

  test("the counts are all-time: Needs you never asks for Home's period", async () => {
    const { urls } = renderNeedsYou(EVERY_KIND);
    await within(await needsYouCard()).findByText("5 waiting for your OK: check and approve");
    const asked = urls.filter((u) => u.pathname === `${co}/needs-you`);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.map((u) => u.search)).toEqual(asked.map(() => ""));
  });

  test("lists items in the engine's order with the spec's words", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    const lines = [
      "Mercury stopped accepting the saved token.",
      "AI couldn't categorize this time (the AI provider is busy or over its limit). These are below as 'Needs a category'.",
      "Continue where you left off: Mercury: Checking, 3 rows",
      "New in Mercury: Mercury Savings",
      "Mercury Checking, December 2025: books $942.50, bank -$1.00",
      "Debt with no recorded borrowing",
      "Match a payment to an invoice",
      "5 waiting for your OK: check and approve",
      "1 need a category",
      "November is ready to lock",
      "Ready for your CPA: 3 steps left",
    ];
    await within(region).findByText(lines[0] ?? "");
    const text = region.textContent ?? "";
    const at = lines.map((l) => text.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    const link = (name: string | RegExp) => within(region).getByRole("link", { name });
    expect(link("Replace token")).toHaveAttribute("href", "/settings#mercury");
    expect(link("Continue where you left off: Mercury: Checking, 3 rows")).toHaveAttribute("href", "/import/b-7");
    expect(within(region).getByRole("button", { name: "Don't sync Mercury Savings" })).toBeInTheDocument();
    expect(link("Fix Mercury Checking, December 2025")).toHaveAttribute(
      "href",
      "/reconciliation?account=sa-chk&year=2025&end=2025-12-31",
    );
    expect(link("Add the loan: Debt with no recorded borrowing")).toHaveAttribute("href", "/accounts?add=loan");
    expect(within(region).getByRole("button", { name: "Lock November" })).toBeInTheDocument();
    expect(link("Ready for your CPA: 3 steps left")).toHaveAttribute("href", "/taxes/year-end?year=2025");
  });

  test("repeated controls each have their own accessible name, containing the visible words", async () => {
    const twin = approveGroup({ key: "SLACK", label: "SLACK", source: "ai", entryIds: ["s1", "s2", "s3"] });
    const items = EVERY_KIND.map((i) =>
      i.kind === "checkAndApprove" ? { ...i, total: 8, groups: [GOOGLE, twin, ZOOM, ADOBE] } : i,
    );
    renderNeedsYou(items);
    const region = await needsYouCard();
    await within(region).findByText("SLACK");
    const controls = [...within(region).queryAllByRole("button"), ...within(region).queryAllByRole("link")];
    const names = controls.map((c) => c.getAttribute("aria-label") ?? c.textContent ?? "");
    expect(new Set(names).size).toBe(names.length);
    // WCAG 2.5.3: a name that differs from the visible words still contains them.
    for (const c of controls.filter((el) => el.hasAttribute("aria-label"))) {
      expect(c.getAttribute("aria-label")).toContain(c.textContent ?? "");
    }
    expect(within(region).getByRole("button", { name: "Approve 3 from SLACK" })).toHaveTextContent("Approve 3");
  });

  test("each group shows payee, count, total, category and source; one row shows its date", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    const google = itemWith(region, "GOOGLE");
    expect(google).toHaveTextContent("3 rows");
    expect(google).toHaveTextContent("-36.00");
    expect(google).toHaveTextContent("Software and Subscriptions");
    expect(google).toHaveTextContent("AI · not sure");
    expect(within(google).getByRole("button", { name: "Approve 3 from GOOGLE" })).toBeInTheDocument();
    expect(within(google).getByRole("button", { name: "Change GOOGLE" })).toBeInTheDocument();
    const zoom = itemWith(region, "ZOOM");
    expect(zoom).toHaveTextContent("Same as last time");
    expect(zoom).toHaveTextContent("Nov 3, 2026");
    expect(itemWith(region, "ADOBE")).toHaveTextContent("Your rule");
  });

  test("Approve 3 sends the group's entry ids", async () => {
    const { calls } = renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 3 } });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "POST", path: `${co}/entries/review`, body: { entryIds: ["g1", "g2", "g3"], status: "reviewed" } },
      ]),
    );
  });

  test("Approve all sends every waiting entry id outside a locked month", async () => {
    const { calls } = renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 4 } });
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "Approve all 4" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/review`,
          body: { entryIds: ["g1", "g2", "g3", "z1"], status: "reviewed" },
        },
      ]),
    );
  });

  test("a locked group shows the locked note and no buttons", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await within(region).findByText("ADOBE");
    const adobe = itemWith(region, "ADOBE");
    expect(adobe).toHaveTextContent("In a locked month. Unlock to change");
    expect(within(adobe).queryAllByRole("button")).toEqual([]);
  });

  test("Lock November closes through 2026-11-30", async () => {
    const { calls } = renderNeedsYou(EVERY_KIND, { [`POST ${co}/close`]: { closeDate: "2026-11-30" } });
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "Lock November" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close`, body: { date: "2026-11-30" } }]),
    );
  });

  test("picking a category for a group saves it in one call; Saved. Undo takes it back", async () => {
    const picked = {
      prior: [
        { entryId: "c1", splits: [{ ledgerId: "unc", amountCents: "750" }], method: null, reviewStatus: "unreviewed" },
      ],
      ruleId: null,
    };
    const { calls } = renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/categorize`]: picked,
      [`POST ${co}/entries/categorize/undo`]: undefined,
    });
    const region = await needsYouCard();
    await within(region).findByText("BLUE BOTTLE");
    await userEvent.type(within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" }), "Meals");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/categorize`,
          body: { entryIds: ["c1"], ledgerId: "meals", makeRule: false },
        },
      ]),
    );
    // The amounts are the server's to work out: Home reads no entry to pick a category.
    expect(calls.some((c) => c.path.startsWith(`${co}/entries/c1`))).toBe(false);
    const toast = (await screen.findByText("Saved.")).closest(".mb-toast") as HTMLElement;
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({ method: "POST", path: `${co}/entries/categorize/undo`, body: picked }),
    );
  });

  test("[Change] with Always do this sends makeRule; Undo sends the prior rows and the rule", async () => {
    const picked = {
      prior: ["g1", "g2", "g3"].map((entryId) => ({
        entryId,
        splits: [{ ledgerId: "software", amountCents: "1200" }],
        method: "auto-ai-unsure",
        reviewStatus: "unreviewed",
      })),
      ruleId: "r-9",
    };
    const { calls } = renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [
        ledgerNode("software", "54020", "Software", "expense"),
        ledgerNode("meals", "60300", "Meals", "expense"),
      ],
      [`POST ${co}/entries/categorize`]: picked,
      [`POST ${co}/entries/categorize/undo`]: undefined,
    });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    const google = itemWith(region, "GOOGLE");
    await userEvent.click(within(google).getByRole("button", { name: "Change GOOGLE" }));
    // "Always do this" is ticked first: a pick saves at once.
    await userEvent.click(within(google).getByRole("checkbox", { name: "Always do this for GOOGLE" }));
    await userEvent.type(within(google).getByRole("combobox", { name: "Category for GOOGLE" }), "Meals");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/categorize`,
          body: { entryIds: ["g1", "g2", "g3"], ledgerId: "meals", makeRule: true },
        },
      ]),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({ method: "POST", path: `${co}/entries/categorize/undo`, body: picked }),
    );
  });

  test("a refused pick shows the server's reason and leaves the picker empty", async () => {
    renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/categorize`]: apiError(409, "CLOSED_PERIOD", "The entry is in a closed period"),
    });
    const region = await needsYouCard();
    await within(region).findByText("BLUE BOTTLE");
    const picker = within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" });
    await userEvent.type(picker, "Meals");
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not change BLUE BOTTLE: The entry is in a closed period",
    );
    await waitFor(() =>
      expect(within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" })).toHaveValue(""),
    );
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  test("an invoice match names and links its invoice and offers only Approve; a transfer match keeps Change (M2)", async () => {
    const paid = approveGroup({
      key: "ACME",
      label: "ACME",
      source: "matched",
      entryIds: ["m1"],
      direction: "in",
      invoiceId: "inv-8",
      invoiceNumber: "INV-0008",
    });
    const moved = approveGroup({ key: "SAVINGS", label: "SAVINGS", source: "matched", entryIds: ["t1"] });
    const items = EVERY_KIND.map((i) => (i.kind === "checkAndApprove" ? { ...i, groups: [paid, moved] } : i));
    renderNeedsYou(items);
    const region = await needsYouCard();
    await within(region).findByText("ACME");
    const acme = itemWith(region, "ACME");
    expect(within(acme).getByRole("link", { name: "Matched to invoice INV-0008" })).toHaveAttribute(
      "href",
      "/invoices?invoice=inv-8",
    );
    expect(within(acme).getByRole("button", { name: "Approve 1 from ACME" })).toBeInTheDocument();
    expect(within(acme).queryByRole("button", { name: /Change/ })).not.toBeInTheDocument();
    const savings = itemWith(region, "SAVINGS");
    expect(savings).toHaveTextContent("Matched");
    expect(within(savings).queryByRole("link", { name: /invoice/ })).toBeNull();
    expect(within(savings).getByRole("button", { name: "Change SAVINGS" })).toBeInTheDocument();
  });

  test("a task fix in a locked month is Fix in a later month; Mercury's change opens its row on To fix (I3)", async () => {
    const items: NeedsYouItem[] = [
      {
        kind: "toFix",
        taskId: "t-2",
        taskKind: "mercuryChangedAfterPost",
        title: "Mercury changed ACME",
        journalEntryId: "e-2",
        ledgerId: null,
        periodDate: "2026-11-03",
        priorPeriod: false,
      },
      {
        kind: "toFix",
        taskId: "t-3",
        taskKind: "mercuryChangedAfterPost",
        title: "Mercury changed OLD CO",
        journalEntryId: "e-3",
        ledgerId: null,
        periodDate: "2025-10-03",
        priorPeriod: true,
      },
      {
        kind: "toFix",
        taskId: "t-4",
        taskKind: "automatedEquityCategorization",
        title: "Owner draw by a rule",
        journalEntryId: "e-4",
        ledgerId: null,
        periodDate: "2025-10-05",
        priorPeriod: true,
      },
    ];
    renderNeedsYou(items);
    const region = await needsYouCard();
    const link = async (name: string) => within(region).findByRole("link", { name });
    expect(await link("See Mercury's change: Mercury changed ACME")).toHaveAttribute("href", "/cleanup-tasks#task-t-2");
    expect(await link("Fix in a later month: Mercury changed OLD CO")).toHaveAttribute(
      "href",
      "/cleanup-tasks?correct=e-3",
    );
    expect(await link("Fix in a later month: Owner draw by a rule")).toHaveAttribute(
      "href",
      "/cleanup-tasks?correct=e-4",
    );
  });

  test("a paused account offers See why, to its Settings row (I4)", async () => {
    const message = "Card sync paused: … Sync checks again each day. Or choose Don't sync.";
    renderNeedsYou([
      { kind: "syncProblem", code: "SIGN_UNCONFIRMED", message, fix: "seeWhy", mercuryAccountId: "mx-card" },
    ]);
    const region = await needsYouCard();
    const link = await within(region).findByRole("link", { name: `See why: ${message}` });
    expect(link).toHaveTextContent("See why");
    expect(link).toHaveAttribute("href", "/settings#mercury-account-mx-card");
  });

  test("an account Mercury wouldn't answer for offers Try again and Don't sync, each naming it (N2)", async () => {
    const message = "Mercury wouldn't send Mercury Credit's transactions, so we couldn't check how it signs amounts.";
    const { calls } = renderNeedsYou(
      [{ kind: "syncProblem", code: "SIGN_UNANSWERED", message, fix: "retryOrSkip", mercuryAccountId: "mx-card" }],
      {
        [`POST ${co}/mercury/sync`]: { ok: true, accounts: [], errorCode: null, message: null, categorize: null },
        [`GET ${co}/tax/money`]: () => new Promise(() => {}),
      },
    );
    const region = await needsYouCard();
    const skip = await within(region).findByRole("link", { name: `Don't sync: ${message}` });
    expect(skip).toHaveTextContent("Don't sync");
    expect(skip).toHaveAttribute("href", "/settings#mercury-account-mx-card");
    const retry = within(region).getByRole("button", { name: `Try again: ${message}` });
    expect(retry).toHaveTextContent("Try again");
    await userEvent.click(retry);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/mercury/sync`, body: undefined }]),
    );
  });

  test("an AI note for sign-in links to the AI settings; other reasons don't (I6)", async () => {
    renderNeedsYou([
      { kind: "aiNote", code: "NOT_SIGNED_IN" },
      { kind: "needsCategory", total: 1, groups: [COFFEE] },
    ]);
    const region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "AI settings" })).toHaveAttribute(
      "href",
      "/settings#ai-providers",
    );
    cleanup();
    renderNeedsYou([
      { kind: "aiNote", code: "RATE_LIMITED" },
      { kind: "needsCategory", total: 1, groups: [COFFEE] },
    ]);
    const again = await needsYouCard();
    await within(again).findByText(/AI couldn't categorize/);
    expect(within(again).queryByRole("link", { name: "AI settings" })).toBeNull();
  });

  test("after Approve, focus moves to the list's heading and the result is announced", async () => {
    renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 3 } });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    expect(await screen.findByText("Approved 3 rows from GOOGLE")).toBeInTheDocument();
    await waitFor(() => expect(within(region).getByRole("heading", { name: "Needs you" })).toHaveFocus());
  });

  test("an open picker stays with its group when an item above it goes away", async () => {
    let answered = 0;
    const later = EVERY_KIND.filter((i) => i.kind !== "toFix").map((i) =>
      i.kind === "checkAndApprove" ? { ...i, total: 1, groups: [ZOOM] } : i,
    );
    renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/needs-you`]: () => needsYou(answered++ === 0 ? EVERY_KIND : later),
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/review`]: { updated: 3 },
    });
    const region = await needsYouCard();
    await within(region).findByText("ZOOM");
    await userEvent.click(within(itemWith(region, "ZOOM")).getByRole("button", { name: "Change ZOOM" }));
    expect(within(region).getByRole("combobox", { name: "Category for ZOOM" })).toBeInTheDocument();
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    await waitFor(() => expect(within(region).queryByText("GOOGLE")).not.toBeInTheDocument());
    expect(within(region).queryByText("Debt with no recorded borrowing")).not.toBeInTheDocument();
    expect(within(region).getByRole("combobox", { name: "Category for ZOOM" })).toBeInTheDocument();
  });

  test("the read-only mirror shows no Needs you list", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = `/api/companies/${MIRROR.id}`;
    const { calls } = renderHome(`/?${JAN}`, DASHBOARD, TODAY, {
      [`GET ${mirror}/dashboard`]: DASHBOARD,
      [`GET ${mirror}/tax/money`]: () => new Promise(() => {}),
      [`GET ${mirror}/needs-you`]: needsYou(EVERY_KIND),
    });
    expect(await card("Cash")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/needs-you"))).toBe(false);
  });
  test("Try again runs the sync; Add and Don't sync map the new Mercury account", async () => {
    const savings = {
      mercuryAccountId: "mx-sav",
      source: "accounts",
      name: "Mercury Savings",
      kind: "savings",
      last4: "1234",
      status: "active",
      sourceAccountId: null,
      mapping: null,
      ignored: false,
      proposal: { create: { name: "Mercury Savings", kind: "savings" } },
      cardSign: null,
      cardSignEvidence: null,
      syncState: "unmapped",
      statusText: "Needs mapping",
    };
    const items: NeedsYouItem[] = [
      {
        kind: "syncProblem",
        code: "UNREACHABLE",
        message: "Mercury didn't answer.",
        fix: "tryAgain",
        mercuryAccountId: null,
      },
      { kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" },
    ];
    const routes = {
      [`POST ${co}/mercury/sync`]: { ok: true, accounts: [], errorCode: null, message: null, categorize: null },
      [`GET ${co}/mercury/accounts`]: [savings],
      // No bank account in the books yet: a new one can't duplicate anything.
      [`GET ${co}/source-accounts`]: [],
      [`PUT ${co}/mercury/accounts/mx-sav/mapping`]: savings,
      // The tax card never answers, so each write stays in flight (its refresh waits on every figure).
      [`GET ${co}/tax/money`]: () => new Promise(() => {}),
    };
    const first = renderNeedsYou(items, routes);
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(writes(first.calls)).toEqual([{ method: "POST", path: `${co}/mercury/sync`, body: undefined }]),
    );
    cleanup();
    // A mapping refreshes every figure (the tax card's request never answers here), so each press gets its own Home.
    const second = renderNeedsYou(items, routes);
    const again = await needsYouCard();
    await userEvent.click(await within(again).findByRole("button", { name: "Add Mercury Savings" }));
    await waitFor(() =>
      expect(writes(second.calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/mercury/accounts/mx-sav/mapping`,
          body: { create: { name: "Mercury Savings", kind: "savings" } },
        },
      ]),
    );
    // While that write waits, the other choice waits too.
    expect(within(again).getByRole("button", { name: "Don't sync Mercury Savings" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    cleanup();
    const third = renderNeedsYou(items, routes);
    await userEvent.click(
      await within(await needsYouCard()).findByRole("button", { name: "Don't sync Mercury Savings" }),
    );
    await waitFor(() =>
      expect(writes(third.calls)).toEqual([
        { method: "PUT", path: `${co}/mercury/accounts/mx-sav/mapping`, body: { ignore: true } },
      ]),
    );
  });

  test("Add waits for the account lists, and is one click only when it can't duplicate an account (I5)", async () => {
    const item: NeedsYouItem[] = [{ kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" }];
    const listed = (proposal: unknown) => ({
      mercuryAccountId: "mx-sav",
      source: "accounts",
      name: "Mercury Savings",
      kind: null,
      last4: "1234",
      status: "active",
      sourceAccountId: null,
      mapping: null,
      ignored: false,
      proposal,
      cardSign: null,
      cardSignEvidence: null,
      syncState: "unmapped",
      statusText: "Not mapped yet",
    });
    const ops = {
      id: "sa-ops",
      name: "Ops Checking",
      kind: "checking",
      accountClass: "bank",
      origin: "manual",
      institution: null,
      last4: null,
      ledgerId: "l-ops",
      ledgerCode: "10100",
      balanceCents: "0",
      lastImport: null,
      startingBalance: null,
      archived: false,
    };
    const mapping = `PUT ${co}/mercury/accounts/mx-sav/mapping`;
    const setUp = `/settings#mercury-account-mx-sav`;

    // Still loading the Mercury list: Add waits.
    const loading = renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: () => new Promise(() => {}),
      [`GET ${co}/source-accounts`]: [],
    });
    const add = await within(await needsYouCard()).findByRole("button", { name: "Add Mercury Savings" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(add);
    expect(writes(loading.calls)).toEqual([]);
    cleanup();

    // A live bank account exists: a new one could be the same account, so the owner picks in Settings.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: "savings" } })],
      [`GET ${co}/source-accounts`]: [ops],
    });
    let region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    expect(within(region).queryByRole("button", { name: "Add Mercury Savings" })).toBeNull();
    cleanup();

    // The books' account list failed to load: it can't be ruled out, so the owner picks in Settings.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: "savings" } })],
      [`GET ${co}/source-accounts`]: apiError(500, "INTERNAL_ERROR", "Internal server error"),
    });
    region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    cleanup();

    // Mercury doesn't say checking or savings: the owner is asked, never a silent checking.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: null } })],
      [`GET ${co}/source-accounts`]: [],
    });
    region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    cleanup();

    // The listing names an existing account: Add maps to it in one click.
    const named = renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ sourceAccountId: "sa-ops" })],
      [`GET ${co}/source-accounts`]: [ops],
      [mapping]: listed(null),
      [`GET ${co}/tax/money`]: () => new Promise(() => {}),
    });
    region = await needsYouCard();
    const one = await within(region).findByRole("button", { name: "Add Mercury Savings" });
    await waitFor(() => expect(one).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(one);
    await waitFor(() =>
      expect(writes(named.calls)).toEqual([
        { method: "PUT", path: mapping.slice(4), body: { sourceAccountId: "sa-ops" } },
      ]),
    );
  });

  test("Match opens the invoice match for that deposit and invoice", async () => {
    const deposit = {
      bankTransactionId: "bt-9",
      entryId: "e-9",
      date: "2026-11-20",
      accountName: "Mercury Checking",
      description: "EXAMPLE CUSTOMER PAYMENT",
      counterparty: "Example Customer",
      amountCents: "125000",
      score: 0.6,
      reasons: ["amountWithinRemaining"],
      bestInvoice: { invoiceId: "inv-2", number: "INV-0002", score: 0.6 },
    };
    const { calls } = renderNeedsYou(EVERY_KIND, { [`GET ${co}/invoices/unmatched-deposits`]: [deposit] });
    const region = await needsYouCard();
    await within(region).findByText(/^Match a payment to an invoice/);
    // Home asks for the deposits only once Match is pressed.
    expect(calls.some((c) => c.path.endsWith("/unmatched-deposits"))).toBe(false);
    await userEvent.click(
      within(itemWith(region, /^Match a payment to an invoice/)).getByRole("button", {
        name: "Match $1,250.00 for INV-0002",
      }),
    );
    expect(await screen.findByRole("dialog", { name: "Match deposit to an invoice" })).toBeInTheDocument();
    expect(calls.some((c) => c.path === `${co}/invoices/inv-2`)).toBe(true);
  });

  test("an empty list says All caught up", async () => {
    renderHome(`/?${JAN}`);
    const region = await needsYouCard();
    expect(await within(region).findByText(/All caught up\. Synced/)).toBeInTheDocument();
    expect(screen.getByText(/All caught up\. Synced/)).toHaveTextContent(/today at|Nov 26 at|yesterday at/);
  });
});
