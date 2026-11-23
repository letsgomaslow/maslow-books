import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type MercuryAccount, SettingsScreen, type SourceAccount } from "../src/index";
import { type Call, MIRROR, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const base: MercuryAccount = {
  mercuryAccountId: "mx-checking",
  source: "accounts",
  name: "Mercury Checking",
  kind: "checking",
  last4: "3210",
  status: "active",
  sourceAccountId: "sa-checking",
  mapping: "auto",
  ignored: false,
  proposal: null,
  cardSign: "asIs",
  cardSignEvidence: [
    {
      method: "overlap",
      matches: 12,
      agreeing: 12,
      detail: "12 transactions already in your books have the same amounts",
    },
  ],
  syncState: "ready",
  statusText: "Amounts confirmed against 12 transactions already in your books",
};
const CARD: MercuryAccount = {
  ...base,
  mercuryAccountId: "mx-credit",
  source: "credit",
  name: "Mercury Credit",
  kind: "creditCard",
  last4: null,
  sourceAccountId: "sa-card",
  mapping: "user",
  cardSign: null,
  cardSignEvidence: [
    {
      method: "overlap",
      matches: 4,
      agreeing: 3,
      detail: "Of 4 transactions already in your books, 3 have the same sign and 1 the opposite sign",
    },
  ],
  syncState: "paused",
  statusText:
    "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for Mercury Credit.",
};
const SAVINGS: MercuryAccount = {
  ...base,
  mercuryAccountId: "mx-savings",
  name: "Savings",
  kind: "savings",
  last4: "0099",
  sourceAccountId: "sa-savings-old",
  mapping: null,
  proposal: { sourceAccountId: "sa-savings-old" },
  cardSign: null,
  cardSignEvidence: null,
  syncState: "unmapped",
  statusText: "Not mapped yet",
};
const account = (id: string, name: string, accountClass: SourceAccount["accountClass"]): SourceAccount => ({
  id,
  name,
  kind: null,
  accountClass,
  origin: "mercury",
  institution: null,
  last4: null,
  ledgerId: null,
  ledgerCode: null,
  balanceCents: "0",
  lastImport: null,
  archived: false,
});

function routes(): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: { registeredStates: [] },
    [`GET ${co}/mercury/connection`]: { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" },
    [`GET ${co}/mercury/accounts`]: [base, CARD, SAVINGS],
    [`GET ${co}/source-accounts`]: [
      account("sa-checking", "Mercury Checking", "bank"),
      account("sa-savings-old", "Old Savings", "bank"),
      account("sa-card", "Mercury Credit", "card"),
    ],
    [`PUT ${co}/mercury/accounts/mx-savings/mapping`]: (c: Call) => ({ ...SAVINGS, mapping: "user", body: c.body }),
    [`POST ${co}/mercury/accounts/mx-credit/detect-sign`]: CARD,
    [`POST ${co}/mercury/accounts/refresh`]: [base, CARD, SAVINGS],
  };
}

async function table() {
  const { calls } = renderInShell("/settings", routes(), [{ path: "settings", element: <SettingsScreen /> }]);
  const region = await screen.findByRole("region", { name: "Mercury connection" });
  const grid = await within(region).findByRole("table", { name: "Mercury accounts" });
  return { grid, calls };
}
const rowOf = (grid: HTMLElement, name: string) => {
  const tr = within(grid).getByRole("rowheader", { name }).closest("tr");
  if (!tr) throw new Error(`no row ${name}`);
  return tr;
};

describe("Settings → Mercury connection → account mapping", () => {
  test("each Mercury account shows its last 4, what it maps to and its status in words", async () => {
    const { grid } = await table();
    const checking = rowOf(grid, "Mercury Checking");
    expect(checking).toHaveTextContent("3210");
    expect(within(checking).getByRole("combobox", { name: "Maps to for Mercury Checking" })).toHaveValue("sa-checking");
    expect(checking).toHaveTextContent("Amounts confirmed against 12 transactions already in your books");
    const card = rowOf(grid, "Mercury Credit");
    expect(card).toHaveTextContent("Card sync paused");
    expect(card).toHaveTextContent("3 have the same sign and 1 the opposite sign");
  });

  test("a card offers only card accounts, a bank account only free bank accounts, both Create new and Don't sync", async () => {
    const { grid } = await table();
    const cardOptions = within(within(rowOf(grid, "Mercury Credit")).getByRole("combobox"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(cardOptions).toEqual(["Mercury Credit", "Create new card account", "Don't sync"]);
    const savingsOptions = within(within(rowOf(grid, "Savings")).getByRole("combobox"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    // Mercury Checking already syncs from another Mercury account.
    expect(savingsOptions).toEqual([
      "Choose…",
      "Old Savings",
      "Create new checking account",
      "Create new savings account",
      "Don't sync",
    ]);
  });

  test("a suggestion is confirmed with one click, sending its source account", async () => {
    const { grid, calls } = await table();
    const savings = rowOf(grid, "Savings");
    expect(savings).toHaveTextContent("Suggested: Old Savings");
    await userEvent.click(within(savings).getByRole("button", { name: "Confirm Old Savings for Savings" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ sourceAccountId: "sa-savings-old" });
  });

  test("Don't sync and Create new send their choices", async () => {
    const { grid, calls } = await table();
    const select = within(rowOf(grid, "Savings")).getByRole("combobox");
    await userEvent.selectOptions(select, "Don't sync");
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1));
    await userEvent.selectOptions(select, "Create new savings account");
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
      { ignore: true },
      { create: { name: "Savings", kind: "savings" } },
    ]);
  });

  test("Check again re-runs sign detection for a paused card", async () => {
    const { grid, calls } = await table();
    await userEvent.click(within(rowOf(grid, "Mercury Credit")).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/mx-credit/detect-sign"))).toBe(true));
  });
});
