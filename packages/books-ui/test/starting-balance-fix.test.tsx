import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";
import { COMPANY_STORAGE_KEY, MIRROR_BANNER, type StartingBalanceFix, StartingBalanceFixOffer } from "../src/index";
import { apiError, type Call, defaultRoutes, MIRROR, renderInShell, sourceAccount, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const FIX: StartingBalanceFix = {
  sourceAccountId: "sa-chk",
  accountName: "Checking",
  accountClass: "bank",
  date: "2026-02-28",
  amountCents: "100000",
  currentCents: null,
  differenceCents: "-100000",
  lockedThrough: null,
};

afterEach(() => localStorage.clear());

function renderOffer(fix: StartingBalanceFix, explain = false, routes: Record<string, unknown> = {}) {
  return renderInShell("/offer", { ...defaultRoutes(), ...routes }, [
    { path: "offer", element: <StartingBalanceFixOffer fix={fix} explain={explain} /> },
  ]);
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

describe("StartingBalanceFixOffer", () => {
  test('the offer reads "Start Checking at 1,000.00 on Feb 28, 2026" and one press sends the PUT', async () => {
    const { calls } = renderOffer(FIX, false, { [`PUT ${co}/source-accounts/sa-chk`]: sourceAccount() });
    await userEvent.click(await screen.findByRole("button", { name: "Start Checking at 1,000.00 on Feb 28, 2026" }));
    expect(await screen.findByText("Checking now starts at 1,000.00 on Feb 28, 2026.")).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      {
        method: "PUT",
        path: `${co}/source-accounts/sa-chk`,
        body: { openingBalance: { date: "2026-02-28", amountCents: "100000" } },
      },
    ]);
  });

  test("a card offer says owed", async () => {
    const card = { ...FIX, accountName: "Card", accountClass: "card" as const, amountCents: "25000" };
    renderOffer(card, false, { [`PUT ${co}/source-accounts/sa-chk`]: sourceAccount() });
    await userEvent.click(await screen.findByRole("button", { name: "Start Card at 250.00 owed on Feb 28, 2026" }));
    expect(await screen.findByText("Card now starts at 250.00 owed on Feb 28, 2026.")).toBeInTheDocument();
  });

  test('an existing starting balance reads "Change Checking\'s starting balance to 1,000.00"', async () => {
    renderOffer({ ...FIX, date: "2025-12-31", currentCents: "90000", differenceCents: "-10000" });
    expect(
      await screen.findByRole("button", { name: "Change Checking's starting balance to 1,000.00" }),
    ).toBeInTheDocument();
  });

  test("a locked offer shows the unlock text and no button", async () => {
    renderOffer({ ...FIX, date: "2025-12-31", currentCents: "90000", lockedThrough: "2026-01-31" });
    expect(
      await screen.findByText(
        "Checking's starting balance would be dated Dec 31, 2025, inside months locked through Jan 31, 2026. Unlock the books from Dec 31, 2025 to change it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /starting balance|^Start / })).not.toBeInTheDocument();
  });

  test('explain adds "Every statement for Checking is off by the same 1,000.00."', async () => {
    renderOffer(FIX, true);
    expect(
      await screen.findByText(
        "Every statement for Checking is off by the same 1,000.00. That usually means its starting balance is missing or wrong.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Checking at 1,000.00 on Feb 28, 2026" })).toBeInTheDocument();
  });

  test("a refused PUT shows its message in an alert, and no toast", async () => {
    const refused = apiError(409, "CLOSED_PERIOD", "That date is in a closed period");
    renderOffer(FIX, false, { [`PUT ${co}/source-accounts/sa-chk`]: refused });
    await userEvent.click(await screen.findByRole("button", { name: "Start Checking at 1,000.00 on Feb 28, 2026" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That date is in a closed period");
    expect(screen.queryByText(/now starts at/)).not.toBeInTheDocument();
  });

  test("the mirror shows no offer", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderOffer(FIX, true);
    expect(await screen.findByText(MIRROR_BANNER)).toBeInTheDocument();
    expect(screen.queryByText(/Every statement for Checking/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start Checking/ })).not.toBeInTheDocument();
  });
});
