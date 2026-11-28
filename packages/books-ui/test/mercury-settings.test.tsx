import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test } from "vitest";
import { COMPANY_STORAGE_KEY, type MercuryConnection, type MercurySyncResult, SettingsScreen } from "../src/index";
import { AI_SETTINGS, apiError, type Call, MIRROR, NO_AI_ROUTES, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const DISCONNECTED: MercuryConnection = {
  connected: false,
  tokenLast4: null,
  org: null,
  syncStart: null,
  status: "notConnected",
  statusMessage: null,
  envFileExists: false,
  hasComparison: false,
};
const SAVED: MercuryConnection = { ...DISCONNECTED, connected: true, tokenLast4: "3456", status: "untested" };

function routes(connection: MercuryConnection, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: { registeredStates: [] },
    [`GET ${co}/mercury/accounts`]: [],
    [`GET ${co}/source-accounts`]: [],
    [`GET ${co}/mercury/connection`]: connection,
    [`PUT ${co}/mercury/token`]: SAVED,
    [`POST ${co}/mercury/token/import-env`]: { ...SAVED, tokenLast4: "9876", envFileExists: true },
    ...extra,
  };
}
/** Every mutation the cache still holds: its variables and state. */
const mutationStates = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => m.state);
const renderSettings = (r: Record<string, unknown>) =>
  renderInShell("/settings", r, [
    { path: "settings", element: <SettingsScreen today="2026-11-22" /> },
    { path: "questions", element: <p>Questions page</p> },
  ]);
const section = () => screen.findByRole("region", { name: "Mercury connection" });

describe("Settings → Mercury connection", () => {
  test("not connected: the status says so, and the token steps render in order with Read Only", async () => {
    renderSettings(routes(DISCONNECTED));
    const region = await section();
    await waitFor(() => expect(within(region).getByText("Not connected")).toBeInTheDocument());
    await userEvent.click(within(region).getByRole("button", { name: "Add token" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    const steps = within(dialog)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    expect(steps).toHaveLength(5);
    expect(steps[0]).toContain("Settings → API Tokens");
    expect(steps[0]).toContain("app.mercury.com/settings/tokens");
    expect(steps[1]).toContain("Create an API Token");
    expect(steps[2]).toContain("Read Only");
    expect(steps[2]).toContain("no IP allowlist");
    expect(steps[3]).toContain("secret-token:");
    expect(steps[4]).toContain("Paste it here");
    expect(dialog).toHaveTextContent(
      "Mercury deletes a token that goes unused for 45 days. Maslow Books syncs every day while it's open, which keeps the token in use.",
    );
  });

  test("the token field is a password field, never prefilled; saving shows ••••3456", async () => {
    let current = DISCONNECTED;
    const { calls } = renderSettings(
      routes(DISCONNECTED, {
        [`GET ${co}/mercury/connection`]: () => current,
        [`PUT ${co}/mercury/token`]: () => {
          current = SAVED;
          return SAVED;
        },
      }),
    );
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Add token" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    const field = within(dialog).getByLabelText("Mercury API token");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    await userEvent.type(field, "secret-token:TEST-abcdef123456");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save token" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Connect Mercury" })).toBeNull());
    expect(calls.find((c: Call) => c.method === "PUT")?.body).toEqual({ token: "secret-token:TEST-abcdef123456" });
    await waitFor(() => expect(region).toHaveTextContent("••••3456"));
    expect(region).not.toHaveTextContent("abcdef");
  });

  test("the pasted token leaves the mutation cache once the dialog closes", async () => {
    const { queryClient } = renderSettings(routes(DISCONNECTED));
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Add token" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    await userEvent.type(within(dialog).getByLabelText("Mercury API token"), "secret-token:TEST-abcdef123456");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save token" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Connect Mercury" })).toBeNull());
    await waitFor(() => expect(JSON.stringify(mutationStates(queryClient))).not.toContain("abcdef"));
    expect(mutationStates(queryClient).some((m) => m.variables !== undefined)).toBe(false);
  });

  test("saving a token starts a sync and says Connected. 2 accounts, 14 transactions waiting for your OK.", async () => {
    let current = DISCONNECTED;
    const synced = (posted: number, needsReview: number, id: string) => ({
      mercuryAccountId: id,
      name: id,
      status: "synced" as const,
      fetched: posted,
      posted,
      pending: 0,
      duplicates: 0,
      held: 0,
      needsReview,
    });
    const result: MercurySyncResult = {
      ok: true,
      accounts: [synced(9, 0, "m-chk"), synced(2, 3, "m-card")],
      errorCode: null,
      message: null,
      categorize: null,
    };
    const { calls } = renderSettings(
      routes(DISCONNECTED, {
        [`GET ${co}/mercury/connection`]: () => current,
        [`PUT ${co}/mercury/token`]: () => {
          current = SAVED;
          return SAVED;
        },
        [`POST ${co}/mercury/sync`]: result,
      }),
    );
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Add token" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    await userEvent.type(within(dialog).getByLabelText("Mercury API token"), "secret-token:TEST-abcdef123456");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save token" }));
    expect(
      await within(region).findByText("Connected. 2 accounts, 14 transactions waiting for your OK."),
    ).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`)).toEqual([
      `PUT ${co}/mercury/token`,
      `POST ${co}/mercury/sync`,
    ]);
    await userEvent.click(within(region).getByRole("button", { name: "See what needs you" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/questions$/));
  });

  test("the AI switch saves autoCategorize, in Settings → Mercury and in Settings → AI", async () => {
    const connected = { ...SAVED, status: "connected" as const };
    const { calls } = renderSettings(
      routes(connected, {
        ...NO_AI_ROUTES,
        "PUT /api/ai/settings": (c: Call) => ({ ...AI_SETTINGS, ...(c.body as object) }),
      }),
    );
    const region = await section();
    const mercurySwitch = await within(region).findByRole("switch", { name: "Categorize new transactions with AI" });
    expect(mercurySwitch).toBeChecked();
    const ai = await screen.findByRole("region", { name: "AI providers" });
    expect(await within(ai).findByRole("switch", { name: "Categorize new transactions with AI" })).toBeChecked();
    await userEvent.click(mercurySwitch);
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PUT" && c.path === "/api/ai/settings").map((c) => c.body)).toEqual([
        { autoCategorize: false },
      ]),
    );
  });

  test("a refused token shows the error, and is not kept in the mutation cache either", async () => {
    const { queryClient } = renderSettings(
      routes(DISCONNECTED, {
        [`PUT ${co}/mercury/token`]: apiError(422, "INVALID_TOKEN", "That doesn't look like a token"),
      }),
    );
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Add token" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Mercury" });
    await userEvent.type(within(dialog).getByLabelText("Mercury API token"), "TEST-abcdef123456-not-a-token");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save token" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("That doesn't look like a token");
    await waitFor(() => expect(JSON.stringify(mutationStates(queryClient))).not.toContain("abcdef"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(JSON.stringify(mutationStates(queryClient))).not.toContain("abcdef");
  });

  test("connected: status names the org and the masked token", async () => {
    const connected = { ...SAVED, status: "connected" as const, org: { id: "o1", name: "Fictional Studio LLC" } };
    renderSettings(routes(connected));
    const region = await section();
    await waitFor(() => expect(region).toHaveTextContent("Connected to Fictional Studio LLC · token ••••3456"));
  });

  test("the env import button shows only when the file exists, and its success gives the delete-after-Dec-28 advice", async () => {
    renderSettings(routes({ ...DISCONNECTED, envFileExists: true }));
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Import token from .env.local" }));
    await waitFor(() =>
      expect(region).toHaveTextContent(
        "Token saved to your Mac's Keychain. After the Dec 28 export run, delete maslow-books/.env.local (the export script still reads it until then).",
      ),
    );
  });

  test("a token imported from .env.local also starts the first sync and says Connected. …", async () => {
    const result: MercurySyncResult = {
      ok: true,
      accounts: [
        {
          mercuryAccountId: "m-chk",
          name: "Checking",
          status: "synced",
          fetched: 4,
          posted: 4,
          pending: 0,
          duplicates: 0,
          held: 0,
          needsReview: 1,
        },
      ],
      errorCode: null,
      message: null,
      categorize: null,
    };
    // Mocked routes only: the server's import route is never reached, nor any real .env.local.
    const imported = { ...SAVED, tokenLast4: "9876" };
    let current: MercuryConnection = { ...DISCONNECTED, envFileExists: true };
    const { calls } = renderSettings(
      routes(current, {
        [`GET ${co}/mercury/connection`]: () => current,
        [`POST ${co}/mercury/token/import-env`]: () => {
          current = imported;
          return imported;
        },
        [`POST ${co}/mercury/sync`]: result,
      }),
    );
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Import token from .env.local" }));
    expect(
      await within(region).findByText("Connected. 1 account, 5 transactions waiting for your OK."),
    ).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "See what needs you" })).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST ${co}/mercury/token/import-env`,
      `POST ${co}/mercury/sync`,
    ]);
  });

  test("no env file: no import button", async () => {
    renderSettings(routes(DISCONNECTED));
    const region = await section();
    await within(region).findByRole("button", { name: "Add token" });
    expect(within(region).queryByRole("button", { name: "Import token from .env.local" })).toBeNull();
  });

  it("says Test connection worked", async () => {
    const connected = { ...SAVED, status: "connected" as const, org: { id: "o1", name: "Fictional Studio LLC" } };
    const { calls } = renderSettings(routes(SAVED, { [`POST ${co}/mercury/connection/test`]: connected }));
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Test connection" }));
    expect(await within(region).findByRole("status")).toHaveTextContent("Connected. Mercury answered.");
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([`${co}/mercury/connection/test`]);
  });

  it("says Test connection failed in plain words, with Replace token", async () => {
    const refused = {
      ...SAVED,
      status: "unauthorized" as const,
      statusMessage: "Mercury answered 401: invalid_token",
    };
    renderSettings(routes(SAVED, { [`POST ${co}/mercury/connection/test`]: refused }));
    const region = await section();
    await userEvent.click(await within(region).findByRole("button", { name: "Test connection" }));
    const alert = await within(region).findByRole("alert");
    expect(alert).toHaveTextContent("Mercury stopped accepting the saved token.");
    expect(alert).not.toHaveTextContent("invalid_token");
    await userEvent.click(within(alert).getByRole("button", { name: "Replace token" }));
    expect(await screen.findByRole("dialog", { name: "Connect Mercury" })).toBeInTheDocument();
  });

  test("the mirror has no Mercury connection section", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const m = `/api/companies/${MIRROR.id}`;
    renderSettings({
      ...routes(DISCONNECTED),
      [`GET ${m}/tasks`]: [],
      [`GET ${m}/tags`]: { groups: [] },
      [`GET ${m}/business-profile`]: { registeredStates: [] },
    });
    await screen.findByRole("region", { name: "Your business" });
    expect(screen.queryByRole("region", { name: "Mercury connection" })).toBeNull();
    localStorage.clear();
  });
});
