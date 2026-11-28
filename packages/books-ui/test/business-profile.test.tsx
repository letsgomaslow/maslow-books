import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type BusinessProfile, COMPANY_STORAGE_KEY, SettingsScreen } from "../src/index";
import { type Call, MIRROR, MockReply, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const EMPTY: BusinessProfile = {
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
const PROFILE: BusinessProfile = {
  ...EMPTY,
  legalName: "Maslow AI LLC",
  legalStructure: "llc_single_member",
  ein: "12-3451234",
  formationState: "DE",
  dateFormed: "2024-02-29",
  registeredStates: ["CA", "DE"],
  naicsCode: "541511",
  addressStreet: "1 Market St",
  addressCity: "San Francisco",
  addressState: "CA",
  addressZip: "94105",
};
const TAX_NOTE = "Set this to get tax-ready reports.";

function routes(profile: BusinessProfile = PROFILE, put?: unknown): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: profile,
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`PUT ${co}/business-profile`]: put ?? ((c: Call) => ({ ...profile, ...(c.body as Partial<BusinessProfile>) })),
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/tags`]: { groups: [] },
    [`GET /api/companies/${MIRROR.id}/business-profile`]: profile,
  };
}
const renderSettings = (r = routes()) =>
  renderInShell("/settings", r, [{ path: "settings", element: <SettingsScreen today="2026-11-22" /> }]);
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const section = () => screen.findByRole("region", { name: "Your business" });
/** The `dd` of the row whose `dt` is `term`. */
function value(region: HTMLElement, term: string): HTMLElement {
  const dd = within(region).getByText(term, { selector: "dt" }).nextElementSibling;
  if (!(dd instanceof HTMLElement)) throw new Error(`no value for ${term}`);
  return dd;
}
async function openForm() {
  await userEvent.click(await screen.findByRole("button", { name: "Edit details" }));
  return screen.findByRole("dialog", { name: "Business details" });
}

describe("Business details", () => {
  test("says what the CPA needs at the top of the form", async () => {
    renderSettings();
    const form = await openForm();
    expect(
      within(form).getByText("Your CPA needs your legal name, tax ID and address. The rest is optional."),
    ).toBeVisible();
  });

  test("shows the saved details above the Connections section, with the EIN masked until shown", async () => {
    renderSettings();
    const region = await section();
    await waitFor(() => expect(value(region, "Legal business name")).toHaveTextContent("Maslow AI LLC"));
    expect(value(region, "Trade name (DBA)")).toHaveTextContent("Not set");
    expect(value(region, "Legal structure")).toHaveTextContent("LLC (one owner)");
    expect(value(region, "State of formation")).toHaveTextContent("Delaware");
    expect(value(region, "Date formed")).toHaveTextContent("Feb 29, 2024");
    expect(value(region, "Registered to do business in")).toHaveTextContent("California, Delaware");
    expect(value(region, "Business activity code (NAICS)")).toHaveTextContent("541511");
    expect(value(region, "Business address")).toHaveTextContent("1 Market St, San Francisco, CA 94105");
    expect(value(region, "Fiscal year end")).toHaveTextContent("Dec 31 (calendar year)");
    const connections = screen.getByRole("region", { name: "Connections" });
    expect(region.compareDocumentPosition(connections) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(value(region, "EIN")).toHaveTextContent("••-•••1234");
    expect(screen.queryByText("12-3451234")).not.toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Show EIN" }));
    expect(value(region, "EIN")).toHaveTextContent("12-3451234");
    await userEvent.click(within(region).getByRole("button", { name: "Hide EIN" }));
    expect(screen.queryByText("12-3451234")).not.toBeInTheDocument();
  });

  test.each([
    [null, "Not set"],
    ["unknown", "Not sure"],
  ] as const)("a tax classification of %s shows the tax-ready note", async (taxClassification, label) => {
    renderSettings(routes({ ...PROFILE, taxClassification }));
    const region = await section();
    await waitFor(() => expect(value(region, "Tax classification")).toHaveTextContent(label));
    expect(within(region).getByText(TAX_NOTE)).toBeInTheDocument();
  });

  test("a known tax classification shows its label and no note", async () => {
    renderSettings(routes({ ...PROFILE, taxClassification: "schedule_c" }));
    const region = await section();
    await waitFor(() =>
      expect(value(region, "Tax classification")).toHaveTextContent("Reported on owner's personal return (Schedule C)"),
    );
    expect(within(region).queryByText(TAX_NOTE)).not.toBeInTheDocument();
  });

  test("editing the tax classification saves only that field", async () => {
    const { calls } = renderSettings();
    const form = await openForm();
    const save = within(form).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(within(form).getByLabelText("Tax classification")).toHaveAccessibleDescription(
      /An LLC can elect to be taxed as an S corporation/,
    );
    await userEvent.selectOptions(within(form).getByLabelText("Tax classification"), "s_corp_1120s");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/business-profile`, body: { taxClassification: "s_corp_1120s" } },
      ]),
    );
    expect(await screen.findByText("Business details saved")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("an invalid EIN shows an inline error tied to the field and blocks Save", async () => {
    const { calls } = renderSettings();
    const form = await openForm();
    const ein = within(form).getByLabelText("EIN");
    await userEvent.clear(ein);
    await userEvent.type(ein, "12-34");
    expect(ein).toHaveAttribute("aria-invalid", "true");
    expect(ein).toHaveAccessibleDescription(/EIN must be 9 digits, written NN-NNNNNNN/);
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(ein, "56789");
    expect(ein).not.toHaveAttribute("aria-invalid");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/business-profile`, body: { ein: "12-3456789" } }]),
    );
  });

  test("a server field error is shown next to its field", async () => {
    const message = "Must be 200 characters or fewer";
    const refuse = new MockReply(400, {
      error: { code: "VALIDATION_ERROR", message, details: { issues: [{ path: "legalName", message }] } },
    });
    renderSettings(routes(PROFILE, refuse));
    const form = await openForm();
    const name = within(form).getByLabelText("Legal business name");
    await userEvent.type(name, " Holdings");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(name).toHaveAccessibleDescription(message));
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog", { name: "Business details" })).toBeInTheDocument();
  });

  test.each([
    ["registeredStates", "group", "Registered to do business in"],
    ["legalStructure", "combobox", "Legal structure"],
  ] as const)("a server error on %s is shown on that control", async (path, role, name) => {
    const message = "Refused by the server";
    const refuse = new MockReply(400, {
      error: { code: "VALIDATION_ERROR", message, details: { issues: [{ path, message }] } },
    });
    renderSettings(routes(PROFILE, refuse));
    const form = await openForm();
    await userEvent.type(within(form).getByLabelText("Trade name (DBA)"), "Maslow");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(within(form).getByRole(role, { name })).toHaveAccessibleDescription(new RegExp(message)),
    );
  });

  test("a server issue for an unknown field falls back to the form-level alert", async () => {
    const refuse = new MockReply(400, {
      error: { code: "VALIDATION_ERROR", message: "Bad", details: { issues: [{ path: "nickname", message: "Bad" }] } },
    });
    renderSettings(routes(PROFILE, refuse));
    const form = await openForm();
    await userEvent.type(within(form).getByLabelText("Trade name (DBA)"), "Maslow");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Bad");
    expect(within(form).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  test("registered states are a keyboard-operable checkbox list; saving sends the sorted codes", async () => {
    const { calls } = renderSettings();
    const form = await openForm();
    const group = within(form).getByRole("group", { name: "Registered to do business in" });
    expect(group).toHaveAccessibleDescription(
      "Include your formation state and any state where you registered as a foreign entity.",
    );
    expect(within(group).getByRole("checkbox", { name: "California" })).toBeChecked();
    within(group).getByRole("checkbox", { name: "New York" }).focus();
    await userEvent.keyboard(" ");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/business-profile`, body: { registeredStates: ["CA", "DE", "NY"] } },
      ]),
    );
  });

  test("clearing a field sends null; every control is labelled", async () => {
    const { calls } = renderSettings();
    const form = await openForm();
    for (const label of [
      "Legal business name",
      "Trade name (DBA)",
      "Legal structure",
      "State of formation",
      "Date formed",
      "Tax classification",
      "EIN",
      "D-U-N-S Number (optional)",
      "Business activity code (NAICS)",
      "Street",
      "City",
      "State",
      "ZIP code",
    ]) {
      expect(within(form).getByLabelText(label)).toBeInTheDocument();
    }
    await userEvent.clear(within(form).getByLabelText("Business activity code (NAICS)"));
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/business-profile`, body: { naicsCode: null } }]),
    );
  });

  test("Esc or Cancel closes the form and returns focus to Edit details", async () => {
    renderSettings();
    const trigger = await screen.findByRole("button", { name: "Edit details" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(trigger);
      const form = await screen.findByRole("dialog", { name: "Business details" });
      if (close === "cancel") await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(trigger).toHaveFocus();
    }
  });

  test("the read-only mirror shows the details but no Edit button", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderSettings();
    const region = await section();
    await waitFor(() => expect(value(region, "Legal business name")).toHaveTextContent("Maslow AI LLC"));
    expect(screen.queryByRole("button", { name: "Edit details" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  test("the form accepts dashes and shows the saved number", async () => {
    const { calls } = renderSettings(routes({ ...PROFILE, duns: "041234567" }));
    const region = await section();
    await waitFor(() => expect(value(region, "D-U-N-S Number")).toHaveTextContent("041234567"));
    const form = await openForm();
    const duns = within(form).getByLabelText("D-U-N-S Number (optional)");
    expect(duns).toHaveValue("041234567");
    await userEvent.clear(duns);
    await userEvent.type(duns, "12-345-6789");
    expect(duns).not.toHaveAttribute("aria-invalid");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/business-profile`, body: { duns: "123456789" } }]),
    );
  });

  test("a number pasted with an en dash or a minus sign is accepted and saved as 9 digits", async () => {
    const { calls } = renderSettings(routes({ ...PROFILE, duns: "041234567" }));
    const form = await openForm();
    const duns = within(form).getByLabelText("D-U-N-S Number (optional)");
    await userEvent.clear(duns);
    await userEvent.click(duns);
    await userEvent.paste("12\u2013345\u22126789");
    expect(duns).not.toHaveAttribute("aria-invalid");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/business-profile`, body: { duns: "123456789" } }]),
    );
  });

  test("a bad number shows the field error", async () => {
    const { calls } = renderSettings();
    const form = await openForm();
    const duns = within(form).getByLabelText("D-U-N-S Number (optional)");
    await userEvent.type(duns, "1234-5678");
    expect(duns).toHaveAttribute("aria-invalid", "true");
    expect(duns).toHaveAccessibleDescription(/D-U-N-S Number must be 9 digits/);
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(writes(calls)).toEqual([]);
  });

  test("an empty profile reads Not set throughout", async () => {
    renderSettings(routes(EMPTY));
    const region = await section();
    await waitFor(() => expect(value(region, "EIN")).toHaveTextContent("Not set"));
    expect(within(region).queryByRole("button", { name: "Show EIN" })).not.toBeInTheDocument();
    expect(value(region, "Registered to do business in")).toHaveTextContent("Not set");
    expect(value(region, "Business address")).toHaveTextContent("Not set");
    expect(value(region, "D-U-N-S Number")).toHaveTextContent("Not on file");
  });
});
