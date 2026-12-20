import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import { type BusinessProfile, COMPANY_STORAGE_KEY, SettingsScreen, STYLE_STORAGE_KEY } from "../src/index";
import {
  apiError,
  type Call,
  MIRROR,
  MockReply,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  noTaxMoneyRoutes,
  renderInShell,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";
const LOCATION = {
  booksFile: "/Users/o/maslow-books/.data/books.db",
  receiptsFolder: "/Users/o/maslow-books/.data/files",
};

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
    "GET /api/data-location": LOCATION,
    "POST /api/data-location/reveal": null,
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
  await userEvent.click(await screen.findByRole("button", { name: "Change return filed for" }));
  return screen.findByRole("dialog", { name: "Return filed" });
}
/** The Taxes section's "Return filed for" row (its `dt` and `dd`). */
async function taxesRow() {
  const taxes = await screen.findByRole("region", { name: "Taxes" });
  const row = within(taxes).getByText("Return filed for").closest("div");
  if (!row) throw new Error("no Return filed for row");
  return row;
}
const TAXES_NOTE = "Years up to this date can't be unlocked. Update this each year after you file your taxes.";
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

  test("orders sections and lists them at the top", async () => {
    renderSettings();
    await screen.findByRole("region", { name: "Your data" });
    await screen.findByRole("region", { name: "Taxes" });
    await screen.findByRole("region", { name: "Your business" });
    const names = ["Your business", "Look", "Connections", "Taxes", "Your accountant", "Tags", "Your data"];
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(names);
    const contents = screen.getByRole("navigation", { name: "On this page" });
    const links = within(contents).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(names);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/settings#your-business",
      "/settings#look",
      "/settings#connections",
      "/settings#taxes",
      "/settings#your-accountant",
      "/settings#tags",
      "/settings#your-data",
    ]);
    // Mercury then AI sit inside Connections, under the same ids Home links to.
    const connections = screen.getByRole("region", { name: "Connections" });
    expect(
      within(connections)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Mercury connection", "AI providers"]);
    expect(connections.querySelector("#mercury")).not.toBeNull();
    expect(connections.querySelector("#ai-providers")).not.toBeNull();
  });

  test("shows real paths with Copy and Show in Finder", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { calls } = renderSettings();
    const data = await screen.findByRole("region", { name: "Your data" });
    expect(await within(data).findByText(LOCATION.booksFile)).toBeInTheDocument();
    expect(within(data).getByText(LOCATION.receiptsFolder)).toBeInTheDocument();
    await userEvent.click(within(data).getByRole("button", { name: "Copy the path to your books" }));
    expect(writeText).toHaveBeenCalledWith(LOCATION.booksFile);
    await userEvent.click(within(data).getByRole("button", { name: "Show your receipts in Finder" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "POST", path: "/api/data-location/reveal", body: { which: "receiptsFolder" } },
      ]),
    );
  });

  test("points to Tax money's new home until Jan 31, 2027", async () => {
    const pointer = "Tax money is now under Taxes & CPA.";
    for (const [today, shown] of [
      ["2027-01-31", true],
      ["2027-02-01", false],
    ] as const) {
      const { router } = renderInShell("/settings", settingsRoutes(), [
        { path: "settings", element: <SettingsScreen today={today} /> },
      ]);
      await screen.findByRole("region", { name: "Taxes" });
      if (shown) expect(screen.getByRole("link", { name: pointer })).toHaveAttribute("href", "/taxes/tax-money");
      else expect(screen.queryByRole("link", { name: pointer })).not.toBeInTheDocument();
      router.dispose();
      cleanup();
    }
  });

  test("lists only the sections that are on the page", async () => {
    renderSettings();
    // Before the business loads, Your business and Taxes aren't there, so the contents list doesn't name them.
    const early = screen.getByRole("navigation", { name: "On this page" });
    expect(within(early).queryByRole("link", { name: "Your business" })).not.toBeInTheDocument();
    expect(within(early).queryByRole("link", { name: "Taxes" })).not.toBeInTheDocument();
    expect(
      within(early)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Look", "Connections", "Tags", "Your data"]);
    await screen.findByRole("region", { name: "Taxes" });
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(links).toHaveLength(7);
  });

  test("shows the business facts, locked-through date and tags", async () => {
    renderSettings();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const business = await screen.findByRole("region", { name: "Your business" });
    for (const text of ["Books locked through", "Jan 1, 2025", "Cash", "Dec 31, 2025"]) {
      expect(within(business).getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByText(/BOOKS_DATA_DIR/)).not.toBeInTheDocument();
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

const COACH_LINE = "Coach: plain words and guided steps, for business owners";
const CLASSIC_LINE = "Classic: sidebar and accounting names, for accountants and CPA firms";

describe("Settings: Look", () => {
  test("its words are plain", () => {
    for (const text of ["Look", "Coach", "Classic", COACH_LINE, CLASSIC_LINE])
      expect(findRetiredWords(text)).toEqual([]);
  });

  test("offers Coach and Classic, each with its line, Coach checked by default", async () => {
    renderSettings();
    const look = await screen.findByRole("region", { name: "Look" });
    const group = within(look).getByRole("group", { name: "Look" });
    const coach = within(group).getByRole("radio", { name: "Coach" });
    const classic = within(group).getByRole("radio", { name: "Classic" });
    expect(coach).toHaveAccessibleDescription(COACH_LINE);
    expect(classic).toHaveAccessibleDescription(CLASSIC_LINE);
    expect(coach).toHaveAttribute("name", "books-style");
    expect(classic).toHaveAttribute("name", "books-style");
    expect(coach).toBeChecked();
    expect(classic).not.toBeChecked();
  });

  test("choosing Classic stores it and shows the Books sidebar; choosing Coach brings the tabs back", async () => {
    renderSettings();
    const look = await screen.findByRole("region", { name: "Look" });
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    await userEvent.click(within(look).getByRole("radio", { name: "Classic" }));
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic");
    expect(await screen.findByRole("navigation", { name: "Books" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    const again = await screen.findByRole("region", { name: "Look" });
    expect(within(again).getByRole("radio", { name: "Classic" })).toBeChecked();
    await userEvent.click(within(again).getByRole("radio", { name: "Coach" }));
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("coach");
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
  });

  test("is there for the mirror too", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderSettings();
    // Wait for the mirror itself (Your business shows once it loads), then look for Look.
    await screen.findByRole("region", { name: "Your business" });
    const look = screen.getByRole("region", { name: "Look" });
    expect(within(look).getByRole("radio", { name: "Coach" })).toBeChecked();
    expect(within(look).getByRole("radio", { name: "Classic" })).toBeEnabled();
  });
});

describe("Return filed for", () => {
  test("the Taxes section shows Not set, with the explanation and a Change button", async () => {
    renderSettings();
    const row = await taxesRow();
    expect(within(row).getByText("Not set")).toBeInTheDocument();
    expect(within(row).getByText(TAXES_NOTE)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Change return filed for" })).toHaveTextContent("Change");
  });

  test("a date that isn't a year end reads Return filed through {date}", async () => {
    renderSettings(withTaxes("2025-06-30"));
    const taxes = await screen.findByRole("region", { name: "Taxes" });
    const row = (await within(taxes).findByText("Return filed through")).closest("div") as HTMLElement;
    expect(within(row).getByText("Jun 30, 2025")).toBeInTheDocument();
    expect(within(taxes).queryByText("Return filed for")).not.toBeInTheDocument();
  });

  test("shows the date once set", async () => {
    renderSettings(withTaxes("2024-12-31"));
    const row = await taxesRow();
    await waitFor(() => expect(within(row).getByText("2024")).toBeInTheDocument());
  });

  test("the Change dialog defaults to the last Dec 31 on or before the close date and saves with no typed date", async () => {
    const { calls } = renderSettings();
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Return filed through")).toHaveValue("2025-12-31");
    expect(within(dialog).getByLabelText("Return filed through")).toHaveAttribute("max", "2025-12-31");
    expect(within(dialog).queryByLabelText(/to confirm$/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2025-12-31" } },
      ]),
    );
    expect(await screen.findByText("Return filed for 2025")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("a mid-year date is accepted and the toast says Return filed through {date}", async () => {
    const { calls } = renderSettings(
      settingsRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: "2026-03-31" }, MIRROR] }),
    );
    const dialog = await openTaxes();
    const field = within(dialog).getByLabelText("Return filed through");
    await userEvent.clear(field);
    await userEvent.type(field, "2026-03-31");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2026-03-31" } },
      ]),
    );
    expect(await screen.findByText("Return filed through Mar 31, 2026")).toBeInTheDocument();
  });

  test("a mid-year close date defaults to the Dec 31 before it", async () => {
    renderSettings(settingsRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: "2026-03-31" }, MIRROR] }));
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Return filed through")).toHaveValue("2025-12-31");
  });

  test("moving the date later needs no typed confirmation", async () => {
    const { calls } = renderSettings(withTaxes("2024-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("2024")).toBeInTheDocument());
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
    await waitFor(async () => expect(within(await taxesRow()).getByText("2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    const field = within(dialog).getByLabelText("Return filed through");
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
    await waitFor(async () => expect(within(await taxesRow()).getByText("2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Clear the date" }));
    expect(within(dialog).getByLabelText("Return filed through")).toBeDisabled();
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
    const trigger = await screen.findByRole("button", { name: "Change return filed for" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(trigger);
      const dialog = await screen.findByRole("dialog", { name: "Return filed" });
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
    expect(screen.queryByRole("button", { name: "Change return filed for" })).not.toBeInTheDocument();
  });
});

describe("Settings: Your accountant", () => {
  const name = () => screen.findByRole("textbox", { name: "Name (optional)" });
  const nameRoutes = (saved: string | null, extra: Record<string, unknown> = {}) => {
    const settings = { taxYear: 2026, taxAccountId: null, rate: null, accountantName: saved, amounts: [] };
    return settingsRoutes({
      [`GET ${co}/tax/money/settings`]: () => settings,
      [`PUT ${co}/tax/money/settings`]: (c: Call) => {
        Object.assign(settings, c.body);
        return settings;
      },
      ...extra,
    });
  };

  test("Settings saves the accountant's name and the preview line updates", async () => {
    const { calls } = renderSettings(nameRoutes(null));
    const field = await name();
    expect(field).toHaveAttribute("placeholder", "For example, Priya");
    expect(field).toHaveAttribute("maxlength", "60");
    expect(
      screen.getByText("Name only. The app never contacts your accountant; you send the package yourself."),
    ).toBeInTheDocument();
    const preview = screen.getByTestId("accountant-preview");
    expect(preview).toHaveTextContent(
      'The app will say "your accountant\'s estimate" and "a question for your accountant".',
    );
    await userEvent.type(field, "Priya");
    expect(preview).toHaveTextContent('The app will say "Priya\'s estimate" and "a question for Priya".');
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes(calls).filter((c) => c.path === `${co}/tax/money/settings`)).toHaveLength(1));
    expect(writes(calls).find((c) => c.path === `${co}/tax/money/settings`)?.body).toEqual({
      taxYear: 2026,
      accountantName: "Priya",
    });
    expect(await screen.findByText("Your accountant's name saved")).toBeInTheDocument();
    // The preview keeps the new name through the refetch (it never flips back to the old one).
    expect(screen.getByTestId("accountant-preview")).toHaveTextContent("Priya's estimate");
    expect(await name()).toHaveValue("Priya");
  });

  test("clearing the name saves null and Save waits for a change", async () => {
    const { calls } = renderSettings(nameRoutes("Priya"));
    const field = await name();
    await waitFor(() => expect(field).toHaveValue("Priya"));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls).find((c) => c.path === `${co}/tax/money/settings`)?.body).toEqual({
        taxYear: 2026,
        accountantName: null,
      }),
    );
  });

  test("a refused name shows the message beside the field", async () => {
    renderSettings(
      nameRoutes(null, {
        [`PUT ${co}/tax/money/settings`]: new MockReply(400, {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid",
            details: { issues: [{ path: "accountantName", message: "Enter up to 60 characters" }] },
          },
        }),
      }),
    );
    await userEvent.type(await name(), "Priya");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter up to 60 characters")).toBeInTheDocument();
  });

  test("a 60-character name wraps in the preview line", async () => {
    renderSettings(nameRoutes("W".repeat(60)));
    const preview = await screen.findByTestId("accountant-preview");
    await waitFor(() => expect(preview).toHaveTextContent("W".repeat(60)));
    expect(preview).toHaveClass("mb-settings__preview");
    const css = readFileSync(resolve(__dirname, "../src/theme/app.css"), "utf8");
    const rule = /\.mb-settings__preview\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("overflow-wrap: anywhere");
    expect(rule).not.toContain("nowrap");
  });

  test("on the mirror the name field is read-only with the existing note", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mi = `/api/companies/${MIRROR.id}`;
    renderSettings(
      settingsRoutes({
        [`GET ${mi}/tax/money/settings`]: {
          taxYear: 2026,
          taxAccountId: null,
          rate: null,
          accountantName: "Priya",
          amounts: [],
        },
      }),
    );
    const field = await name();
    expect(field).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(
      screen.getByText("This is a read-only copy, so your accountant's name can't be changed here."),
    ).toBeInTheDocument();
  });
});
