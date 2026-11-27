import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type BusinessProfile, COMPANY_STORAGE_KEY, SettingsScreen } from "../src/index";
import {
  apiError,
  type Call,
  MIRROR,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  noTaxMoneyRoutes,
  renderInShell,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";
const DATA_NOTE = "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)";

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

function settingsRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: {
      groups: [
        {
          id: "g1",
          name: "Department",
          tags: [
            { id: "t1", name: "Engineering", enabled: false, usageCount: 0 },
            { id: "t2", name: "Sales", enabled: true, usageCount: 3 },
          ],
        },
      ],
    },
    [`PUT ${co}/taxes-filed-through`]: (c: Call) => ({ taxesFiledThrough: (c.body as { date: string | null }).date }),
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: NO_PROFILE,
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`GET /api/companies/${MIRROR.id}/business-profile`]: NO_PROFILE,
    ...NO_AI_ROUTES,
    ...noTaxMoneyRoutes(WORKING.id),
    ...noTaxMoneyRoutes(MIRROR.id),
    ...extra,
  };
}

const renderSettings = (routes = settingsRoutes()) =>
  renderInShell("/settings", routes, [{ path: "settings", element: <SettingsScreen today={TODAY} /> }]);
/** Settings for the working books with taxes filed through `taxes`. */
const withTaxes = (taxes: string | null, extra: Record<string, unknown> = {}) =>
  settingsRoutes({ "GET /api/companies": [{ ...WORKING, taxesFiledThrough: taxes }, MIRROR], ...extra });
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
async function openTaxes() {
  await userEvent.click(await screen.findByRole("button", { name: "Change taxes filed through" }));
  return screen.findByRole("dialog", { name: "Taxes filed through" });
}
/** The Company section's "Taxes filed through" row (its `dt` and `dd`). */
async function taxesRow() {
  const company = await screen.findByRole("region", { name: "Company" });
  const row = within(company).getByText("Taxes filed through").closest("div");
  if (!row) throw new Error("no Taxes filed through row");
  return row;
}
const TAXES_NOTE = "Years up to this date can't be reopened. Update this each year after you file your taxes.";
describe("Settings", () => {
  test("no longer shows Month close or Tax money", async () => {
    renderSettings();
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    await screen.findByRole("region", { name: "Tags" });
    for (const name of ["Month close", "Tax money"])
      expect(screen.queryByRole("region", { name })).not.toBeInTheDocument();
    for (const name of ["Close books through…", "Reopen period", "View close checklist", "Edit tax money"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  test("the old /settings#tax-money address goes to the Tax money page", async () => {
    renderInShell("/settings#tax-money", settingsRoutes(), [
      { path: "settings", element: <SettingsScreen today={TODAY} /> },
      { path: "taxes/tax-money", element: <p>Tax money page</p> },
    ]);
    expect(await screen.findByText("Tax money page")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/taxes/tax-money");
  });

  test("shows the company, its basis, data folder, close date and tags", async () => {
    renderSettings();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const company = await screen.findByRole("region", { name: "Company" });
    for (const text of ["Working books", "Jan 1, 2025", "Cash", DATA_NOTE, "Dec 31, 2025"]) {
      expect(within(company).getByText(text)).toBeInTheDocument();
    }
    const tags = screen.getByRole("region", { name: "Tags" });
    expect(await within(tags).findByText("Department")).toBeInTheDocument();
    const engineering = within(tags).getByText("Engineering").closest("li") as HTMLElement;
    expect(engineering).toHaveTextContent("Disabled");
    expect(within(engineering).getByRole("checkbox", { name: "Enabled: Engineering" })).not.toBeChecked();
    const sales = within(tags).getByText("Sales").closest("li") as HTMLElement;
    expect(sales).not.toHaveTextContent("Disabled");
    expect(sales).toHaveTextContent("In use");
  });
});

describe("Taxes filed through", () => {
  test("the Company section shows Not set, with the explanation and a Change button", async () => {
    renderSettings();
    const row = await taxesRow();
    expect(within(row).getByText("Not set")).toBeInTheDocument();
    expect(within(row).getByText(TAXES_NOTE)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Change taxes filed through" })).toHaveTextContent("Change");
  });

  test("shows the date once set", async () => {
    renderSettings(withTaxes("2024-12-31"));
    const row = await taxesRow();
    await waitFor(() => expect(within(row).getByText("Dec 31, 2024")).toBeInTheDocument());
  });

  test("the Change dialog defaults to the last Dec 31 on or before the close date and saves with no typed date", async () => {
    const { calls } = renderSettings();
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveValue("2025-12-31");
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveAttribute("max", "2025-12-31");
    expect(within(dialog).queryByLabelText(/to confirm$/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2025-12-31" } },
      ]),
    );
    expect(await screen.findByText("Taxes filed through Dec 31, 2025")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("a mid-year close date defaults to the Dec 31 before it", async () => {
    renderSettings(settingsRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: "2026-03-31" }, MIRROR] }));
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveValue("2025-12-31");
  });

  test("moving the date later needs no typed confirmation", async () => {
    const { calls } = renderSettings(withTaxes("2024-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2024")).toBeInTheDocument());
    const dialog = await openTaxes();
    expect(within(dialog).queryByLabelText(/to confirm$/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2025-12-31" } },
      ]),
    );
  });

  test("moving the date earlier needs the current date typed before Save enables", async () => {
    const { calls } = renderSettings(withTaxes("2025-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    const field = within(dialog).getByLabelText("Taxes filed through");
    await userEvent.clear(field);
    await userEvent.type(field, "2024-12-31");
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const confirm = within(dialog).getByLabelText("Type 2025-12-31 to confirm");
    await userEvent.type(confirm, "2024-12-31");
    expect(save).toBeDisabled();
    await userEvent.clear(confirm);
    await userEvent.type(confirm, "2025-12-31");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2024-12-31" } },
      ]),
    );
  });

  test("clearing the date needs the current date typed, then posts null", async () => {
    const { calls } = renderSettings(withTaxes("2025-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Clear the date" }));
    expect(within(dialog).getByLabelText("Taxes filed through")).toBeDisabled();
    const clear = within(dialog).getByRole("button", { name: "Clear date" });
    expect(clear).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Type 2025-12-31 to confirm"), "2025-12-31");
    await userEvent.click(clear);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/taxes-filed-through`, body: { date: null } }]),
    );
  });

  test("a refused change shows the server's message inline", async () => {
    const message = "Taxes can only be marked filed through a closed period: no period is closed yet";
    renderSettings(
      settingsRoutes({ [`PUT ${co}/taxes-filed-through`]: apiError(409, "TAXES_FILED_AFTER_CLOSE", message) }),
    );
    const dialog = await openTaxes();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  test("Cancel or Esc closes the Change dialog and returns focus to Change", async () => {
    renderSettings();
    const trigger = await screen.findByRole("button", { name: "Change taxes filed through" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(trigger);
      const dialog = await screen.findByRole("dialog", { name: "Taxes filed through" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(trigger).toHaveFocus();
    }
  });

  test("the read-only mirror shows the value but no Change button", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderSettings();
    const row = await taxesRow();
    expect(within(row).getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change taxes filed through" })).not.toBeInTheDocument();
  });
});
