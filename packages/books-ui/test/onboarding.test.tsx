import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, test } from "vitest";
import {
  AppShell,
  BooksApiProvider,
  type BusinessProfile,
  type Company,
  HomeScreen,
  ImportChooser,
  OnboardingFlow,
  ReceiptUpload,
  type SourceAccount,
  WelcomeScreen,
} from "../src/index";
import { type Call, LocationProbe, MockReply, mockFetch, NOT_CONNECTED, sourceAccount } from "./helpers";

const NEW_ID = "co-new";
const co = `/api/companies/${NEW_ID}`;

const business = (over: Partial<Company> = {}): Company => ({
  id: NEW_ID,
  name: "Fictional Studio",
  kind: "working",
  closeDate: null,
  taxesFiledThrough: null,
  booksStartDate: "2026-01-01",
  isDemo: false,
  onboardedAt: null,
  ...over,
});

const NO_PROFILE: BusinessProfile = {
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

const account = (over: Partial<SourceAccount> = {}): SourceAccount =>
  sourceAccount({
    id: "acct-card",
    name: "Summit Card",
    kind: "creditCard",
    accountClass: "card",
    ledgerId: "ledger-card",
    ledgerCode: "2101",
    ...over,
  });

/** The app's routes (apps/books-local/src/routes.tsx): `/welcome` outside the shell, the rest inside it. */
function renderApp(path: string, routes: Record<string, unknown>) {
  const { fetch, calls } = mockFetch(routes);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const shell = (
    <AppShell>
      <Outlet />
    </AppShell>
  );
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <Outlet />
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [
          { path: "welcome", element: <WelcomeScreen /> },
          {
            element: shell,
            children: [
              { index: true, element: <HomeScreen today="2026-11-23" /> },
              { path: "onboarding", element: <OnboardingFlow /> },
              { path: "onboarding/:step", element: <OnboardingFlow /> },
              { path: "import", element: <ImportChooser /> },
              { path: "receipts/upload", element: <ReceiptUpload /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { calls, queryClient };
}

const location = () => screen.getByTestId("location");
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

/** A blank slate whose writes the mock remembers: the business, its profile and its accounts. */
function blankSlate(over: Record<string, unknown> = {}) {
  let company: Company | null = null;
  let profile = NO_PROFILE;
  const accounts: SourceAccount[] = [];
  return {
    "GET /api/companies": () => (company ? [company] : []),
    "POST /api/companies": (c: Call) => {
      const body = c.body as { name: string; booksStartDate: string };
      company = business({ name: body.name, booksStartDate: body.booksStartDate });
      return company;
    },
    [`GET ${co}/business-profile`]: () => profile,
    [`PUT ${co}/business-profile`]: (c: Call) => {
      profile = { ...profile, ...(c.body as Partial<BusinessProfile>) };
      return profile;
    },
    [`GET ${co}/source-accounts`]: () => accounts,
    [`POST ${co}/source-accounts`]: (c: Call) => {
      const body = c.body as { name: string };
      const created = account({ name: body.name });
      accounts.push(created);
      return created;
    },
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`POST ${co}/onboarding/complete`]: () => {
      if (company) company = { ...company, onboardedAt: "2026-11-23T12:00:00.000Z" };
      return undefined;
    },
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/receipts`]: [],
    ...over,
  };
}

describe("welcome", () => {
  test("with no businesses, / goes to /welcome", async () => {
    renderApp("/", { "GET /api/companies": [] });
    expect(await heading("Welcome to Maslow Books")).toBeInTheDocument();
    expect(location()).toHaveTextContent("/welcome");
    expect(screen.getByRole("button", { name: "Set up your business" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("explore the demo business", () => {
  const DEMO = business({
    id: "co-demo",
    name: "Riverbend Studio (Demo)",
    isDemo: true,
    onboardedAt: "2026-11-23T12:00:00.000Z",
  });

  test("welcome builds the demo, enters demo mode and opens its Home", async () => {
    let built = false;
    const { calls } = renderApp("/welcome", {
      "GET /api/companies": () => (built ? [DEMO] : []),
      "POST /api/companies/demo": () => {
        built = true;
        return DEMO;
      },
      "GET /api/companies/co-demo/tasks": [],
      "GET /api/companies/co-demo/receipts": [],
      "GET /api/companies/co-demo/dashboard": () => new Promise(() => {}),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Explore the demo business" }));
    expect(await heading("Home")).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/(\?|$)/);
    expect(screen.getByText("Demo business — sample data, not real books")).toBeInTheDocument();
    expect(within(screen.getByRole("banner")).getByText("Riverbend Studio (Demo)")).toBeInTheDocument();
    expect(writes(calls)).toEqual(["POST /api/companies/demo"]);
  });

  test("a failed build says so beside the button", async () => {
    renderApp("/welcome", {
      "GET /api/companies": [],
      "POST /api/companies/demo": new MockReply(500, { error: { code: "INTERNAL", message: "disk full" } }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Explore the demo business" }));
    expect(await screen.findByText("Could not open the demo business: disk full")).toBeInTheDocument();
    expect(location()).toHaveTextContent("/welcome");
  });
});

describe("onboarding wizard", () => {
  test("setup shows the large lockup above the steps, as Welcome does (spec §4, §10a.6)", async () => {
    renderApp("/onboarding/business", blankSlate());
    await screen.findByLabelText("Books start date");
    const main = screen.getByRole("main");
    expect(main.querySelectorAll(".mb-logo--lg")).toHaveLength(1);
    // One name in the page, read once; the header's own logo is separate.
    expect(within(main).getAllByText("Maslow Books")).toHaveLength(1);
    const lockup = main.querySelector(".mb-onboarding__brand");
    const steps = screen.getByRole("complementary", { name: "Setup progress" });
    expect(lockup?.compareDocumentPosition(steps)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test("the field hints show: books start date and starting balance", async () => {
    renderApp("/onboarding/business", blankSlate());
    const start = await screen.findByLabelText("Books start date");
    expect(start).toHaveAccessibleDescription(
      "The first day you want in your books. Usually Jan 1 of the year you're working on.",
    );
  });

  test("the full flow posts the business, its profile, a card account and completion, in that order", async () => {
    const { calls } = renderApp("/welcome", blankSlate());
    await userEvent.click(await screen.findByRole("button", { name: "Set up your business" }));

    expect(await heading("Your business")).toHaveFocus();
    expect(location()).toHaveTextContent("/onboarding/business");
    expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
    expect(
      screen.getByText("The first day you want in your books. Usually Jan 1 of the year you're working on."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    // Onboarding shows without the tabs, so setup has one way forward.
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Enter a business name")).toBeInTheDocument();
    expect(screen.getByText("Choose one, or Not sure yet")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Business name"), "Fictional Studio");
    await userEvent.click(screen.getByRole("radio", { name: /S corporation/ }));
    await userEvent.type(screen.getByLabelText("Business name"), "{Enter}");

    expect(await heading("Business details")).toHaveFocus();
    expect(location()).toHaveTextContent("/onboarding/details");
    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));

    expect(await heading("Which accounts does the business use?")).toHaveFocus();
    const next = screen.getByRole("button", { name: "Continue" });
    expect(next).toBeDisabled();
    expect(screen.queryByText(/ledger/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Credit card" }));
    await userEvent.type(await screen.findByLabelText("Account name"), "Summit Card");
    // §5.9: the starting-balance hint; its "opening balance" is the CPA's word, so it sits in a marked span.
    const hint = screen.getByText(/^What the account held at the start of that day\./);
    expect(hint).toHaveTextContent(
      "What the account held at the start of that day. It's the opening balance on your first statement.",
    );
    expect(within(hint).getByText("opening balance")).toHaveAttribute("data-cpa-word");
    // (The ? spot beside the hint has a note named the same, so ask for the text box.)
    expect(screen.getByRole("textbox", { name: "Starting balance" })).toHaveAccessibleDescription(
      /What the account held/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save account" }));
    const added = await screen.findByRole("list", { name: "Added accounts" });
    expect(await within(added).findByText("Summit Card")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await heading("Bring in your transactions")).toHaveFocus();
    expect(screen.getByText("Step 4 of 4")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Finish setup" }));

    // Step 5 records completion, then goes Home by itself.
    expect(await heading("Home")).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/(\?|$)/);

    expect(writes(calls)).toEqual([
      "POST /api/companies",
      `PUT ${co}/business-profile`,
      `POST ${co}/source-accounts`,
      `POST ${co}/onboarding/complete`,
    ]);
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/companies")?.body).toEqual({
      name: "Fictional Studio",
      booksStartDate: `${new Date().getFullYear()}-01-01`,
    });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      legalName: "Fictional Studio",
      taxClassification: "s_corp_1120s",
    });
  });

  test("Save and continue moves on even when the header's Needs you count refreshes slower than the details", async () => {
    const slowNeedsYou = () =>
      new Promise((resolve) => setTimeout(() => resolve({ items: [], count: 0, syncedAt: null }), 150));
    renderApp("/welcome", blankSlate({ [`GET ${co}/needs-you`]: slowNeedsYou }));
    await userEvent.click(await screen.findByRole("button", { name: "Set up your business" }));
    await userEvent.type(await screen.findByLabelText("Business name"), "Fictional Studio");
    await userEvent.click(screen.getByRole("radio", { name: /S corporation/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await heading("Business details")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("EIN"), "12-3456789");
    await userEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(
      await screen.findByRole(
        "heading",
        { level: 1, name: "Which accounts does the business use?" },
        {
          timeout: 3000,
        },
      ),
    ).toBeInTheDocument();
  });

  test("/welcome with the real books open: setup creates a new business and leaves them alone (final C I1)", async () => {
    const real = business({ id: "co-real", name: "Working books", onboardedAt: "2026-01-02T12:00:00.000Z" });
    const slate = blankSlate();
    const created = slate["POST /api/companies"];
    let made: Company | null = null;
    const { calls } = renderApp("/welcome", {
      ...slate,
      "GET /api/companies": () => (made ? [real, made] : [real]),
      "POST /api/companies": (c: Call) => {
        made = created(c);
        return made;
      },
      "GET /api/companies/co-real/business-profile": { ...NO_PROFILE, legalName: "Working books LLC" },
      "GET /api/companies/co-real/books-start-date": {
        booksStartDate: "2026-01-01",
        changeable: false,
        reason: "The start date can't change once transactions are in the books.",
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Set up your business" }));
    expect(await heading("Your business")).toBeInTheDocument();
    const name = await screen.findByLabelText("Business name");
    expect(name).toHaveValue("");
    expect(screen.getByLabelText("Books start date")).toBeEnabled();
    expect(
      screen.getByText("The first day you want in your books. Usually Jan 1 of the year you're working on."),
    ).toBeInTheDocument();
    await userEvent.type(name, "Second Studio");
    await userEvent.click(screen.getByRole("radio", { name: "Not sure yet" }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await heading("Business details")).toBeInTheDocument();
    expect(writes(calls)).toEqual(["POST /api/companies", `PUT ${co}/business-profile`]);
    expect(calls.some((c) => c.method !== "GET" && c.path.includes("co-real"))).toBe(false);
  });

  test("step 1 on a business with no entries changes its books start date", async () => {
    const changeable = { booksStartDate: "2026-01-01", changeable: true, reason: null };
    const { calls } = renderApp(
      "/onboarding/business",
      blankSlate({
        "GET /api/companies": [business()],
        [`GET ${co}/books-start-date`]: changeable,
        [`PUT ${co}/books-start-date`]: (c: Call) => ({
          ...changeable,
          booksStartDate: (c.body as { date: string }).date,
        }),
      }),
    );
    expect(await heading("Your business")).toHaveFocus();
    const date = await screen.findByLabelText("Books start date");
    await waitFor(() => expect(date).toBeEnabled());
    await userEvent.clear(date);
    await userEvent.type(date, "2025-07-01");
    await userEvent.click(screen.getByRole("radio", { name: "Not sure yet" }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await heading("Business details")).toBeInTheDocument();
    expect(writes(calls)).toEqual([`PUT ${co}/books-start-date`, `PUT ${co}/business-profile`]);
    expect(calls.find((c) => c.path.endsWith("/books-start-date") && c.method === "PUT")?.body).toEqual({
      date: "2025-07-01",
    });
  });

  test("step 1 explains why the books start date is locked once there are entries", async () => {
    const reason = "The start date can't change once transactions are in the books.";
    renderApp(
      "/onboarding/business",
      blankSlate({
        "GET /api/companies": [business()],
        [`GET ${co}/books-start-date`]: { booksStartDate: "2026-01-01", changeable: false, reason },
      }),
    );
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByLabelText("Books start date")).toBeDisabled();
  });

  test("resuming with a business and no accounts opens step 3", async () => {
    renderApp("/onboarding", blankSlate({ "GET /api/companies": [business()] }));
    expect(await heading("Which accounts does the business use?")).toHaveFocus();
    expect(location()).toHaveTextContent("/onboarding/accounts");
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip — I'll add them later" })).toBeInTheDocument();
  });

  test("resuming with accounts opens step 4; the URL step wins when given", async () => {
    const routes = blankSlate({ "GET /api/companies": [business()], [`GET ${co}/source-accounts`]: [account()] });
    renderApp("/onboarding", routes);
    expect(await heading("Bring in your transactions")).toBeInTheDocument();
    expect(location()).toHaveTextContent("/onboarding/data");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await heading("Which accounts does the business use?")).toHaveFocus();
    expect(location()).toHaveTextContent("/onboarding/accounts");
  });

  test("the Connect Mercury card opens the token steps; nothing is asked of Mercury until then", async () => {
    const routes = blankSlate({ "GET /api/companies": [business()], [`GET ${co}/source-accounts`]: [account()] });
    const { calls } = renderApp("/onboarding/data", routes);
    const card = await screen.findByRole("region", { name: "Connect Mercury" });
    expect(
      within(card).getByText(
        "If you bank with Mercury, connect it to bring transactions in every day while Maslow Books is open.",
      ),
    ).toBeInTheDocument();
    expect(await within(card).findByText("Not connected")).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Connect Mercury" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    expect(within(dialog).getByText(/Create an API Token/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Mercury API token")).toBeInTheDocument();
    expect(calls.filter((c) => c.path.includes("/mercury/") && c.method !== "GET")).toEqual([]);
  });

  test("saving a token here starts the first sync and says what came in; the card offers no Sync now", async () => {
    let connection: unknown = NOT_CONNECTED;
    const saved = { ...NOT_CONNECTED, connected: true, tokenLast4: "abcd", status: "untested" };
    const routes = blankSlate({
      "GET /api/companies": [business()],
      [`GET ${co}/source-accounts`]: [account()],
      [`GET ${co}/mercury/connection`]: () => connection,
      [`PUT ${co}/mercury/token`]: () => {
        connection = saved;
        return saved;
      },
      [`GET ${co}/mercury/accounts`]: [],
      [`POST ${co}/mercury/sync`]: {
        ok: true,
        accounts: [
          {
            mercuryAccountId: "m1",
            name: "Checking",
            status: "synced",
            fetched: 3,
            posted: 3,
            pending: 0,
            duplicates: 0,
            held: 0,
            needsReview: 0,
          },
        ],
        errorCode: null,
        message: null,
        categorize: null,
      },
    });
    const { calls } = renderApp("/onboarding/data", routes);
    const card = await screen.findByRole("region", { name: "Connect Mercury" });
    await userEvent.click(await within(card).findByRole("button", { name: "Connect Mercury" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    await userEvent.type(within(dialog).getByLabelText("Mercury API token"), "secret-token:TEST-abcdef123456");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save token" }));
    expect(
      await within(card).findByText("Connected. 1 account, 3 transactions waiting for your OK."),
    ).toBeInTheDocument();
    expect(writes(calls)).toEqual([`PUT ${co}/mercury/token`, `POST ${co}/mercury/sync`]);
    expect(within(card).queryByRole("button", { name: /Sync now/ })).toBeNull();
  });

  test("step 4's upload cards open the import with the account chosen and a way back to setup", async () => {
    const routes = blankSlate({ "GET /api/companies": [business()], [`GET ${co}/source-accounts`]: [account()] });
    renderApp("/onboarding/data", routes);
    await userEvent.click(await screen.findByRole("link", { name: "Upload a card statement" }));
    expect(await screen.findByRole("radio", { name: "Summit Card" })).toBeChecked();
    expect(screen.getByRole("button", { name: /Credit card statement/ })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("link", { name: "Back to setup" }));
    expect(await heading("Bring in your transactions")).toHaveFocus();
  });

  test("step 2 offers Fill from Mercury once a token is saved, and opens the existing flow", async () => {
    const connected = { ...NOT_CONNECTED, connected: true, tokenLast4: "abcd", status: "connected" };
    const routes = blankSlate({
      "GET /api/companies": [business()],
      [`GET ${co}/mercury/connection`]: connected,
      [`GET ${co}/mercury/profile-suggestion`]: { fields: [], companyName: "", einToken: null },
    });
    renderApp("/onboarding/details", routes);
    expect(await heading("Business details")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Fill from Mercury" }));
    expect(await screen.findByRole("dialog", { name: "Fill from Mercury" })).toBeInTheDocument();
  });

  test("step 2 has no Fill from Mercury without a saved token", async () => {
    renderApp("/onboarding/details", blankSlate({ "GET /api/companies": [business()] }));
    expect(await heading("Business details")).toBeInTheDocument();
    expect(await screen.findByText(/Fill from Mercury appears once a Mercury token is saved/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fill from Mercury" })).not.toBeInTheDocument();
  });
});

describe("step 5", () => {
  test("a failed completion stays on step 5 with Try again", async () => {
    let fail = true;
    renderApp(
      "/onboarding/done",
      blankSlate({
        "GET /api/companies": [business()],
        [`POST ${co}/onboarding/complete`]: () => {
          if (fail) return new MockReply(500, { error: { code: "INTERNAL", message: "disk full" } });
          return undefined;
        },
        [`GET ${co}/dashboard`]: () => new Promise(() => {}),
      }),
    );
    expect(await heading("You're set up")).toHaveFocus();
    expect(await screen.findByText("Could not finish setup: disk full")).toBeInTheDocument();
    expect(location()).toHaveTextContent("/onboarding/done");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await heading("Home")).toBeInTheDocument();
  });
});

describe("getting started", () => {
  const onboarded = business({ onboardedAt: "2026-11-23T12:00:00.000Z" });
  const homeRoutes = () =>
    blankSlate({
      "GET /api/companies": [onboarded],
      [`GET ${co}/business-profile`]: {
        ...NO_PROFILE,
        legalName: "Fictional Studio",
        taxClassification: "s_corp_1120s",
        ein: "00-0000123",
        addressStreet: "1 Test Way",
        addressCity: "Sampletown",
        addressState: "OR",
        addressZip: "97000",
      },
      [`GET ${co}/source-accounts`]: [account()],
      [`GET ${co}/transactions`]: { rows: [], total: 0 },
      [`GET ${co}/rules`]: [],
      [`GET ${co}/imports`]: [],
      [`GET ${co}/dashboard`]: () => new Promise(() => {}),
    });

  test("Home shows the checklist with each state as text, until dismissed", async () => {
    renderApp("/", homeRoutes());
    const card = await screen.findByRole("region", { name: "Getting started" });
    const item = (name: string) => within(card).getByText(name).closest("li");
    await waitFor(() => expect(item("Business details")).toHaveTextContent("Done"));
    expect(item("Accounts added")).toHaveTextContent("Done");
    expect(item("First statement imported")).toHaveTextContent("Not yet");
    expect(item("Transactions reviewed")).toHaveTextContent("Not yet");
    expect(item("Rules created")).toHaveTextContent("Not yet");
    await userEvent.click(within(card).getByRole("button", { name: "Dismiss the getting started checklist" }));
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
    expect(localStorage.getItem(`maslow-books.gettingStarted.dismissed.${NEW_ID}`)).toBe("1");
  });

  test("a Getting started item that turns Done is flagged for the tick, and the others are not", async () => {
    let rules: unknown[] = [];
    const { queryClient } = renderApp("/", { ...homeRoutes(), [`GET ${co}/rules`]: () => rules });
    const card = await screen.findByRole("region", { name: "Getting started" });
    const item = (name: string) => within(card).getByText(name).closest("li");
    await waitFor(() => expect(item("Rules created")).toHaveTextContent("Not yet"));
    expect(card.querySelector("[data-just-done]")).toBeNull();
    rules = [{ id: "r1" }];
    // Not awaited: the dashboard read in these routes never settles.
    await act(async () => {
      void queryClient.invalidateQueries();
    });
    await waitFor(() => expect(item("Rules created")).toHaveTextContent("Done"));
    expect(item("Rules created")).toHaveAttribute("data-just-done");
    expect(card.querySelectorAll("[data-just-done]")).toHaveLength(1);
  });

  test("Business details is Done by the Year end rule: a missing EIN or address is Not yet", async () => {
    const routes = {
      ...homeRoutes(),
      [`GET ${co}/business-profile`]: {
        ...NO_PROFILE,
        legalName: "Fictional Studio",
        taxClassification: "s_corp_1120s",
      },
    };
    renderApp("/", routes);
    const card = await screen.findByRole("region", { name: "Getting started" });
    await waitFor(() => expect(within(card).getByText("Accounts added").closest("li")).toHaveTextContent("Done"));
    expect(within(card).getByText("Business details").closest("li")).toHaveTextContent("Not yet");
  });

  test("books with posted bank entries and no import batches count as imported and reviewed", async () => {
    const routes = {
      ...homeRoutes(),
      [`GET ${co}/transactions?limit=1`]: { rows: [], total: 1299 },
      [`GET ${co}/transactions?review=unreviewed&limit=1`]: { rows: [], total: 0 },
      [`GET ${co}/imports`]: [],
    };
    renderApp("/", routes);
    const card = await screen.findByRole("region", { name: "Getting started" });
    const item = (name: string) => within(card).getByText(name).closest("li");
    await waitFor(() => expect(item("First statement imported")).toHaveTextContent("Done"));
    expect(item("Transactions reviewed")).toHaveTextContent("Done");
  });

  test("a dismissed checklist stays hidden for that business", async () => {
    localStorage.setItem(`maslow-books.gettingStarted.dismissed.${NEW_ID}`, "1");
    renderApp("/", homeRoutes());
    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
  });
});
