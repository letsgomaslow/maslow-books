import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  AppShell,
  ChartOfAccountsScreen,
  type Company,
  GeneralLedgerScreen,
  HomeScreen,
  InvoicesScreen,
  JournalEntriesScreen,
  ReportScreen,
  SettingsScreen,
  TasksScreen,
  TransactionsScreen,
  TrialBalanceScreen,
  useCompany,
} from "../src/index";
import {
  type Call,
  ESTIMATED_2026,
  MIRROR,
  mockFetch,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  renderInShell,
  TestProviders,
  WORKING,
} from "./helpers";

const MIRROR_BANNER = "Mercury mirror — read-only copy for comparison";
const DEMO_BANNER = "Demo business — sample data, not real books";

const business = (id: string, name: string, over: Partial<Company> = {}): Company => ({
  id,
  name,
  kind: "working",
  closeDate: null,
  taxesFiledThrough: null,
  booksStartDate: "2026-01-01",
  isDemo: false,
  onboardedAt: "2026-01-02T00:00:00.000Z",
  ...over,
});
const ACME = business("co-acme", "Acme");
const DEMO = business("co-demo", "Pawsome Demo Co", { isDemo: true });

const NO_PROFILE = {
  legalName: null,
  tradeName: null,
  legalStructure: null,
  taxClassification: null,
  ein: null,
  duns: null,
  formationState: null,
  dateFormed: null,
  registeredStates: [],
  naicsCode: null,
  addressStreet: null,
  addressCity: null,
  addressState: null,
  addressZip: null,
};

/** Answers every company-scoped read with that company's empty state (no ledgers, entries, tasks or invoices). */
function emptyAnswer(path: string): unknown {
  const scope = path.replace(/^\/api\/companies\/[^/]+/, "");
  const columns = [{ label: "2026-01", startDate: "2026-01-01", endDate: "2026-01-31", isPartial: false }];
  if (scope === "/tasks" || scope === "/invoices" || scope === "/ledgers") return [];
  if (scope === "/tags") return { groups: [] };
  if (scope === "/business-profile") return NO_PROFILE;
  if (scope === "/mercury/connection") return NOT_CONNECTED;
  if (scope === "/transactions" || scope === "/journal-entries") return { rows: [], total: 0 };
  if (scope === "/line-entries") return { rows: [], total: 0, openingBalanceCents: "0", closingBalanceCents: "0" };
  if (scope === "/reports/balance-sheet")
    return {
      columns,
      rows: [],
      retainedEarnings: { calculatedRetainedEarnings: ["0"], calculatedCurrentYearEarnings: ["0"] },
    };
  if (scope === "/reports/profit-and-loss") return { columns, rows: [] };
  if (scope === "/reports/cash-flow") return { columns, startingBalances: [], endingBalances: [], ledgers: [] };
  if (scope === "/reports/trial-balance") return { rows: [], totalDebits: "0", totalCredits: "0" };
  if (scope === "/dashboard") return emptyDashboard();
  if (scope === "/needs-you") return { items: [], count: 0, syncedAt: null };
  if (scope === "/source-accounts") return [];
  if (scope === "/tax/estimated") return ESTIMATED_2026;
  if (scope === "/tax/money") return emptyTaxMoney();
  if (scope === "/tax/money/settings") return { taxYear: 2026, taxAccountId: null, rate: null, amounts: [] };
  return undefined;
}

/** Home's tax money for a business with nothing entered: the dates, no amounts, no account. */
function emptyTaxMoney() {
  const { taxYear, who, source, note, dates } = ESTIMATED_2026;
  const rows = dates.map((d, i) => ({
    ...d,
    installment: i + 1,
    amountCents: null,
    enteredOn: null,
    next: i === 3,
    progress: null,
  }));
  return { taxYear, who, source, note, tracked: true, personalNote: null, account: null, dates: rows, rate: null };
}

function emptyDashboard() {
  const range = { from: "2026-01-01", to: "2026-01-31" };
  return {
    period: range,
    prior: { from: "2025-12-01", to: "2025-12-31" },
    cash: {
      netCents: "0",
      inCents: "0",
      outCents: "0",
      netChangePct: null,
      endingCents: "0",
      coverageMonths: null,
      monthlyBuildCents: "0",
      weekly: [],
      byAccount: [],
    },
    expenses: { totalCents: "0", changePct: null, netMarginPct: null, expenseRatioPct: null, byLedger: [] },
    revenue: { totalCents: "0", changePct: null, weekly: [], byLedger: [] },
    attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
  };
}

/** `mockFetch` routes for `companies`, with every company's reads answered empty. */
function routesFor(companies: Company[] | ((c: Call) => Company[]), extra: Record<string, unknown> = {}) {
  const where = { booksFile: "/tmp/books.db", receiptsFolder: "/tmp/files" };
  const routes: Record<string, unknown> = {
    "GET /api/companies": companies,
    "GET /api/data-location": where,
    ...NO_AI_ROUTES,
    ...extra,
  };
  return new Proxy(routes, {
    has: (target, key) => key in target || (typeof key === "string" && emptyAnswer(key.slice(4)) !== undefined),
    get: (target, key) => (key in target ? target[key as string] : emptyAnswer(String(key).slice(4))),
  });
}

function Probe() {
  const { company } = useCompany();
  return <p>{`company:${company?.name ?? "none"}`}</p>;
}

function renderShell(companies: Company[], extra: Record<string, unknown> = {}) {
  const mocked = mockFetch(routesFor(companies, extra));
  render(
    <TestProviders fetch={mocked.fetch}>
      <AppShell>
        <Probe />
      </AppShell>
    </TestProviders>,
  );
  return mocked;
}

const header = () => screen.getByRole("banner");
const businessesMenu = () => within(header()).getByRole("button", { name: "Businesses" });

beforeEach(() => {
  localStorage.clear();
});

describe("company switcher", () => {
  test("opens on the only business, whatever its name", async () => {
    renderShell([ACME]);
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
    expect(within(header()).getByText("Acme")).toBeInTheDocument();
    expect(within(header()).queryByRole("combobox", { name: "Business" })).not.toBeInTheDocument();
    expect(businessesMenu()).toBeInTheDocument();
    expect(screen.queryByText(MIRROR_BANNER)).not.toBeInTheDocument();
  });

  test("the mirror is not offered", async () => {
    renderShell([WORKING, MIRROR]);
    expect(await screen.findByText("company:Working books")).toBeInTheDocument();
    expect(within(header()).getByText("Working books")).toBeInTheDocument();
    expect(within(header()).queryByRole("combobox", { name: "Business" })).not.toBeInTheDocument();
    expect(within(header()).queryByText(/Mercury mirror/)).not.toBeInTheDocument();
  });

  test("the mirror is not offered beside several working businesses", async () => {
    renderShell([WORKING, ACME, MIRROR]);
    expect(await screen.findByText("company:Working books")).toBeInTheDocument();
    const select = within(header()).getByRole("combobox", { name: "Business" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Acme", "Working books"]);
  });

  test("leaves the Mercury Books copy out", async () => {
    renderShell([WORKING, ACME, DEMO, MIRROR]);
    expect(await screen.findByText("company:Working books")).toBeInTheDocument();
    const select = within(header()).getByRole("combobox", { name: "Business" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Acme", "Working books", "Pawsome Demo Co (Demo)"]);
    expect(within(header()).queryByText(/Mercury/)).not.toBeInTheDocument();
  });

  test("hides the lock chip until the first lock", async () => {
    renderShell([ACME]);
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
    expect(within(header()).queryByText(/No closed periods/)).not.toBeInTheDocument();
    expect(within(header()).queryByText(/Locked through/)).not.toBeInTheDocument();
    cleanup();
    renderShell([business("co-locked", "Locked Co", { closeDate: "2026-03-31" })]);
    expect(await within(header()).findByText("Locked through Mar 31, 2026")).toBeInTheDocument();
  });

  test("demo mode hides real businesses", async () => {
    const { calls } = renderShell([ACME, DEMO], { "POST /api/companies/demo": DEMO });
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
    expect(screen.queryByText(DEMO_BANNER)).not.toBeInTheDocument();
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Open the demo business" }));
    expect(await screen.findByText("company:Pawsome Demo Co")).toBeInTheDocument();
    expect(screen.getByText(DEMO_BANNER)).toBeInTheDocument();
    expect(within(header()).queryByRole("combobox", { name: "Business" })).not.toBeInTheDocument();
    expect(within(header()).queryByText("Acme")).not.toBeInTheDocument();
    await userEvent.click(businessesMenu());
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: "/api/companies/demo", body: {} });
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Exit demo mode", "Reset demo…"]);
    await userEvent.keyboard("{Escape}");
    expect(businessesMenu()).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Exit demo mode" }));
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
    expect(screen.queryByText(DEMO_BANNER)).not.toBeInTheDocument();
  });

  test("Reset demo asks first, then builds the demo again and opens it", async () => {
    const FRESH = business("co-demo-2", "Pawsome Demo Co", { isDemo: true });
    let reset = false;
    localStorage.setItem("maslow-books.companyId", DEMO.id);
    localStorage.setItem("maslow-books.demoMode", "on");
    const { calls } = renderShell([], {
      "GET /api/companies": () => [ACME, reset ? FRESH : DEMO],
      "POST /api/companies/demo": () => {
        reset = true;
        return FRESH;
      },
    });
    expect(await screen.findByText("company:Pawsome Demo Co")).toBeInTheDocument();
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Reset demo…" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset the demo business?" });
    await userEvent.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    expect(businessesMenu()).toHaveFocus();
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Reset demo…" }));
    const again = await screen.findByRole("dialog", { name: "Reset the demo business?" });
    await userEvent.click(within(again).getByRole("button", { name: "Reset demo" }));
    await waitFor(() => expect(localStorage.getItem("maslow-books.companyId")).toBe(FRESH.id));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ reset: true });
    expect(screen.getByText(DEMO_BANNER)).toBeInTheDocument();
  });

  test("demo mode survives a reload; the demo is never opened by default", async () => {
    localStorage.setItem("maslow-books.companyId", DEMO.id);
    renderShell([DEMO, ACME]);
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
  });

  test("no companies redirects to /welcome", async () => {
    renderShell([]);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/welcome"));
  });

  test("create a business switches to it", async () => {
    let created: Company | null = null;
    const { calls } = renderShell([], {
      "GET /api/companies": () => (created ? [ACME, created] : [ACME]),
      "POST /api/companies": (c: Call) => {
        const body = c.body as { name: string; booksStartDate: string };
        created = business("co-new", body.name, { booksStartDate: body.booksStartDate, onboardedAt: null });
        return created;
      },
    });
    await screen.findByText("company:Acme");
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Create a business…" }));
    const dialog = await screen.findByRole("dialog", { name: "Create a business" });
    const year = new Date().getFullYear();
    expect(within(dialog).getByLabelText("Books start date")).toHaveValue(`${year}-01-01`);
    await userEvent.click(within(dialog).getByRole("button", { name: "Create business" }));
    expect(await within(dialog).findByText("Enter a business name")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Business name"), "Fictional Studio");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create business" }));
    expect(await screen.findByText("company:Fictional Studio")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Fictional Studio",
      booksStartDate: `${year}-01-01`,
    });
    expect(within(header()).getByRole("combobox", { name: "Business" })).toHaveDisplayValue("Fictional Studio");
    // The switch completes first; the onboarding navigation runs in its callback.
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/onboarding/details"));
  });

  test.each([
    ["Cancel", () => userEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("closing the Create-business dialog with %s returns focus to the Businesses button", async (_how, close) => {
    renderShell([ACME]);
    await screen.findByText("company:Acme");
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Create a business…" }));
    await screen.findByRole("dialog", { name: "Create a business" });
    await close();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(businessesMenu()).toHaveFocus();
  });

  test("Enter in the Create-business dialog submits it", async () => {
    const { calls } = renderShell([ACME], {
      "POST /api/companies": (c: Call) => business("co-new", (c.body as { name: string }).name, { onboardedAt: null }),
    });
    await screen.findByText("company:Acme");
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Create a business…" }));
    const dialog = await screen.findByRole("dialog", { name: "Create a business" });
    await userEvent.type(within(dialog).getByLabelText("Business name"), "Fictional Studio");
    // Browsers submit on Enter through the form's default button: the primary button, a submit button owned by the
    // form (jsdom's user-event only looks for one inside the form, so the form's submit is fired directly here).
    const field = within(dialog).getByLabelText("Business name") as HTMLInputElement;
    const primary = within(dialog).getByRole("button", { name: "Create business" }) as HTMLButtonElement;
    expect(primary.type).toBe("submit");
    expect(primary.form).not.toBeNull();
    expect(primary.form).toBe(field.form);
    fireEvent.submit(field.form as HTMLFormElement);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Fictional Studio" });
  });

  test("while the create request is pending, Cancel and Esc do nothing", async () => {
    let answer: (r: Response) => void = () => {};
    const mocked = mockFetch(routesFor([ACME]));
    const pendingFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (init?.method === "POST") return new Promise((resolve) => (answer = resolve));
      return mocked.fetch(input, init);
    };
    render(
      <TestProviders fetch={pendingFetch as typeof fetch}>
        <AppShell>
          <Probe />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByText("company:Acme");
    await userEvent.click(businessesMenu());
    await userEvent.click(screen.getByRole("menuitem", { name: "Create a business…" }));
    const dialog = await screen.findByRole("dialog", { name: "Create a business" });
    await userEvent.type(within(dialog).getByLabelText("Business name"), "Slow Co");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create business" }));
    expect(await within(dialog).findByRole("button", { name: "Creating…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Create a business" })).toBeInTheDocument();
    answer(new Response(JSON.stringify({ error: { code: "X", message: "nope" } }), { status: 500 }));
    expect(await within(dialog).findByText(/Could not create the business/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
  });
});

const SCREENS: [string, ReactElement][] = [
  ["/", <HomeScreen key="home" />],
  ["/transactions", <TransactionsScreen key="tx" />],
  ["/cleanup-tasks", <TasksScreen key="tasks" />],
  ["/journal-entries", <JournalEntriesScreen key="journal" />],
  ["/invoices", <InvoicesScreen key="invoices" />],
  ["/reports/balance-sheet", <ReportScreen key="bs" kind="balance-sheet" />],
  ["/reports/profit-and-loss", <ReportScreen key="pl" kind="profit-and-loss" />],
  ["/reports/cash-flow", <ReportScreen key="cf" kind="cash-flow" />],
  ["/reports/general-ledger", <GeneralLedgerScreen key="gl" />],
  ["/reports/trial-balance", <TrialBalanceScreen key="tb" />],
  ["/chart-of-accounts", <ChartOfAccountsScreen key="chart" />],
  ["/settings", <SettingsScreen key="settings" />],
];

describe("every screen renders for an empty business", () => {
  test.each(SCREENS)("%s", async (path, element) => {
    const route = path === "/" ? { index: true, element } : { path: path.slice(1), element };
    renderInShell(path, routesFor([ACME]), [route]);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector(".mb-report__loading")).toBeNull());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    if (path === "/invoices") expect(screen.getByText(/^No invoices yet\./)).toBeInTheDocument();
  });
});

describe("rename business", () => {
  const settings = [{ path: "settings", element: <SettingsScreen /> }];

  test("the dialog sends PUT …/name, prefilled with the legal name; the switcher shows the new name", async () => {
    let name = "Working books";
    const { calls } = renderInShell(
      "/settings",
      routesFor(() => [{ ...WORKING, name }, MIRROR], {
        [`GET /api/companies/${WORKING.id}/business-profile`]: { ...NO_PROFILE, legalName: "Fictional Studio LLC" },
        [`PUT /api/companies/${WORKING.id}/name`]: (c: Call) => {
          name = (c.body as { name: string }).name;
          return { ...WORKING, name };
        },
      }),
      settings,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Rename business" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename business" });
    expect(within(dialog).getByLabelText("Business name")).toHaveValue("Fictional Studio LLC");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(within(header()).getByText("Fictional Studio LLC")).toBeInTheDocument());
    expect(calls.find((c) => c.method === "PUT")).toMatchObject({
      path: `/api/companies/${WORKING.id}/name`,
      body: { name: "Fictional Studio LLC" },
    });
    expect(screen.queryByRole("dialog", { name: "Rename business" })).not.toBeInTheDocument();
    expect(document.title).toBe("Settings · Fictional Studio LLC · Maslow Books");
    expect(screen.queryByText(/Working books/)).not.toBeInTheDocument();
  });

  test("no Rename action for the mirror", async () => {
    localStorage.setItem("maslow-books.companyId", MIRROR.id);
    renderInShell("/settings", routesFor([WORKING, MIRROR]), settings);
    expect(await screen.findByText(MIRROR_BANNER)).toBeInTheDocument();
    await screen.findByText("Legal business name");
    expect(screen.queryByRole("button", { name: "Rename business" })).not.toBeInTheDocument();
  });
});

/** Stubs `matchMedia` so the narrow query `(max-width: 799px)` matches: a phone. */
function stubPhone(): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: query === "(max-width: 799px)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

describe("the compact switcher on a phone (spec §6.3)", () => {
  beforeEach(stubPhone);
  afterEach(() => vi.unstubAllGlobals());

  const LONG = "Northwind Landscape Architecture & Garden Design Studio, LLC";

  test("one button shows the initial and names the business in full; no select, name or lock date beside it", async () => {
    renderShell([business("co-long", LONG, { closeDate: "2026-03-31" }), ACME]);
    const button = await within(header()).findByRole("button", { name: `Businesses, ${LONG}` });
    expect(button).toHaveTextContent(/^N$/);
    expect(within(header()).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(header()).queryByText(LONG)).not.toBeInTheDocument();
    expect(within(header()).queryByText(/Locked through/)).not.toBeInTheDocument();
  });

  test("its menu lists the businesses (the open one checked, with its lock date), then the actions", async () => {
    localStorage.setItem("maslow-books.companyId", ACME.id);
    renderShell([WORKING, business("co-acme", "Acme", { closeDate: "2026-03-31" }), DEMO, MIRROR]);
    await userEvent.click(await within(header()).findByRole("button", { name: "Businesses, Acme" }));
    const menu = screen.getByRole("menu", { name: "Businesses" });
    const choices = within(within(menu).getByRole("group", { name: "Business" })).getAllByRole("menuitemradio");
    expect(choices.map((c) => c.textContent)).toEqual([
      "AcmeLocked through Mar 31, 2026",
      "Working books",
      "Pawsome Demo Co (Demo)",
    ]);
    expect(choices.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(choices[0]).toHaveFocus();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Create a business…", "Open the demo business"]);
  });

  test("picking another business switches to it and closes the menu", async () => {
    localStorage.setItem("maslow-books.companyId", ACME.id);
    renderShell([WORKING, ACME]);
    expect(await screen.findByText("company:Acme")).toBeInTheDocument();
    await userEvent.click(within(header()).getByRole("button", { name: "Businesses, Acme" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Working books" }));
    expect(await screen.findByText("company:Working books")).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(header()).getByRole("button", { name: "Businesses, Working books" })).toHaveFocus();
  });

  test("with the mirror alone, the menu still names it, checked", async () => {
    renderShell([MIRROR]);
    await userEvent.click(await within(header()).findByRole("button", { name: /^Businesses, / }));
    const [only] = screen.getAllByRole("menuitemradio");
    expect(only).toHaveAttribute("aria-checked", "true");
    expect(only).toHaveTextContent(/read-only/);
  });
});
