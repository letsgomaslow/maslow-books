import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { loadState, screenError } from "../src/components/loadState";
import { ApiError, ReceiptsScreen, type Task, TasksScreen } from "../src/index";
import { apiError, defaultRoutes, renderInShell, WORKING } from "./helpers";

// The hard case "a server that stops mid-session: data on screen stays, one banner" (spec H3, final review I1).

const co = `/api/companies/${WORKING.id}`;
const BANNER = "Can't reach Maslow Books. It may have stopped.";

const CLEARING: Task = {
  id: "t-clearing",
  companyId: WORKING.id,
  kind: "clearingBalanceNonZero",
  status: "open",
  periodDate: "2026-02-28",
  title: "Transfers that don't match up: Transfers",
  detail: { amountCents: "15000", ledgerName: "Transfers Between Accounts", priorPeriod: false },
  journalEntryId: null,
  ledgerId: "l-transfers",
  createdAt: "2026-11-20T10:00:00Z",
  resolvedAt: null,
  entryDescription: null,
  ledgerName: "Transfers Between Accounts",
  priorPeriod: false,
};

const unreachable = () => {
  throw new TypeError("Failed to fetch");
};

const tasksAt = (tasks: unknown) =>
  renderInShell("/cleanup-tasks", { ...defaultRoutes(), [`GET ${co}/tasks`]: tasks }, [
    { path: "cleanup-tasks", element: <TasksScreen /> },
  ]);

describe("a screen's load when the server stops", () => {
  it("keeps the data on screen after a failed refetch, with the banner as the only alert", async () => {
    let down = false;
    const { queryClient } = tasksAt(() => (down ? unreachable() : [CLEARING]));
    const group = await screen.findByRole("region", { name: "Transfers that don't match up" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    down = true;
    await act(() => queryClient.refetchQueries({ type: "active" }));
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent(BANNER);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(group).toBeInTheDocument();
    expect(within(group).getByText(/Transfers Between Accounts/)).toBeInTheDocument();
    expect(screen.queryByText(/Could not load tasks/)).not.toBeInTheDocument();
  });

  it("a first load that can't reach the server shows the loading line, never the empty sentence", async () => {
    tasksAt(unreachable);
    expect(await screen.findByRole("alert")).toHaveTextContent(BANNER);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Loading tasks…")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing to fix/)).not.toBeInTheDocument();
  });

  it("the same on Receipts: no 'No receipts yet' while the server is down", async () => {
    renderInShell(
      "/receipts",
      {
        ...defaultRoutes(),
        [`GET ${co}/receipts`]: unreachable,
      },
      [{ path: "receipts", element: <ReceiptsScreen /> }],
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(BANNER);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Loading receipts…")).toBeInTheDocument();
    expect(screen.queryByText(/No receipts/)).not.toBeInTheDocument();
  });

  it("any other failure keeps the screen's own alert", async () => {
    tasksAt(apiError(500, "INTERNAL", "The tasks broke"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load tasks: The tasks broke");
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
  });
});

describe("loadState", () => {
  const down = new ApiError(0, "UNREACHABLE", "x");
  const broke = new ApiError(500, "INTERNAL", "broke");

  it("data of its own is ready, whatever the error", () => {
    expect(loadState({ data: [1], error: null })).toEqual({ kind: "ready", data: [1] });
    expect(loadState({ data: [1], error: down })).toEqual({ kind: "ready", data: [1] });
    expect(loadState({ data: [1], error: broke })).toEqual({ kind: "ready", data: [1] });
  });

  it("no data: loading while it loads or the server can't be reached, failed on any other error", () => {
    expect(loadState({ data: undefined, error: null })).toEqual({ kind: "loading" });
    expect(loadState({ data: undefined, error: down })).toEqual({ kind: "loading" });
    expect(loadState({ data: undefined, error: broke })).toEqual({ kind: "failed", error: broke });
  });

  it("placeholder data (another filter's) shows while loading, but a real failure wins", () => {
    expect(loadState({ data: 3, error: null, isPlaceholderData: true })).toEqual({ kind: "ready", data: 3 });
    expect(loadState({ data: 3, error: down, isPlaceholderData: true })).toEqual({ kind: "ready", data: 3 });
    expect(loadState({ data: 3, error: broke, isPlaceholderData: true })).toEqual({ kind: "failed", error: broke });
  });

  it("screenError is the failed error only", () => {
    expect(screenError({ data: undefined, error: broke })).toBe(broke);
    expect(screenError({ data: undefined, error: down })).toBeNull();
    expect(screenError({ data: 1, error: broke })).toBeNull();
  });
});
