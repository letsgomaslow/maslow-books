import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type YearEndChecklist, YearEndScreen } from "../src/index";
import { ComingUp } from "../src/screens/home/ComingUp";
import { defaultRoutes, renderInShell, WORKING } from "./helpers";
import { NOT_READY, OWNER_PAY } from "./year-end-fixtures";

const co = `/api/companies/${WORKING.id}`;
const READY: YearEndChecklist = { ...NOT_READY, ready: true, items: NOT_READY.items.map((i) => ({ ...i, ok: true })) };

const renderYearEnd = (name: string | null, checklist: YearEndChecklist = READY) =>
  renderInShell(
    "/taxes/year-end?year=2026",
    {
      ...defaultRoutes(),
      [`GET ${co}/tax/year-end`]: checklist,
      [`GET ${co}/tax/money`]: { taxYear: 2026, accountantName: name, tracked: true, dates: [] },
    },
    [{ path: "taxes/year-end", element: <YearEndScreen today="2026-11-23" /> }],
  );

describe("the accountant's name in the app's sentences", () => {
  test("a named accountant replaces 'your CPA' and 'your tax professional' on Send to your accountant", async () => {
    renderYearEnd("Priya");
    expect(await screen.findByText("Everything Priya needs for the year, in one file.")).toBeInTheDocument();
    expect(screen.getByText("The books for 2026 are ready for Priya.")).toBeInTheDocument();
    // The page's own title is a place, not a sentence about them.
    expect(screen.getByRole("heading", { level: 1, name: "Send to your accountant" })).toBeInTheDocument();
    // A button holding the name may wrap (never truncated).
    expect(screen.getByRole("button", { name: "Download package for Priya" })).toHaveClass("mb-button--wrap");
    await userEvent.click(screen.getByRole("button", { name: "Download package for Priya" }));
    const dialog = await screen.findByRole("dialog", { name: "Package for Priya, 2026" });
    expect(within(dialog).getByText("Ready for Priya")).toBeInTheDocument();
    expect(within(dialog).getByText("Email this file to Priya.")).toBeInTheDocument();
    expect(within(dialog).getByText("A note to Priya saying what's done and what isn't")).toBeInTheDocument();
    expect(within(dialog).getByText("Every transaction for the year, for Priya's detail")).toBeInTheDocument();
  });

  test("with no name the same sentences say your accountant", async () => {
    renderYearEnd(null);
    expect(await screen.findByText("Everything your accountant needs for the year, in one file.")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    const dialog = await screen.findByRole("dialog", { name: "Package for your accountant, 2026" });
    expect(within(dialog).getByText("Email this file to your accountant.")).toBeInTheDocument();
  });

  test("the S-corp year-end questions are for the accountant by name; the core's title stays generic (ruling T25)", async () => {
    renderYearEnd("Priya", { ...READY, ownerPay: OWNER_PAY });
    expect(await screen.findByRole("heading", { level: 2, name: "Year-end questions for Priya" })).toBeInTheDocument();
    expect(screen.queryByText(/tax professional/)).not.toBeInTheDocument();
  });

  test("with no name the year-end questions are for your accountant", async () => {
    renderYearEnd(null, { ...READY, ownerPay: OWNER_PAY });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Year-end questions for your accountant" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tax professional/)).not.toBeInTheDocument();
  });

  test("Home's Coming up names the accountant on the year-end line", async () => {
    renderInShell(
      "/",
      {
        ...defaultRoutes(),
        [`GET ${co}/needs-you`]: {
          items: [{ kind: "cpaReady", taxYear: 2026, stepsLeft: 2 }],
          count: 1,
          syncedAt: null,
        },
        [`GET ${co}/tax/money`]: { taxYear: 2026, accountantName: "Priya", tracked: true, dates: [] },
      },
      [{ index: true, element: <ComingUp today="2026-11-23" readOnly={false} /> }],
    );
    expect(await screen.findByRole("link", { name: "Send to Priya: 2 steps left" })).toBeInTheDocument();
  });
});
