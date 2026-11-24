import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import type { TaxMoney, TaxMoneyDate } from "../src/index";
import { EstimatedTaxCard } from "../src/screens/home/EstimatedTaxCard";
import { apiError, defaultRoutes, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const OWNERS_NOTE =
  "The business itself usually doesn't pay estimated income tax; its owners do, on their own returns.";
const PERSONAL_NOTE =
  "These Form 1040-ES dates are for your own estimated tax, not the business's. Paying it from the business is a question for your tax professional.";
const FOOTER =
  "Maslow Books doesn't calculate tax and never moves money. Amounts come from you or your tax professional; we do the arithmetic.";

const row = (installment: 1 | 2 | 3 | 4, period: string, due: string, over: Partial<TaxMoneyDate> = {}) => ({
  installment,
  period,
  due,
  status: "published" as const,
  amountCents: null,
  enteredOn: null,
  next: false,
  progress: null,
  ...over,
});

/** An S corporation on Nov 23, 2026: $3,100.00 in Mercury Savings toward the $4,200.00 due Jan 15, 2027. */
const PROGRESS: TaxMoney = {
  taxYear: 2026,
  who: "owners",
  source: "https://www.irs.gov/pub/irs-pdf/f1040es.pdf",
  note: OWNERS_NOTE,
  tracked: true,
  personalNote: PERSONAL_NOTE,
  account: {
    sourceAccountId: "sa-savings",
    name: "Mercury Savings",
    last4: "4410",
    balanceCents: "310000",
    dataThrough: "2026-11-23",
    archived: false,
  },
  dates: [
    row(1, "Jan 1–Mar 31", "2026-04-15"),
    row(2, "Apr 1–May 31", "2026-06-15"),
    row(3, "Jun 1–Aug 31", "2026-09-15", { amountCents: "300000", enteredOn: "2026-02-12" }),
    row(4, "Sep 1–Dec 31", "2027-01-15", {
      amountCents: "420000",
      enteredOn: "2026-02-12",
      next: true,
      progress: { setAsideCents: "310000", toGoCents: "110000", overCents: "0" },
    }),
  ],
  rate: {
    basisPoints: 2500,
    enteredOn: "2026-02-12",
    from: "2026-09-16",
    to: "2026-11-23",
    incomeCents: "1100000",
    shareCents: "275000",
  },
};

function withNext(money: TaxMoney, over: Partial<TaxMoneyDate>): TaxMoney {
  return { ...money, dates: money.dates.map((d) => (d.next ? { ...d, ...over } : d)) };
}

const OVER = withNext(PROGRESS, {
  amountCents: "300000",
  progress: { setAsideCents: "310000", toGoCents: "0", overCents: "10000" },
});
const MATCHED = withNext(PROGRESS, {
  amountCents: "310000",
  progress: { setAsideCents: "310000", toGoCents: "0", overCents: "0" },
});
const NO_AMOUNT: TaxMoney = {
  ...PROGRESS,
  rate: null,
  dates: PROGRESS.dates.map((d) => ({ ...d, amountCents: null, enteredOn: null, progress: null })),
};
const ARCHIVED: TaxMoney = {
  ...withNext(PROGRESS, { progress: null }),
  account: PROGRESS.account && { ...PROGRESS.account, archived: true },
};
const UNTRACKED: TaxMoney = { ...NO_AMOUNT, tracked: false, account: null };

function renderCard(money: TaxMoney) {
  return renderInShell("/", { ...defaultRoutes(), [`GET ${co}/tax/money`]: money }, [
    { index: true, element: <EstimatedTaxCard /> },
  ]);
}

async function card(): Promise<HTMLElement> {
  return (await screen.findByRole("heading", { name: "Estimated tax dates" })).closest("section") as HTMLElement;
}

describe("Estimated tax card", () => {
  test("the stubbed progress fixture renders the three progress sentences and the source label verbatim", async () => {
    renderCard(PROGRESS);
    const c = await card();
    expect(within(c).getByText("$3,100.00 put aside in Mercury Savings ••4410, toward $4,200.00.")).toBeInTheDocument();
    expect(within(c).getByText("Moving $1,100.00 more would match the Jan 15 amount.")).toBeInTheDocument();
    expect(within(c).getByText("You move money in your own bank; we'll notice it when it lands.")).toBeInTheDocument();
    expect(within(c).getByText("Using your books through Nov 23, 2026.")).toBeInTheDocument();
    expect(within(c).getByRole("link", { name: "Due dates from irs.gov" })).toHaveAttribute("href", PROGRESS.source);
  });

  test("each date shows the tax professional's amount and when it was entered; the next date is marked in text", async () => {
    renderCard(PROGRESS);
    const c = await card();
    expect(within(c).getByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(within(c).getByText("(Sep 1–Dec 31)")).toBeInTheDocument();
    expect(
      within(c).getByText("$4,200.00 from your tax professional (you entered it Feb 12, 2026)"),
    ).toBeInTheDocument();
    expect(
      within(c).getByText("$3,000.00 from your tax professional (you entered it Feb 12, 2026)"),
    ).toBeInTheDocument();
    const missing = within(c).getAllByRole("link", { name: "No amount entered" });
    expect(missing).toHaveLength(2);
    expect(missing[0]).toHaveAttribute("href", "/settings#tax-money");
    expect(
      within(c).getByText(
        "Income since Sep 16, 2026: $11,000.00. At the 25% you entered from your tax professional (Feb 12, 2026), that's $2,750.00 to put aside.",
      ),
    ).toBeInTheDocument();
    expect(within(c).getByText(PERSONAL_NOTE)).toBeInTheDocument();
    expect(within(c).getByText(OWNERS_NOTE)).toBeInTheDocument();
    expect(within(c).getByText(FOOTER)).toBeInTheDocument();
  });

  test("over and matched amounts say so in words", async () => {
    renderCard(OVER);
    expect(await screen.findByText("That's $100.00 more than the Jan 15 amount.")).toBeInTheDocument();
    expect(screen.getByText("$3,100.00 put aside in Mercury Savings ••4410, toward $3,000.00.")).toBeInTheDocument();
  });

  test("a matched amount", async () => {
    renderCard(MATCHED);
    expect(await screen.findByText("That matches the Jan 15 amount.")).toBeInTheDocument();
  });

  test("a rate with a fraction shows without trailing zeros", async () => {
    renderCard({ ...PROGRESS, rate: PROGRESS.rate && { ...PROGRESS.rate, basisPoints: 2750, shareCents: "302500" } });
    expect(await screen.findByText(/At the 27\.5% you entered/)).toBeInTheDocument();
  });

  test("an archived tax account stops progress with a reason", async () => {
    renderCard(ARCHIVED);
    const c = await card();
    expect(
      within(c).getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent === "Your tax account, Mercury Savings, is archived. Choose another in Settings → Tax money.",
      ),
    ).toBeInTheDocument();
    expect(within(c).queryByText(/put aside in/)).not.toBeInTheDocument();
  });

  test("partnerships: the dates, and why tax money isn't tracked", async () => {
    renderCard(UNTRACKED);
    const c = await card();
    expect(
      within(c).getByText(
        "With more than one owner, each owner keeps their own tax money, so Maslow Books doesn't track it here.",
      ),
    ).toBeInTheDocument();
    expect(within(c).queryByText("No amount entered")).not.toBeInTheDocument();
    expect(within(c).getByText("Next: Jan 15, 2027")).toBeInTheDocument();
  });

  test("no advice words on the card", async () => {
    for (const money of [PROGRESS, OVER, NO_AMOUNT, ARCHIVED, UNTRACKED]) {
      renderCard(money);
      const text = (await card()).textContent ?? "";
      expect(text).not.toMatch(/covered|your rate|you owe|should|reasonable/i);
      expect(text).toContain("doesn't calculate tax");
      cleanup();
    }
  });

  test("a failed load keeps the card with a plain line and a retry that refetches", async () => {
    let fail = true;
    const { calls } = renderInShell(
      "/",
      {
        ...defaultRoutes(),
        [`GET ${co}/tax/money`]: () => (fail ? apiError(500, "INTERNAL_ERROR", "Internal server error") : PROGRESS),
      },
      [{ index: true, element: <EstimatedTaxCard /> }],
    );
    const c = await card();
    expect(await within(c).findByText("Couldn't load tax dates.")).toBeInTheDocument();
    // A plain line, not an alert: Home stays calm.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fail = false;
    await userEvent.click(within(c).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load tax dates.")).not.toBeInTheDocument();
    expect(calls.filter((x) => x.path === `${co}/tax/money`)).toHaveLength(2);
  });

  test("while Try again runs, the card, its line and the focused button stay; a second click does nothing", async () => {
    const user = userEvent.setup();
    let fail = true;
    let answer: (money: TaxMoney) => void = () => {};
    const { calls } = renderInShell(
      "/",
      {
        ...defaultRoutes(),
        [`GET ${co}/tax/money`]: () =>
          fail
            ? apiError(500, "INTERNAL_ERROR", "Internal server error")
            : new Promise<TaxMoney>((resolve) => {
                answer = resolve;
              }),
      },
      [{ index: true, element: <EstimatedTaxCard /> }],
    );
    const c = await card();
    const button = await within(c).findByRole("button", { name: "Try again" });
    fail = false;
    await user.click(button);
    expect(await within(c).findByRole("button", { name: "Trying again…" })).toBe(button);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(within(c).getByText("Couldn't load tax dates.")).toBeInTheDocument();
    await user.click(button);
    expect(calls.filter((x) => x.path === `${co}/tax/money`)).toHaveLength(2);
    answer(PROGRESS);
    expect(await screen.findByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load tax dates.")).not.toBeInTheDocument();
  });

  test("while loading, nothing shows", async () => {
    renderInShell("/", { ...defaultRoutes(), [`GET ${co}/tax/money`]: () => new Promise(() => {}) }, [
      { index: true, element: <EstimatedTaxCard /> },
    ]);
    await screen.findByRole("main");
    expect(screen.queryByRole("heading", { name: "Estimated tax dates" })).not.toBeInTheDocument();
  });
});
