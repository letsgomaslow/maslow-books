import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test } from "vitest";
import { AccountsScreen, COMPANY_STORAGE_KEY, type SourceAccount } from "../src/index";
import { type Call, defaultRoutes, MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const account = (over: Partial<SourceAccount>): SourceAccount => ({
  id: "sa-1",
  name: "Mercury Checking",
  kind: null,
  accountClass: "bank",
  origin: "mercury",
  institution: null,
  last4: null,
  ledgerId: "l-1101",
  ledgerCode: "1101",
  balanceCents: "123456",
  lastImport: null,
  archived: false,
  ...over,
});

function renderAccounts(routes: Record<string, unknown>) {
  return renderInShell("/accounts", { ...defaultRoutes(), ...routes }, [
    { path: "accounts", element: <AccountsScreen /> },
  ]);
}

beforeEach(() => {
  localStorage.clear();
});

describe("Accounts screen", () => {
  test("lists accounts with type, institution, masked number, balance and last import", async () => {
    renderAccounts({
      [`GET ${co}/source-accounts`]: [
        account({}),
        account({
          id: "sa-2",
          name: "Amex",
          kind: "creditCard",
          accountClass: "card",
          origin: "manual",
          institution: "American Express",
          last4: "4242",
          ledgerCode: "2101",
          balanceCents: "80000",
        }),
      ],
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Accounts" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Accounts" });
    const amex = within(table).getByRole("row", { name: /Amex/ });
    expect(within(amex).getByText("Credit card")).toBeInTheDocument();
    expect(within(amex).getByText("American Express")).toBeInTheDocument();
    expect(within(amex).getByText("••4242")).toBeInTheDocument();
    expect(within(amex).getByText("800.00")).toBeInTheDocument();
    expect(within(amex).getByText("No imports yet")).toBeInTheDocument();
    const mercury = within(table).getByRole("row", { name: /Mercury Checking/ });
    expect(within(mercury).getByText("Bank account")).toBeInTheDocument();
    expect(within(mercury).getByText("1,234.56")).toBeInTheDocument();
  });

  test("Add account submits the kind, name and last 4; the table shows the new card", async () => {
    let created: SourceAccount | null = null;
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: () => (created ? [created] : []),
      [`POST ${co}/source-accounts`]: (c: Call) => {
        const body = c.body as { name: string; last4: string };
        created = account({
          id: "sa-new",
          name: body.name,
          kind: "creditCard",
          accountClass: "card",
          origin: "manual",
          last4: body.last4,
          ledgerCode: "2101",
          balanceCents: "0",
        });
        return created;
      },
    });
    expect(await screen.findByText("No accounts yet")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Add account" })[0] as HTMLElement);
    const panel = await screen.findByRole("dialog", { name: "Add account" });
    const kinds = within(panel).getByRole("radiogroup", { name: "Account type" });
    expect(
      within(kinds)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["Checking", "Savings", "Credit card", "Loan", "Cash", "Other"]);
    await userEvent.click(within(kinds).getByRole("radio", { name: "Credit card" }));
    await userEvent.type(within(panel).getByLabelText("Account name"), "Amex Gold");
    await userEvent.type(within(panel).getByLabelText("Last 4 digits"), "4242");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      kind: "creditCard",
      name: "Amex Gold",
      last4: "4242",
    });
    const table = await screen.findByRole("table", { name: "Accounts" });
    const row = within(table).getByRole("row", { name: /Amex Gold/ });
    expect(within(row).getByText("••4242")).toBeInTheDocument();
    expect(within(row).getByText("Credit card")).toBeInTheDocument();
  });

  test("an opening balance is sent in cents; a bad last 4 is refused before sending", async () => {
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: [],
      [`POST ${co}/source-accounts`]: account({}),
    });
    await screen.findByText("No accounts yet");
    await userEvent.click(screen.getAllByRole("button", { name: "Add account" })[0] as HTMLElement);
    const panel = await screen.findByRole("dialog", { name: "Add account" });
    await userEvent.type(within(panel).getByLabelText("Account name"), "Chase");
    await userEvent.type(within(panel).getByLabelText("Last 4 digits"), "12");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    expect(await within(panel).findByText("Enter exactly 4 digits")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.clear(within(panel).getByLabelText("Last 4 digits"));
    await userEvent.type(within(panel).getByLabelText("Opening balance"), "2,500.00");
    await userEvent.type(within(panel).getByLabelText("Opening balance date"), "2026-01-01");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        kind: "checking",
        name: "Chase",
        openingBalance: { date: "2026-01-01", amountCents: "250000" },
      }),
    );
  });

  test("the mirror lists accounts but offers no Add account", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAccounts({ [`GET /api/companies/${MIRROR.id}/source-accounts`]: [account({})] });
    await screen.findByRole("table", { name: "Accounts" });
    expect(screen.queryByRole("button", { name: "Add account" })).not.toBeInTheDocument();
  });
});
