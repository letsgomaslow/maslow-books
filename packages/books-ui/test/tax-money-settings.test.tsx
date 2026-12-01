import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import {
  type BusinessProfile,
  COMPANY_STORAGE_KEY,
  type EstimatedTaxDates,
  type SourceAccount,
  type TaxMoney,
  TaxMoneyScreen,
  type TaxMoneySettings,
} from "../src/index";
import { ComingUp } from "../src/screens/home/ComingUp";
import { accountLabel, percentOf } from "../src/screens/home/estimatedTax";
import {
  apiError,
  type Call,
  MIRROR,
  MockReply,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  renderInShell,
  sourceAccount,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const mi = `/api/companies/${MIRROR.id}`;

const PROFILE: BusinessProfile = {
  legalName: null,
  tradeName: null,
  legalStructure: null,
  taxClassification: "s_corp_1120s",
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

const DATES_2026: EstimatedTaxDates = {
  taxYear: 2026,
  who: "owners",
  source: "https://www.irs.gov/pub/irs-pdf/f1040es.pdf",
  note: "",
  dates: [
    { period: "Jan 1–Mar 31", due: "2026-04-15", status: "published" },
    { period: "Apr 1–May 31", due: "2026-06-15", status: "published" },
    { period: "Jun 1–Aug 31", due: "2026-09-15", status: "published" },
    { period: "Sep 1–Dec 31", due: "2027-01-15", status: "published" },
  ],
};

/** Home's card for the same business: the 2026 dates with no amounts entered. */
const HOME_MONEY: TaxMoney = {
  taxYear: 2026,
  who: "owners",
  source: DATES_2026.source,
  note: "",
  tracked: true,
  accountantName: null,
  personalNote: null,
  account: null,
  dates: DATES_2026.dates.map((d, i) => ({
    ...d,
    installment: (i + 1) as 1 | 2 | 3 | 4,
    amountCents: null,
    enteredOn: null,
    paidOn: null,
    next: i === 3,
    progress: null,
  })),
  rate: null,
};

const SETTINGS: TaxMoneySettings = {
  taxYear: 2026,
  taxAccountId: null,
  rate: { basisPoints: 2500, enteredOn: "2026-02-12" },
  accountantName: null,
  amounts: [{ installment: 3, amountCents: "300000", enteredOn: "2026-02-12" }],
};

function account(id: string, name: string, over: Partial<SourceAccount> = {}): SourceAccount {
  return sourceAccount({ id, name, kind: "savings", ledgerId: `l-${id}`, ...over });
}

const ACCOUNTS = [
  account("sa-savings", "Mercury Savings", { last4: "4410" }),
  account("sa-card", "Mercury Card", { kind: "creditCard", accountClass: "card" }),
  account("sa-old", "Old Savings", { archived: true }),
];

function routes(base: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${base}/tasks`]: [],
    [`GET ${base}/receipts`]: [],
    [`GET ${base}/tags`]: { groups: [] },
    [`GET ${base}/business-profile`]: PROFILE,
    [`GET ${base}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${base}/tax/money/settings`]: SETTINGS,
    [`GET ${base}/tax/estimated`]: DATES_2026,
    [`GET ${base}/source-accounts`]: ACCOUNTS,
    [`PUT ${base}/tax/money/settings`]: (c: Call) => ({ ...SETTINGS, ...(c.body as object) }),
    // The page's next payment and dated list (Task 16) read Tax money too.
    [`GET ${base}/tax/money`]: HOME_MONEY,
    [`PUT ${base}/tax/money/paid`]: () => undefined,
    ...NO_AI_ROUTES,
    ...extra,
  };
}

const renderSettings = (r: Record<string, unknown>) =>
  renderInShell("/taxes/tax-money", r, [{ path: "taxes/tax-money", element: <TaxMoneyScreen today="2026-11-23" /> }]);

async function section(): Promise<HTMLElement> {
  return (await screen.findByRole("region", { name: "Set-aside plan" })) as HTMLElement;
}

/** The page's one button that opens the form: "Change amounts", or "Add …'s amount" while the next date has none. */
const CHANGE = /^(Change amounts|Add your accountant's amount)$/;
const changeButton = (): Promise<HTMLElement> => screen.findByRole("button", { name: CHANGE });

async function openForm(): Promise<HTMLElement> {
  await section();
  const button = await changeButton();
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  return screen.findByRole("dialog", { name: "Change amounts" });
}

const puts = (calls: Call[]) => calls.filter((c) => c.method === "PUT" && c.path === `${co}/tax/money/settings`);

describe("Tax money", () => {
  test("read-only facts: the account and the rate only; each date's amount is on the dates list", async () => {
    renderSettings(routes(co));
    const s = await section();
    expect(await within(s).findByText("25% (you entered it Feb 12, 2026)")).toBeInTheDocument();
    // Owner call 2026-11-30: the plan no longer repeats each date's amount and the day it was entered.
    expect(within(s).queryByText("Jan 15, 2027 (Sep 1–Dec 31)")).not.toBeInTheDocument();
    expect(within(s).queryByText(/\$3,000\.00/)).not.toBeInTheDocument();
    expect(within(s).queryByText("No amount entered")).not.toBeInTheDocument();
    expect(within(s).getByText("None")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Tax year" })).toHaveValue("2026");
    expect(s.closest("section")).toHaveAttribute("id", "tax-money");
  });

  test("the settings form sends rateBasisPoints 2750 for 27.5 and amountCents 420000 for 4,200", async () => {
    const { calls } = renderSettings(routes(co));
    const form = await openForm();
    const select = within(form).getByLabelText("Tax account");
    // Live bank accounts only, plus None.
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["None", "Mercury Savings ••4410"]);
    await userEvent.selectOptions(select, "sa-savings");
    const rate = within(form).getByLabelText("Set-aside rate from your accountant (%)");
    await userEvent.clear(rate);
    await userEvent.type(rate, "27.5");
    await userEvent.type(within(form).getByLabelText("Jan 15, 2027 (Sep 1–Dec 31)"), "4,200");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({
      taxYear: 2026,
      taxAccountId: "sa-savings",
      rateBasisPoints: 2750,
      amounts: [{ installment: 4, amountCents: "420000" }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change amounts" })).not.toBeInTheDocument());
  });

  test("a blank rate or amount clears it (null); unchanged fields are not sent", async () => {
    const { calls } = renderSettings(routes(co));
    const form = await openForm();
    await userEvent.clear(within(form).getByLabelText("Set-aside rate from your accountant (%)"));
    await userEvent.clear(within(form).getByLabelText("Sep 15, 2026 (Jun 1–Aug 31)"));
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({
      taxYear: 2026,
      rateBasisPoints: null,
      amounts: [{ installment: 3, amountCents: null }],
    });
  });

  test("bad input shows an inline error tied to its field and blocks Save; a server refusal lands on its field", async () => {
    const message = "Choose a bank account, not a card or loan";
    const r = routes(co, {
      [`PUT ${co}/tax/money/settings`]: new MockReply(400, {
        error: { code: "VALIDATION_ERROR", message, details: { issues: [{ path: "taxAccountId", message }] } },
      }),
    });
    renderSettings(r);
    const form = await openForm();
    const rate = within(form).getByLabelText("Set-aside rate from your accountant (%)");
    await userEvent.clear(rate);
    await userEvent.type(rate, "120");
    expect(rate).toHaveAccessibleDescription("Enter a rate from 0.01% to 100%");
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(rate);
    await userEvent.type(rate, "30");
    await userEvent.selectOptions(within(form).getByLabelText("Tax account"), "sa-savings");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Choose a bank account, not a card or loan")).toBeInTheDocument();
    expect(within(form).getByLabelText("Tax account")).toHaveAccessibleDescription(
      "Choose a bank account, not a card or loan",
    );
  });

  test("a new year's amounts are saved to that year, never the one shown before", async () => {
    const DATES_2027: EstimatedTaxDates = {
      ...DATES_2026,
      taxYear: 2027,
      dates: [
        { period: "Jan 1–Mar 31", due: "2027-04-15", status: "computed" },
        { period: "Apr 1–May 31", due: "2027-06-15", status: "computed" },
        { period: "Jun 1–Aug 31", due: "2027-09-15", status: "computed" },
        { period: "Sep 1–Dec 31", due: "2028-01-18", status: "computed" },
      ],
    };
    let answer2027: (v: unknown) => void = () => {};
    const { calls } = renderSettings(
      routes(co, {
        [`GET ${co}/tax/estimated?year=2027`]: DATES_2027,
        [`GET ${co}/tax/money?year=2027`]: {
          ...HOME_MONEY,
          taxYear: 2027,
          dates: HOME_MONEY.dates.map((d, i) => ({ ...d, ...DATES_2027.dates[i], next: i === 0 })),
        },
        // The 2027 settings answer late: the 2026 ones stay as the query's placeholder meanwhile.
        [`GET ${co}/tax/money/settings?year=2027`]: () =>
          new Promise((resolve) => {
            answer2027 = resolve;
          }),
      }),
    );
    const s = await section();
    await within(s).findByText("25% (you entered it Feb 12, 2026)");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Tax year" }), "2027");
    // Both 2027 reads are out (after the first, year-less ones); the dates answer at once, the settings later.
    const count = (path: string) => calls.filter((c) => c.path === `${co}${path}`).length;
    await waitFor(() => expect(count("/tax/money/settings")).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(count("/tax/estimated")).toBeGreaterThanOrEqual(3));
    expect(await changeButton()).toBeDisabled();
    expect(within(s).queryByText("$3,000.00 (you entered it Feb 12, 2026)")).not.toBeInTheDocument();
    answer2027({ taxYear: 2027, taxAccountId: null, rate: null, amounts: [] });
    const form = await openForm();
    await userEvent.type(within(form).getByLabelText("Jan 18, 2028 (Sep 1–Dec 31)"), "100");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({ taxYear: 2027, amounts: [{ installment: 4, amountCents: "10000" }] });
  });

  test("no advice words on the Tax money page", async () => {
    renderSettings(routes(co));
    const s = await section();
    await within(s).findByText("25% (you entered it Feb 12, 2026)");
    const form = await openForm();
    for (const text of [s.textContent, form.textContent]) {
      expect(text).not.toMatch(/covered|your rate|you owe|should|reasonable/i);
    }
  });

  test("Home's Coming up tax line, with no amount entered, opens the Tax money page", async () => {
    renderInShell("/", { ...routes(co), [`GET ${co}/tax/money`]: HOME_MONEY }, [
      { index: true, element: <ComingUp today="2026-11-23" readOnly={false} /> },
      { path: "taxes/tax-money", element: <TaxMoneyScreen today="2026-11-23" /> },
    ]);
    const line = (await screen.findByRole("link", { name: "Estimated tax" })).closest("li");
    expect(line).toHaveTextContent("No amount entered yet.");
    await userEvent.click(screen.getByRole("link", { name: "Estimated tax" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tax money" })).toBeInTheDocument();
    expect(await section()).toBeInTheDocument();
  });

  test("shows one line when no amounts are entered", async () => {
    renderSettings(routes(co, { [`GET ${co}/tax/money/settings`]: { ...SETTINGS, amounts: [] } }));
    const s = await section();
    expect(
      await within(s).findByText("Ask your accountant how much to set aside each quarter, then add it above."),
    ).toBeInTheDocument();
    expect(within(s).queryByText("No amount entered")).not.toBeInTheDocument();
    expect(within(s).queryByText("Jan 15, 2027 (Sep 1–Dec 31)")).not.toBeInTheDocument();
    expect(within(s).getByText("25% (you entered it Feb 12, 2026)")).toBeInTheDocument();
  });

  test.each([
    ["due dates", `GET ${co}/tax/estimated`, DATES_2026],
    ["accounts", `GET ${co}/source-accounts`, ACCOUNTS],
  ])("a failed load of the %s says why, with Try again, instead of Loading… for good", async (_, route, body) => {
    const user = userEvent.setup();
    let fail = true;
    renderSettings(
      routes(co, { [route]: () => (fail ? apiError(500, "INTERNAL_ERROR", "Database unavailable") : body) }),
    );
    const s = await section();
    expect(await within(s).findByRole("alert")).toHaveTextContent("Could not load tax money: Database unavailable");
    expect(within(s).queryByText("Loading tax money…")).not.toBeInTheDocument();
    expect(await changeButton()).toBeDisabled();
    fail = false;
    await user.click(within(s).getByRole("button", { name: "Try again" }));
    expect(await within(s).findByText("25% (you entered it Feb 12, 2026)")).toBeInTheDocument();
    expect(within(s).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(s).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  test("the mirror is read-only", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderSettings(routes(mi));
    await section();
    expect(
      await screen.findByText("This is a read-only copy, so tax money can't be changed here."),
    ).toBeInTheDocument();
    expect(await changeButton()).toBeDisabled();
  });

  test("the page title is the only Tax money heading", async () => {
    renderSettings(routes(co, { [`GET ${co}/tax/money/settings`]: { ...SETTINGS, amounts: [] } }));
    const s = await section();
    await within(s).findByText("Ask your accountant how much to set aside each quarter, then add it above.");
    expect(screen.getAllByRole("heading", { name: "Tax money" })).toHaveLength(1);
  });

  test("the read-only copy doesn't tell you to enter amounts", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderSettings(routes(mi, { [`GET ${mi}/tax/money/settings`]: { ...SETTINGS, amounts: [] } }));
    const s = await section();
    await screen.findByText("This is a read-only copy, so tax money can't be changed here.");
    await within(s).findByText("25% (you entered it Feb 12, 2026)");
    expect(within(s).queryByText(/then add it above/)).not.toBeInTheDocument();
  });

  test("partnerships: not tracked, no form", async () => {
    renderSettings(
      routes(co, {
        [`GET ${co}/business-profile`]: { ...PROFILE, taxClassification: "partnership_1065" },
        [`GET ${co}/tax/money`]: { ...HOME_MONEY, tracked: false },
      }),
    );
    const s = await section();
    expect(
      await within(s).findByText(
        "With more than one owner, each owner keeps their own tax money, so Maslow Books doesn't track it here.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: CHANGE })).not.toBeInTheDocument();
  });
});

describe("the tax money words", () => {
  test("a rate shows without trailing zeros", () => {
    expect(percentOf(2500)).toBe("25");
    expect(percentOf(2750)).toBe("27.5");
    expect(percentOf(3333)).toBe("33.33");
    expect(percentOf(805)).toBe("8.05");
  });

  test("an account carries its last 4 when it has them", () => {
    expect(accountLabel("Mercury Savings", "4410")).toBe("Mercury Savings ••4410");
    expect(accountLabel("Tax savings", null)).toBe("Tax savings");
  });
});
