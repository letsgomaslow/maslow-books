import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test } from "vitest";
import { AccountsScreen, COMPANY_STORAGE_KEY, type SourceAccount } from "../src/index";
import { type Call, defaultRoutes, MIRROR, renderInShell, sourceAccount, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const account = (over: Partial<SourceAccount>): SourceAccount =>
  sourceAccount({
    id: "sa-1",
    name: "Mercury Checking",
    kind: null,
    origin: "mercury",
    ledgerId: "l-1101",
    balanceCents: "123456",
    ...over,
  });

function renderAccounts(routes: Record<string, unknown>, path = "/accounts") {
  return renderInShell(path, { ...defaultRoutes(), ...routes }, [{ path: "accounts", element: <AccountsScreen /> }]);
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
    expect(await screen.findByRole("heading", { level: 1, name: "Bank & card accounts" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Bank & card accounts" });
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

  test("the stacked table states its roles in its markup (R22), and blanks stay empty", async () => {
    renderAccounts({ [`GET ${co}/source-accounts`]: [account({})] });
    const table = await screen.findByRole("table", { name: "Bank & card accounts" });
    expect(table).toHaveAttribute("role", "table");
    for (const group of table.querySelectorAll("thead, tbody")) expect(group).toHaveAttribute("role", "rowgroup");
    for (const row of table.querySelectorAll("tr")) expect(row).toHaveAttribute("role", "row");
    for (const head of table.querySelectorAll('th[scope="col"]')) expect(head).toHaveAttribute("role", "columnheader");
    expect(table.querySelector('th[scope="row"]')).toHaveAttribute("role", "rowheader");
    const cells = Array.from(table.querySelectorAll("tbody td"));
    for (const cell of cells) expect(cell).toHaveAttribute("role", "cell");
    // No institution or last four: those cells are empty, so a phone's stacked row leaves them out (the wide table
    // draws its "—" from CSS, `.mb-accounts__cell:empty::before`).
    expect(cells.filter((c) => c.textContent === "")).toHaveLength(2);
    expect(within(table).queryByText("—")).toBeNull();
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
    const table = await screen.findByRole("table", { name: "Bank & card accounts" });
    const row = within(table).getByRole("row", { name: /Amex Gold/ });
    expect(within(row).getByText("••4242")).toBeInTheDocument();
    expect(within(row).getByText("Credit card")).toBeInTheDocument();
  });

  test("a starting balance is sent in cents; a bad last 4 is refused before sending", async () => {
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
    // The glossary word, as in Edit and the offers. (The ? spot's note carries the same name, so ask for the textbox.)
    await userEvent.type(within(panel).getByRole("textbox", { name: "Starting balance" }), "2,500.00");
    await userEvent.type(within(panel).getByLabelText("Starting balance date"), "2026-01-01");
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
    await screen.findByRole("table", { name: "Bank & card accounts" });
    expect(screen.queryByRole("button", { name: "Add account" })).not.toBeInTheDocument();
  });

  test("Check against the bank opens the bank check (spec §5.1: reached from Money › Accounts)", async () => {
    renderAccounts({ [`GET /api/companies/${WORKING.id}/source-accounts`]: [account({})] });
    await screen.findByRole("table", { name: "Bank & card accounts" });
    const header = screen.getByRole("heading", { level: 1 }).closest(".mb-page-header");
    expect(within(header as HTMLElement).getByRole("link", { name: "Check against the bank" })).toHaveAttribute(
      "href",
      "/reconciliation",
    );
  });
});

describe("Edit account", () => {
  const putPath = `PUT ${co}/source-accounts/sa-1`;
  const openEdit = async (name = "Mercury Checking") => {
    await userEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
    return screen.findByRole("dialog", { name: "Edit account" });
  };
  const puts = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

  test("?add=loan opens the add form on Loan (a cleanup task's Add the loan)", async () => {
    renderAccounts({ [`GET ${co}/source-accounts`]: [account({})] }, "/accounts?add=loan");
    const panel = await screen.findByRole("dialog", { name: "Add account" });
    const kinds = within(panel).getByRole("radiogroup", { name: "Account type" });
    expect(within(kinds).getByRole("radio", { name: "Loan" })).toBeChecked();
  });

  test("?edit=<id> opens that account's edit form (Home's Archive it)", async () => {
    renderAccounts({ [`GET ${co}/source-accounts`]: [account({})] }, "/accounts?edit=sa-1");
    const panel = await screen.findByRole("dialog", { name: "Edit account" });
    expect(within(panel).getByText("Mercury Checking")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Archive account" })).toBeInTheDocument();
  });

  test("Edit renames an account and sends only the name", async () => {
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: [account({})],
      [putPath]: account({ name: "Ops Checking" }),
    });
    const panel = await openEdit();
    expect(within(panel).getByText("Mercury Checking")).toBeInTheDocument();
    const name = within(panel).getByLabelText("Account name");
    await userEvent.clear(name);
    await userEvent.type(name, "Ops Checking");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({ name: "Ops Checking" });
    expect(await screen.findByText("Saved Ops Checking.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit account" })).not.toBeInTheDocument());
  });

  test('editing last 4 to "12a4" shows "Enter exactly 4 digits" and sends nothing', async () => {
    const { calls } = renderAccounts({ [`GET ${co}/source-accounts`]: [account({ last4: "1234" })] });
    const panel = await openEdit();
    const last4 = within(panel).getByLabelText("Last 4 digits");
    await userEvent.clear(last4);
    await userEvent.type(last4, "12a4");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    expect(await within(panel).findByText("Enter exactly 4 digits")).toBeInTheDocument();
    expect(puts(calls)).toHaveLength(0);
  });

  test("the Starting balance field has a ? that opens its meaning and the Help entry", async () => {
    renderAccounts({ [`GET ${co}/source-accounts`]: [] });
    await screen.findByText("No accounts yet");
    await userEvent.click(screen.getAllByRole("button", { name: "Add account" })[0] as HTMLElement);
    const panel = await screen.findByRole("dialog", { name: "Add account" });
    const spot = within(panel).getByRole("button", { name: "What does Starting balance mean?" });
    expect(spot).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(spot);
    expect(spot).toHaveAttribute("aria-expanded", "true");
    const note = within(panel).getByRole("note", { name: "Starting balance" });
    expect(note).toBeVisible();
    expect(within(note).getByRole("link")).toHaveAttribute("href", "/help#words-starting-balance");
  });

  test("setting a starting balance sends it", async () => {
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: [account({})],
      [putPath]: account({}),
    });
    const panel = await openEdit();
    await userEvent.type(within(panel).getByLabelText("Starting balance"), "2,500.00");
    await userEvent.type(within(panel).getByLabelText("Starting balance date"), "2025-12-31");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({ openingBalance: { date: "2025-12-31", amountCents: "250000" } });
  });

  test("clearing the starting balance sends openingBalance null", async () => {
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: [
        account({ startingBalance: { date: "2026-01-01", amountCents: "250000", shared: false } }),
      ],
      [putPath]: account({}),
    });
    const panel = await openEdit();
    expect(within(panel).getByLabelText("Starting balance")).toHaveValue("2,500.00");
    await userEvent.clear(within(panel).getByLabelText("Starting balance"));
    await userEvent.clear(within(panel).getByLabelText("Starting balance date"));
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({ openingBalance: null });
  });

  test("a starting balance in locked months shows read-only", async () => {
    renderAccounts({
      [`GET ${co}/source-accounts`]: [
        account({ startingBalance: { date: "2025-12-31", amountCents: "250000", shared: false } }),
      ],
    });
    const panel = await openEdit();
    expect(
      within(panel).getByText("Locked through Dec 31, 2025, so this starting balance can't change here."),
    ).toBeInTheDocument();
    expect(within(panel).getByText("2,500.00 on Dec 31, 2025")).toBeInTheDocument();
    expect(within(panel).queryByLabelText("Starting balance")).not.toBeInTheDocument();
  });

  test("a shared starting balance shows read-only", async () => {
    renderAccounts({
      [`GET ${co}/source-accounts`]: [
        account({ startingBalance: { date: "2026-01-01", amountCents: "250000", shared: true } }),
      ],
    });
    const panel = await openEdit();
    expect(
      within(panel).getByText("Set together with other accounts' starting balances, so it can't change here."),
    ).toBeInTheDocument();
    expect(within(panel).queryByLabelText("Starting balance")).not.toBeInTheDocument();
  });

  test("Archive account sends archived true; Unarchive account sends false", async () => {
    const { calls } = renderAccounts({
      [`GET ${co}/source-accounts`]: [account({}), account({ id: "sa-2", name: "Old Savings", archived: true })],
      [putPath]: account({ archived: true }),
      [`PUT ${co}/source-accounts/sa-2`]: account({ id: "sa-2", archived: false }),
    });
    let panel = await openEdit();
    await userEvent.click(within(panel).getByRole("button", { name: "Archive account" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toEqual({ archived: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit account" })).not.toBeInTheDocument());
    panel = await openEdit("Old Savings");
    await userEvent.click(within(panel).getByRole("button", { name: "Unarchive account" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    expect(puts(calls)[1]?.body).toEqual({ archived: false });
  });

  test("while a save is in flight, Save and Archive are aria-disabled and pressing them (or Enter) sends nothing more", async () => {
    let settle: (answer: unknown) => void = () => {};
    const held = new Promise<unknown>((resolve) => {
      settle = resolve;
    });
    const { calls } = renderAccounts({ [`GET ${co}/source-accounts`]: [account({})], [putPath]: () => held });
    const panel = await openEdit();
    const name = within(panel).getByLabelText("Account name");
    await userEvent.clear(name);
    await userEvent.type(name, "Ops Checking");
    expect(within(panel).getByRole("button", { name: "Save account" })).not.toHaveAttribute("aria-disabled");
    expect(within(panel).getByRole("button", { name: "Archive account" })).not.toHaveAttribute("aria-disabled");
    await userEvent.click(within(panel).getByRole("button", { name: "Save account" }));
    const saving = await within(panel).findByRole("button", { name: "Saving…" });
    const archive = within(panel).getByRole("button", { name: "Archive account" });
    for (const button of [saving, archive]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toBeDisabled();
      await userEvent.click(button);
    }
    await userEvent.type(name, "{Enter}");
    expect(puts(calls)).toHaveLength(1);
    settle(account({ name: "Ops Checking" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit account" })).not.toBeInTheDocument());
    expect(puts(calls)).toHaveLength(1);
  });

  test("the mirror shows no Edit", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAccounts({ [`GET /api/companies/${MIRROR.id}/source-accounts`]: [account({})] });
    await screen.findByRole("table", { name: "Bank & card accounts" });
    expect(screen.queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
  });
});
