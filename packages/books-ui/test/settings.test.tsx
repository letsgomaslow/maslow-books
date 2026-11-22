import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type CloseChecklist, COMPANY_STORAGE_KEY, SettingsScreen } from "../src/index";
import { apiError, type Call, MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";
const DATA_NOTE = "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)";

function checklist(unreviewed: number, uncategorizedCarryOver = "0"): CloseChecklist {
  const counted = { amountCents: null, carryOverCents: null };
  const items: CloseChecklist["items"] = [
    { key: "unreviewed", label: "Transactions to review", count: unreviewed, ...counted, ok: unreviewed === 0 },
    { key: "openTasks", label: "Open cleanup tasks", count: 0, ...counted, ok: true },
    {
      key: "uncategorized",
      label: "Uncategorized balance",
      count: 0,
      amountCents: "0",
      carryOverCents: uncategorizedCarryOver,
      ok: true,
    },
    { key: "clearing", label: "Transfer clearing balance", count: 0, amountCents: "0", carryOverCents: "0", ok: true },
  ];
  return { date: "2026-10-31", currentCloseDate: "2025-12-31", items, canClose: unreviewed === 0 };
}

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
            { id: "t1", name: "Engineering", enabled: false },
            { id: "t2", name: "Sales", enabled: true },
          ],
        },
      ],
    },
    [`GET ${co}/close/checklist`]: checklist(1),
    [`POST ${co}/close`]: { closeDate: "2026-10-31" },
    [`POST ${co}/close/reopen`]: { closeDate: "2025-11-30" },
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/tags`]: { groups: [] },
    [`GET /api/companies/${MIRROR.id}/close/checklist`]: checklist(1),
    ...extra,
  };
}

const renderSettings = (routes = settingsRoutes()) =>
  renderInShell("/settings", routes, [
    { path: "settings", element: <SettingsScreen today={TODAY} /> },
    { path: "transactions", element: <p>Transactions screen</p> },
    { path: "cleanup-tasks", element: <p>Cleanup tasks screen</p> },
  ]);
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const location = () => screen.getByTestId("location").textContent ?? "";

async function openClose() {
  await userEvent.click(await screen.findByRole("button", { name: "Close books through…" }));
  return screen.findByRole("dialog", { name: "Close books" });
}
const item = (dialog: HTMLElement, label: string) => {
  const li = within(dialog).getByText(label).closest("li");
  if (!li) throw new Error(`no checklist item ${label}`);
  return li;
};

describe("Settings", () => {
  test("shows the company, its basis, data folder, close date and tags", async () => {
    renderSettings();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    const company = await screen.findByRole("region", { name: "Company" });
    for (const text of ["Working books", "Jan 1, 2025", "Cash", DATA_NOTE, "Dec 31, 2025"]) {
      expect(within(company).getByText(text)).toBeInTheDocument();
    }
    const tags = screen.getByRole("region", { name: "Tags" });
    expect(await within(tags).findByText("Department")).toBeInTheDocument();
    expect(within(tags).getByText("Engineering").closest("li")).toHaveTextContent("Engineering (disabled)");
    expect(within(tags).getByText("Sales").closest("li")).toHaveTextContent(/^Sales$/);
  });

  test("CloseDialog defaults to last month's end; a failing checklist shows ✗ and keeps Close disabled", async () => {
    renderSettings();
    const dialog = await openClose();
    expect(within(dialog).getByLabelText("Close books through")).toHaveValue("2026-10-31");
    await within(dialog).findByText("Transactions to review");
    const unreviewed = item(dialog, "Transactions to review");
    expect(unreviewed).toHaveTextContent("✗");
    expect(unreviewed).toHaveTextContent("Transactions to review 1");
    expect(item(dialog, "Open cleanup tasks")).toHaveTextContent("✓");
    expect(within(dialog).getByRole("button", { name: "Close books" })).toBeDisabled();
    await userEvent.click(within(unreviewed).getByRole("link", { name: "Review transactions" }));
    expect(await screen.findByText("Transactions screen")).toBeInTheDocument();
    expect(location()).toBe("/transactions?review=unreviewed&from=2026-01-01&to=2026-10-31");
  });

  test("with a passing checklist, Close books posts the date", async () => {
    const { calls } = renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Close books" });
    await waitFor(() => expect(close).toBeEnabled());
    await userEvent.click(close);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close`, body: { date: "2026-10-31" } }]),
    );
    expect(await screen.findByText("Books closed through Oct 31, 2026")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("a carry-over from closed periods is shown on its own line, links to Cleanup tasks and does not block", async () => {
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0, "123400") }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    const uncategorized = item(dialog, "Uncategorized balance");
    expect(uncategorized).toHaveTextContent(/^✓ Uncategorized balance 0/);
    const carry = within(uncategorized).getByText(/^Carried over from closed periods/);
    expect(carry).toHaveTextContent("Carried over from closed periods: 1,234.00 — fix with a correcting entry");
    expect(within(uncategorized).queryByRole("link", { name: "View uncategorized" })).not.toBeInTheDocument();
    // A zero carry-over shows nothing.
    expect(item(dialog, "Transfer clearing balance")).not.toHaveTextContent("Carried over");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close books" })).toBeEnabled());
    await userEvent.click(within(uncategorized).getByRole("link", { name: "View cleanup tasks" }));
    expect(await screen.findByText("Cleanup tasks screen")).toBeInTheDocument();
    expect(location()).toBe("/cleanup-tasks");
  });

  test("a refused close shows the server's message inline", async () => {
    renderSettings(
      settingsRoutes({
        [`GET ${co}/close/checklist`]: checklist(0),
        [`POST ${co}/close`]: apiError(409, "CLOSE_NOT_FORWARD", "2025-06-30 is not after the close date 2025-12-31"),
      }),
    );
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Close books" });
    await waitFor(() => expect(close).toBeEnabled());
    await userEvent.click(close);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "2025-06-30 is not after the close date 2025-12-31",
    );
  });

  test("Reopen period requires typing the date before it posts", async () => {
    const { calls } = renderSettings();
    await userEvent.click(await screen.findByRole("button", { name: "Reopen period" }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
    expect(within(dialog).getByLabelText("Keep books closed through")).toHaveValue("2025-11-30");
    const reopen = within(dialog).getByRole("button", { name: "Reopen" });
    expect(reopen).toBeDisabled();
    const confirm = within(dialog).getByLabelText("Type 2025-11-30 to confirm");
    await userEvent.type(confirm, "2025-11-3");
    expect(reopen).toBeDisabled();
    await userEvent.type(confirm, "0");
    expect(reopen).toBeEnabled();
    await userEvent.click(reopen);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close/reopen`, body: { date: "2025-11-30" } }]),
    );
  });

  test("closing the close and reopen dialogs (Cancel or Esc) returns focus to their trigger", async () => {
    renderSettings();
    const closeTrigger = await screen.findByRole("button", { name: "Close books through…" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(closeTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Close books" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(closeTrigger).toHaveFocus();
    }
    const reopenTrigger = screen.getByRole("button", { name: "Reopen period" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(reopenTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(reopenTrigger).toHaveFocus();
    }
  });

  test("the read-only mirror shows the checklist but no close or reopen", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderSettings();
    await userEvent.click(await screen.findByRole("button", { name: "View close checklist" }));
    const dialog = await screen.findByRole("dialog", { name: "Close checklist" });
    expect(await within(dialog).findByText("Transactions to review")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Close books" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen period" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close books through…" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });
});
