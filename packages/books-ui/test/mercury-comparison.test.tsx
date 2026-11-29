import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { MercuryComparisonScreen, type MercuryConnection, type ShadowReport } from "../src/index";
import { MIRROR, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const CONNECTED: MercuryConnection = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" };

const REPORT: ShadowReport = {
  compared: 3,
  agree: 2,
  disagree: 1,
  agreementPct: 66.7,
  frozenOn: null,
  pausedMessage: null,
  byMethod: [
    { mercuryMethod: "llmClassifier", oursSource: "uncategorized", n: 1, agree: 0 },
    { mercuryMethod: "rule", oursSource: "rule", n: 1, agree: 1 },
  ],
  rows: [
    {
      entryId: "e-figma",
      date: "2026-03-04",
      description: "Figma",
      amountCents: "-4050",
      locked: false,
      ours: {
        ledgers: [{ ledgerId: "l-uncat", name: "Uncategorized Cash Outflow", amountCents: "4050" }],
        source: "uncategorized",
        ruleName: null,
      },
      mercury: {
        ledgers: [{ ledgerId: "l-soft", name: "Software", amountCents: "4050" }],
        method: "llmClassifier",
        confidence: 0.82,
      },
      agree: false,
      decision: null,
    },
    {
      entryId: "e-coffee",
      date: "2026-03-03",
      description: "Blue Bottle Coffee",
      amountCents: "-1200",
      locked: true,
      ours: {
        ledgers: [{ ledgerId: "l-meals", name: "Meals", amountCents: "1200" }],
        source: "rule",
        ruleName: "Coffee",
      },
      mercury: {
        ledgers: [{ ledgerId: "l-meals", name: "Meals", amountCents: "1200" }],
        method: "rule",
        confidence: 1,
      },
      agree: true,
      decision: null,
    },
  ],
};

function routes(report: ShadowReport, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/mercury/connection`]: CONNECTED,
    [`GET ${co}/mercury/sync/status`]: {
      lastRun: null,
      lastOkAt: null,
      nextRunAfter: null,
      accounts: [],
      pendingReviewBatches: 0,
      reviewBatches: [],
      lastInvoiceSync: null,
    },
    [`GET ${co}/mercury/comparison`]: report,
    [`GET ${co}/ledgers`]: [],
    ...extra,
  };
}

const PATH = "/transactions/mercury-comparison";
const renderScreen = (r: Record<string, unknown>) =>
  renderInShell(PATH, r, [{ path: "transactions/mercury-comparison", element: <MercuryComparisonScreen /> }]);

describe("Mercury comparison", () => {
  test("one h1, the headline as text, the by-method table, and the rows with Agree as text", async () => {
    renderScreen(routes(REPORT));
    expect(await screen.findByRole("heading", { level: 1, name: "Mercury comparison" })).toBeInTheDocument();
    expect(await screen.findByText("We agree with Mercury Books on 66.7% of 3 transactions")).toBeInTheDocument();
    const byMethod = screen.getByRole("table", { name: "Agreement by method" });
    expect(within(byMethod).getByRole("row", { name: /llmClassifier Uncategorized 1 0/ })).toBeInTheDocument();
    const rows = screen.getByRole("table", { name: "Transactions compared" });
    const figma = within(rows).getByRole("row", { name: /Figma/ });
    expect(figma).toHaveTextContent("Uncategorized Cash Outflow (Uncategorized)");
    expect(figma).toHaveTextContent("Software (llmClassifier, 82%)");
    expect(figma).toHaveTextContent("Disagrees");
    expect(within(rows).getByRole("row", { name: /Blue Bottle/ })).toHaveTextContent("Meals (Rule: Coffee)");
  });

  test("Use Mercury's and Keep ours call their routes", async () => {
    const { calls } = renderScreen(
      routes(REPORT, {
        [`POST ${co}/mercury/comparison/e-figma/use-mercury`]: { entryId: "e-figma", decision: "useMercury" },
        [`POST ${co}/mercury/comparison/e-figma/keep-ours`]: { entryId: "e-figma", decision: "keepOurs" },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Use Mercury's for Figma" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep ours for Figma" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
        `${co}/mercury/comparison/e-figma/use-mercury`,
        `${co}/mercury/comparison/e-figma/keep-ours`,
      ]),
    );
  });

  test("a locked row offers the correcting entry instead of Use Mercury's", async () => {
    renderScreen(routes(REPORT));
    const link = await screen.findByRole("link", { name: "Fix in a later month for Blue Bottle Coffee" });
    expect(link).toHaveAttribute("href", "/cleanup-tasks?correct=e-coffee");
    expect(screen.queryByRole("button", { name: "Use Mercury's for Blue Bottle Coffee" })).toBeNull();
  });

  test("Make a rule opens a prefilled dialog and saves through POST /rules", async () => {
    const suggestion = {
      suggested: { name: "Figma", match: { descriptionContains: ["figma"] }, ledgerId: "l-uncat" },
    };
    const { calls } = renderScreen(
      routes(REPORT, {
        [`GET ${co}/entries/e-figma/rule-suggestion`]: suggestion,
        [`POST ${co}/rules`]: { id: "r1" },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Make a rule for Figma" }));
    const dialog = await screen.findByRole("dialog", { name: "Make a rule" });
    await waitFor(() => expect(within(dialog).getByLabelText("Rule name")).toHaveValue("Figma"));
    expect(within(dialog).getByLabelText("Description contains")).toHaveValue("figma");
    expect(within(dialog).getByRole("radio", { name: "Mercury's: Software" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rule" }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST" && c.path === `${co}/rules`);
      expect(post?.body).toEqual({ name: "Figma", match: { descriptionContains: ["figma"] }, ledgerId: "l-soft" });
    });
  });

  test("a paused comparison offers Pull again, which calls the Books pull (review I2)", async () => {
    const paused = { ...REPORT, pausedMessage: "Mercury Books didn't answer (404) on Mar 10, 2026." };
    const { calls } = renderScreen(
      routes(paused, { [`POST ${co}/mercury/books-pull`]: { fetched: 3, stopped: null } }),
    );
    expect(await screen.findByText("Mercury Books didn't answer (404) on Mar 10, 2026.")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Pull again" }));
    expect(await screen.findByText("Pulled 3 categorizations from Mercury Books.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === `${co}/mercury/books-pull`)).toBe(true);
  });

  test("after Mercury Books ends the comparison says it is final", async () => {
    renderScreen(routes({ ...REPORT, frozenOn: "2026-12-31" }));
    expect(
      await screen.findByText("Mercury Books ended on Dec 31, 2026; this comparison is final."),
    ).toBeInTheDocument();
  });

  test("the Money pills show Mercury comparison only while connected or once a comparison exists", async () => {
    renderScreen(routes(REPORT));
    const nav = await screen.findByRole("navigation", { name: "In this section" });
    const pill = await within(nav).findByRole("link", { name: "Mercury comparison" });
    expect(pill).toHaveAttribute("href", "/transactions/mercury-comparison");
    expect(pill).toHaveAttribute("aria-current", "page");
  });

  test("not connected and nothing compared: no nav entry", async () => {
    renderScreen(routes(REPORT, { [`GET ${co}/mercury/connection`]: NOT_CONNECTED }));
    await screen.findByRole("heading", { level: 1, name: "Mercury comparison" });
    expect(screen.queryByRole("link", { name: "Mercury comparison" })).toBeNull();
  });
});
