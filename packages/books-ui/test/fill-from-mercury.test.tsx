import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type BusinessProfile, type MercuryProfileSuggestion, SettingsScreen } from "../src/index";
import { type Call, MIRROR, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const PROFILE: BusinessProfile = {
  legalName: null,
  tradeName: "Old DBA",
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
const SUGGESTION: MercuryProfileSuggestion = {
  companyName: "Fictional Studio LLC",
  einToken: "opaque-token-abc",
  fields: [
    { field: "legalName", current: null, mercury: "Fictional Studio LLC", masked: false },
    { field: "tradeName", current: "Old DBA", mercury: "Fictional", masked: false },
    { field: "ein", current: null, mercury: "••-•••1234", masked: true },
    { field: "addressCity", current: null, mercury: "Exampleton", masked: false },
  ],
};

function routes(): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: PROFILE,
    [`GET ${co}/mercury/accounts`]: [],
    [`GET ${co}/source-accounts`]: [],
    [`GET ${co}/mercury/connection`]: { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" },
    [`GET ${co}/mercury/profile-suggestion`]: SUGGESTION,
    [`POST ${co}/mercury/profile-suggestion/apply`]: (c: Call) => ({
      applied: (c.body as { fields: string[] }).fields,
      companyName: null,
    }),
  };
}

async function openDialog() {
  const { calls } = renderInShell("/settings", routes(), [{ path: "settings", element: <SettingsScreen /> }]);
  const region = await screen.findByRole("region", { name: "Business details" });
  await userEvent.click(await within(region).findByRole("button", { name: "Fill from Mercury" }));
  const dialog = await screen.findByRole("dialog", { name: "Fill from Mercury" });
  await within(dialog).findByRole("table");
  return { dialog, calls };
}
const row = (dialog: HTMLElement, label: string) => {
  const tr = within(dialog).getByRole("rowheader", { name: label }).closest("tr");
  if (!tr) throw new Error(`no row ${label}`);
  return tr;
};

describe("Fill from Mercury", () => {
  test("a table of Field / Current / From Mercury; the EIN cell is masked; empty fields start checked", async () => {
    const { dialog } = await openDialog();
    const headers = within(dialog)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual(["Use", "Field", "Current", "From Mercury"]);
    expect(row(dialog, "EIN")).toHaveTextContent("••-•••1234");
    expect(dialog).not.toHaveTextContent("0001234");
    expect(within(row(dialog, "Legal business name")).getByRole("checkbox")).toBeChecked();
    expect(within(row(dialog, "Trade name (DBA)")).getByRole("checkbox")).not.toBeChecked();
    expect(row(dialog, "Trade name (DBA)")).toHaveTextContent("Old DBA");
    expect(dialog).toHaveTextContent("Fill these yourself");
    expect(dialog).toHaveTextContent("Legal structure");
    expect(
      within(dialog).getByRole("checkbox", { name: "Also rename this business to 'Fictional Studio LLC'" }),
    ).not.toBeChecked();
  });

  test("unchecked rows aren't sent; the EIN goes as its token; rename only when ticked", async () => {
    const { dialog, calls } = await openDialog();
    await userEvent.click(within(row(dialog, "City")).getByRole("checkbox"));
    await userEvent.click(
      within(dialog).getByRole("checkbox", { name: "Also rename this business to 'Fictional Studio LLC'" }),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Fill from Mercury" })).toBeNull());
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({
      fields: ["legalName", "ein"],
      renameCompany: true,
      einToken: "opaque-token-abc",
    });
  });

  test("without the EIN checked, no EIN token is sent", async () => {
    const { dialog, calls } = await openDialog();
    await userEvent.click(within(row(dialog, "EIN")).getByRole("checkbox"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      fields: ["legalName", "addressCity"],
      renameCompany: false,
    });
  });
});
