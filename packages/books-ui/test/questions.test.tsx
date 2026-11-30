import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, test } from "vitest";
import {
  type ApproveGroup,
  AppShell,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type NeedsYou,
  type NeedsYouItem,
  QuestionsScreen,
  type RowGroup,
} from "../src/index";
import { apiError, type Call, defaultRoutes, LocationProbe, ledgerNode, MIRROR, mockFetch, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

/** Nothing needs the owner; the last good sync finished Nov 26 at 9:02 local time. */
const CAUGHT_UP: NeedsYou = { items: [], count: 0, syncedAt: "2026-11-26T09:02:00" };

// ---------- Needs you ----------

const group = (over: Partial<RowGroup> & Pick<RowGroup, "key" | "label" | "entryIds">): RowGroup => ({
  direction: "out",
  count: over.entryIds.length,
  totalCents: "-1000",
  date: null,
  locked: false,
  ...over,
});
const approveGroup = (
  over: Partial<ApproveGroup> & Pick<ApproveGroup, "key" | "label" | "entryIds" | "source">,
): ApproveGroup => ({
  ledgerId: "software",
  ledgerName: "Software and Subscriptions",
  invoiceId: null,
  invoiceNumber: null,
  ...group(over),
  ...over,
});

const GOOGLE = approveGroup({
  key: "GOOGLE",
  label: "GOOGLE",
  source: "aiUnsure",
  entryIds: ["g1", "g2", "g3"],
  totalCents: "-3600",
});
const ZOOM = approveGroup({
  key: "ZOOM",
  label: "ZOOM",
  source: "sameAsLast",
  entryIds: ["z1"],
  totalCents: "-1499",
  date: "2026-11-03",
});
const ADOBE = approveGroup({
  key: "ADOBE",
  label: "ADOBE",
  source: "rule",
  entryIds: ["a1"],
  totalCents: "-5999",
  date: "2025-12-12",
  locked: true,
});
const COFFEE = group({
  key: "BLUE BOTTLE",
  label: "BLUE BOTTLE",
  entryIds: ["c1"],
  totalCents: "-750",
  date: "2026-11-02",
});

/** One of every kind, in the engine's order. */
const EVERY_KIND: NeedsYouItem[] = [
  {
    kind: "syncProblem",
    code: "UNAUTHORIZED",
    message: "Mercury didn't accept the saved token.",
    fix: "replaceToken",
    mercuryAccountId: null,
  },
  { kind: "aiNote", code: "RATE_LIMITED" },
  { kind: "continueImport", batchId: "b-7", name: "Mercury: Checking", rows: 3 },
  { kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" },
  {
    kind: "booksNotBank",
    sourceAccountId: "sa-chk",
    accountName: "Mercury Checking",
    endDate: "2025-12-31",
    booksCents: "94250",
    bankCents: "-100",
    changedAfterMatch: false,
  },
  {
    kind: "toFix",
    taskId: "t-1",
    taskKind: "debtWithoutOrigination",
    title: "Debt with no recorded borrowing",
    journalEntryId: null,
    ledgerId: "debt",
    periodDate: "2026-10-01",
    priorPeriod: false,
  },
  {
    kind: "matchPayment",
    bankTransactionId: "bt-9",
    entryId: "e-9",
    invoiceId: "inv-2",
    invoiceNumber: "INV-0002",
    amountCents: "125000",
  },
  { kind: "checkAndApprove", total: 5, groups: [GOOGLE, ZOOM, ADOBE] },
  { kind: "needsCategory", total: 1, groups: [COFFEE] },
  { kind: "readyToLock", month: "2026-11", through: "2026-11-30" },
  { kind: "cpaReady", taxYear: 2025, stepsLeft: 3 },
];
const needsYou = (items: NeedsYouItem[]): NeedsYou => ({ items, count: items.length, syncedAt: CAUGHT_UP.syncedAt });

const TODAY = "2026-12-05";
/** `/questions` (inside the shell, as in the app) with `extra` answering the API; every list is empty unless set. */
function renderQuestions(extra: Record<string, unknown> = {}, path = "/questions") {
  const mocked = mockFetch({ ...defaultRoutes(), [`GET ${co}/needs-you`]: CAUGHT_UP, ...extra });
  const urls: URL[] = [];
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(new URL(String(input), "http://localhost"));
    return mocked.fetch(input, init);
  }) as typeof globalThis.fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <AppShell>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [
          { index: true, element: <p>Home screen</p> },
          { path: "questions", element: <QuestionsScreen today={TODAY} /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { urls, calls: mocked.calls };
}

/** Questions with `items` on the Needs you list. */
function renderNeedsYou(items: NeedsYouItem[], extra: Record<string, unknown> = {}) {
  return renderQuestions({ [`GET ${co}/needs-you`]: needsYou(items), ...extra });
}
const card = (name: string) => screen.findByRole("region", { name });
const needsYouCard = () => card("Needs you");
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
/** The list item holding `text` (an item's line, or a group's payee). */
function itemWith(region: HTMLElement, text: string | RegExp): HTMLElement {
  const li = within(region).getByText(text).closest("li");
  if (!li) throw new Error(`no list item for ${String(text)}`);
  return li;
}

describe("Questions → Needs you", () => {
  test("a ? beside Waiting for your OK opens its meaning", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "What does Waiting for your OK mean?" }));
    const note = within(region).getByRole("note", { name: "Waiting for your OK" });
    expect(note).toHaveTextContent("New transactions the app has sorted, waiting for you to approve");
    expect(within(note).getByRole("link")).toHaveAttribute("href", "/help#words-waiting-for-your-ok");
  });

  test("the counts are all-time: Needs you never asks for Home's period", async () => {
    const { urls } = renderQuestions(
      { [`GET ${co}/needs-you`]: needsYou(EVERY_KIND) },
      "/questions?from=2026-01-01&to=2026-01-31",
    );
    await within(await needsYouCard()).findByText("5 waiting for your OK: check and approve");
    const asked = urls.filter((u) => u.pathname === `${co}/needs-you`);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.map((u) => u.search)).toEqual(asked.map(() => ""));
  });

  test("lists items in the engine's order with the spec's words", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    const lines = [
      "Mercury stopped accepting the saved token.",
      "AI couldn't categorize this time (the AI provider is busy or over its limit). These are below as 'Needs a category'.",
      "Continue where you left off: Mercury: Checking, 3 rows",
      "New in Mercury: Mercury Savings",
      "Mercury Checking, December 2025: books $942.50, bank -$1.00",
      "Debt with no recorded borrowing",
      "Match a payment to an invoice",
      "5 waiting for your OK: check and approve",
      "1 need a category",
      "Ready for your accountant: 3 steps left",
    ];
    await within(region).findByText(lines[0] ?? "");
    const text = region.textContent ?? "";
    const at = lines.map((l) => text.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    const link = (name: string | RegExp) => within(region).getByRole("link", { name });
    expect(link("Replace token")).toHaveAttribute("href", "/settings#mercury");
    expect(link("Continue where you left off: Mercury: Checking, 3 rows")).toHaveAttribute("href", "/import/b-7");
    expect(within(region).getByRole("button", { name: "Don't sync Mercury Savings" })).toBeInTheDocument();
    expect(link("Fix Mercury Checking, December 2025")).toHaveAttribute(
      "href",
      "/reconciliation?account=sa-chk&year=2025&end=2025-12-31",
    );
    expect(link("Add the loan: Debt with no recorded borrowing")).toHaveAttribute("href", "/accounts?add=loan");
    expect(link("Ready for your accountant: 3 steps left")).toHaveAttribute("href", "/taxes/year-end?year=2025");
  });

  test("repeated controls each have their own accessible name, containing the visible words", async () => {
    const twin = approveGroup({ key: "SLACK", label: "SLACK", source: "ai", entryIds: ["s1", "s2", "s3"] });
    const items = EVERY_KIND.map((i) =>
      i.kind === "checkAndApprove" ? { ...i, total: 8, groups: [GOOGLE, twin, ZOOM, ADOBE] } : i,
    );
    renderNeedsYou(items);
    const region = await needsYouCard();
    await within(region).findByText("SLACK");
    const controls = [...within(region).queryAllByRole("button"), ...within(region).queryAllByRole("link")];
    const names = controls.map((c) => c.getAttribute("aria-label") ?? c.textContent ?? "");
    expect(new Set(names).size).toBe(names.length);
    // WCAG 2.5.3: a name that differs from the visible words still contains them.
    for (const c of controls.filter((el) => el.hasAttribute("aria-label"))) {
      expect(c.getAttribute("aria-label")).toContain(c.textContent ?? "");
    }
    expect(within(region).getByRole("button", { name: "Approve 3 from SLACK" })).toHaveTextContent("Approve 3");
  });

  test("each group shows payee, count, total, category and source; one row shows its date", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    const google = itemWith(region, "GOOGLE");
    expect(google).toHaveTextContent("3 rows");
    expect(google).toHaveTextContent("-36.00");
    expect(google).toHaveTextContent("Software and Subscriptions");
    expect(google).toHaveTextContent("AI · not sure");
    expect(within(google).getByRole("button", { name: "Approve 3 from GOOGLE" })).toBeInTheDocument();
    expect(within(google).getByRole("button", { name: "Change GOOGLE" })).toBeInTheDocument();
    const zoom = itemWith(region, "ZOOM");
    expect(zoom).toHaveTextContent("Same as last time");
    expect(zoom).toHaveTextContent("Nov 3, 2026");
    expect(itemWith(region, "ADOBE")).toHaveTextContent("Your rule");
  });

  test("Approve 3 sends the group's entry ids", async () => {
    const { calls } = renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 3 } });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "POST", path: `${co}/entries/review`, body: { entryIds: ["g1", "g2", "g3"], status: "reviewed" } },
      ]),
    );
  });

  test("Approve all sends every waiting entry id outside a locked month", async () => {
    const { calls } = renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 4 } });
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "Approve all 4" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/review`,
          body: { entryIds: ["g1", "g2", "g3", "z1"], status: "reviewed" },
        },
      ]),
    );
  });

  test("a locked group shows the locked note and no buttons", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await within(region).findByText("ADOBE");
    const adobe = itemWith(region, "ADOBE");
    expect(adobe).toHaveTextContent("In a locked month. Unlock to change");
    expect(within(adobe).queryAllByRole("button")).toEqual([]);
  });

  test("picking a category for a group saves it in one call; Saved. Undo takes it back", async () => {
    const picked = {
      prior: [
        { entryId: "c1", splits: [{ ledgerId: "unc", amountCents: "750" }], method: null, reviewStatus: "unreviewed" },
      ],
      ruleId: null,
    };
    const { calls } = renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/categorize`]: picked,
      [`POST ${co}/entries/categorize/undo`]: undefined,
    });
    const region = await needsYouCard();
    await within(region).findByText("BLUE BOTTLE");
    await userEvent.type(within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" }), "Meals");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/categorize`,
          body: { entryIds: ["c1"], ledgerId: "meals", makeRule: false },
        },
      ]),
    );
    // The amounts are the server's to work out: Home reads no entry to pick a category.
    expect(calls.some((c) => c.path.startsWith(`${co}/entries/c1`))).toBe(false);
    const toast = (await screen.findByText("Saved.")).closest(".mb-toast") as HTMLElement;
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({ method: "POST", path: `${co}/entries/categorize/undo`, body: picked }),
    );
  });

  test("[Change] with Always do this sends makeRule; Undo sends the prior rows and the rule", async () => {
    const picked = {
      prior: ["g1", "g2", "g3"].map((entryId) => ({
        entryId,
        splits: [{ ledgerId: "software", amountCents: "1200" }],
        method: "auto-ai-unsure",
        reviewStatus: "unreviewed",
      })),
      ruleId: "r-9",
    };
    const { calls } = renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [
        ledgerNode("software", "54020", "Software", "expense"),
        ledgerNode("meals", "60300", "Meals", "expense"),
      ],
      [`POST ${co}/entries/categorize`]: picked,
      [`POST ${co}/entries/categorize/undo`]: undefined,
    });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    const google = itemWith(region, "GOOGLE");
    await userEvent.click(within(google).getByRole("button", { name: "Change GOOGLE" }));
    // "Always do this" is ticked first: a pick saves at once.
    await userEvent.click(within(google).getByRole("checkbox", { name: "Always do this for GOOGLE" }));
    await userEvent.type(within(google).getByRole("combobox", { name: "Category for GOOGLE" }), "Meals");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/entries/categorize`,
          body: { entryIds: ["g1", "g2", "g3"], ledgerId: "meals", makeRule: true },
        },
      ]),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({ method: "POST", path: `${co}/entries/categorize/undo`, body: picked }),
    );
  });

  test("a refused pick shows the server's reason and leaves the picker empty", async () => {
    renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/categorize`]: apiError(409, "CLOSED_PERIOD", "The entry is in a closed period"),
    });
    const region = await needsYouCard();
    await within(region).findByText("BLUE BOTTLE");
    const picker = within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" });
    await userEvent.type(picker, "Meals");
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not change BLUE BOTTLE: The entry is in a closed period",
    );
    await waitFor(() =>
      expect(within(region).getByRole("combobox", { name: "Category for BLUE BOTTLE" })).toHaveValue(""),
    );
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  test("an invoice match names and links its invoice and offers only Approve; a transfer match keeps Change (M2)", async () => {
    const paid = approveGroup({
      key: "ACME",
      label: "ACME",
      source: "matched",
      entryIds: ["m1"],
      direction: "in",
      invoiceId: "inv-8",
      invoiceNumber: "INV-0008",
    });
    const moved = approveGroup({ key: "SAVINGS", label: "SAVINGS", source: "matched", entryIds: ["t1"] });
    const items = EVERY_KIND.map((i) => (i.kind === "checkAndApprove" ? { ...i, groups: [paid, moved] } : i));
    renderNeedsYou(items);
    const region = await needsYouCard();
    await within(region).findByText("ACME");
    const acme = itemWith(region, "ACME");
    expect(within(acme).getByRole("link", { name: "Matched to invoice INV-0008" })).toHaveAttribute(
      "href",
      "/invoices?invoice=inv-8",
    );
    expect(within(acme).getByRole("button", { name: "Approve 1 from ACME" })).toBeInTheDocument();
    expect(within(acme).queryByRole("button", { name: /Change/ })).not.toBeInTheDocument();
    const savings = itemWith(region, "SAVINGS");
    expect(savings).toHaveTextContent("Matched");
    expect(within(savings).queryByRole("link", { name: /invoice/ })).toBeNull();
    expect(within(savings).getByRole("button", { name: "Change SAVINGS" })).toBeInTheDocument();
  });

  test("a task fix in a locked month is Fix in a later month; Mercury's change opens its row on To fix (I3)", async () => {
    const items: NeedsYouItem[] = [
      {
        kind: "toFix",
        taskId: "t-2",
        taskKind: "mercuryChangedAfterPost",
        title: "Mercury changed ACME",
        journalEntryId: "e-2",
        ledgerId: null,
        periodDate: "2026-11-03",
        priorPeriod: false,
      },
      {
        kind: "toFix",
        taskId: "t-3",
        taskKind: "mercuryChangedAfterPost",
        title: "Mercury changed OLD CO",
        journalEntryId: "e-3",
        ledgerId: null,
        periodDate: "2025-10-03",
        priorPeriod: true,
      },
      {
        kind: "toFix",
        taskId: "t-4",
        taskKind: "automatedEquityCategorization",
        title: "Owner draw by a rule",
        journalEntryId: "e-4",
        ledgerId: null,
        periodDate: "2025-10-05",
        priorPeriod: true,
      },
    ];
    renderNeedsYou(items);
    const region = await needsYouCard();
    const link = async (name: string) => within(region).findByRole("link", { name });
    expect(await link("See Mercury's change: Mercury changed ACME")).toHaveAttribute("href", "/cleanup-tasks#task-t-2");
    expect(await link("Fix in a later month: Mercury changed OLD CO")).toHaveAttribute(
      "href",
      "/cleanup-tasks?correct=e-3",
    );
    expect(await link("Fix in a later month: Owner draw by a rule")).toHaveAttribute(
      "href",
      "/cleanup-tasks?correct=e-4",
    );
  });

  test("a paused account offers See why, to its Settings row (I4)", async () => {
    const message = "Card sync paused: … Sync checks again each day. Or choose Don't sync.";
    renderNeedsYou([
      { kind: "syncProblem", code: "SIGN_UNCONFIRMED", message, fix: "seeWhy", mercuryAccountId: "mx-card" },
    ]);
    const region = await needsYouCard();
    const link = await within(region).findByRole("link", { name: `See why: ${message}` });
    expect(link).toHaveTextContent("See why");
    expect(link).toHaveAttribute("href", "/settings#mercury-account-mx-card");
  });

  test("an account Mercury wouldn't answer for offers Try again and Don't sync, each naming it (N2)", async () => {
    const message = "Mercury wouldn't send Mercury Credit's transactions, so we couldn't check how it signs amounts.";
    const { calls } = renderNeedsYou(
      [{ kind: "syncProblem", code: "SIGN_UNANSWERED", message, fix: "retryOrSkip", mercuryAccountId: "mx-card" }],
      {
        [`POST ${co}/mercury/sync`]: { ok: true, accounts: [], errorCode: null, message: null, categorize: null },
        [`GET ${co}/tax/money`]: () => new Promise(() => {}),
      },
    );
    const region = await needsYouCard();
    const skip = await within(region).findByRole("link", { name: `Don't sync: ${message}` });
    expect(skip).toHaveTextContent("Don't sync");
    expect(skip).toHaveAttribute("href", "/settings#mercury-account-mx-card");
    const retry = within(region).getByRole("button", { name: `Try again: ${message}` });
    expect(retry).toHaveTextContent("Try again");
    await userEvent.click(retry);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/mercury/sync`, body: undefined }]),
    );
  });

  test("an AI note for sign-in links to the AI settings; other reasons don't (I6)", async () => {
    renderNeedsYou([
      { kind: "aiNote", code: "NOT_SIGNED_IN" },
      { kind: "needsCategory", total: 1, groups: [COFFEE] },
    ]);
    const region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "AI settings" })).toHaveAttribute(
      "href",
      "/settings#ai-providers",
    );
    cleanup();
    renderNeedsYou([
      { kind: "aiNote", code: "RATE_LIMITED" },
      { kind: "needsCategory", total: 1, groups: [COFFEE] },
    ]);
    const again = await needsYouCard();
    await within(again).findByText(/AI couldn't categorize/);
    expect(within(again).queryByRole("link", { name: "AI settings" })).toBeNull();
  });

  test("after Approve, focus moves to the list's heading and the result is announced", async () => {
    renderNeedsYou(EVERY_KIND, { [`POST ${co}/entries/review`]: { updated: 3 } });
    const region = await needsYouCard();
    await within(region).findByText("GOOGLE");
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    expect(await screen.findByText("Approved 3 rows from GOOGLE")).toBeInTheDocument();
    await waitFor(() => expect(within(region).getByRole("heading", { name: "Needs you" })).toHaveFocus());
  });

  test("an open picker stays with its group when an item above it goes away", async () => {
    let answered = 0;
    const later = EVERY_KIND.filter((i) => i.kind !== "toFix").map((i) =>
      i.kind === "checkAndApprove" ? { ...i, total: 1, groups: [ZOOM] } : i,
    );
    renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/needs-you`]: () => needsYou(answered++ === 0 ? EVERY_KIND : later),
      [`GET ${co}/ledgers`]: [ledgerNode("meals", "60300", "Meals", "expense")],
      [`POST ${co}/entries/review`]: { updated: 3 },
    });
    const region = await needsYouCard();
    await within(region).findByText("ZOOM");
    await userEvent.click(within(itemWith(region, "ZOOM")).getByRole("button", { name: "Change ZOOM" }));
    expect(within(region).getByRole("combobox", { name: "Category for ZOOM" })).toBeInTheDocument();
    await userEvent.click(within(itemWith(region, "GOOGLE")).getByRole("button", { name: "Approve 3 from GOOGLE" }));
    await waitFor(() => expect(within(region).queryByText("GOOGLE")).not.toBeInTheDocument());
    expect(within(region).queryByText("Debt with no recorded borrowing")).not.toBeInTheDocument();
    expect(within(region).getByRole("combobox", { name: "Category for ZOOM" })).toBeInTheDocument();
  });

  test("Try again runs the sync; Add and Don't sync map the new Mercury account", async () => {
    const savings = {
      mercuryAccountId: "mx-sav",
      source: "accounts",
      name: "Mercury Savings",
      kind: "savings",
      last4: "1234",
      status: "active",
      sourceAccountId: null,
      mapping: null,
      ignored: false,
      proposal: { create: { name: "Mercury Savings", kind: "savings" } },
      cardSign: null,
      cardSignEvidence: null,
      syncState: "unmapped",
      statusText: "Needs mapping",
    };
    const items: NeedsYouItem[] = [
      {
        kind: "syncProblem",
        code: "UNREACHABLE",
        message: "Mercury didn't answer.",
        fix: "tryAgain",
        mercuryAccountId: null,
      },
      { kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" },
    ];
    const routes = {
      [`POST ${co}/mercury/sync`]: { ok: true, accounts: [], errorCode: null, message: null, categorize: null },
      [`GET ${co}/mercury/accounts`]: [savings],
      // No bank account in the books yet: a new one can't duplicate anything.
      [`GET ${co}/source-accounts`]: [],
      [`PUT ${co}/mercury/accounts/mx-sav/mapping`]: savings,
      // The open-task count never answers (Home's tax card did here), so each write stays in flight: its refresh
      // waits on every figure.
      [`GET ${co}/tasks`]: () => new Promise(() => {}),
    };
    const first = renderNeedsYou(items, routes);
    const region = await needsYouCard();
    await userEvent.click(await within(region).findByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(writes(first.calls)).toEqual([{ method: "POST", path: `${co}/mercury/sync`, body: undefined }]),
    );
    cleanup();
    // A mapping refreshes every figure (the task count's request never answers here), so each press gets its own page.
    const second = renderNeedsYou(items, routes);
    const again = await needsYouCard();
    await userEvent.click(await within(again).findByRole("button", { name: "Add Mercury Savings" }));
    await waitFor(() =>
      expect(writes(second.calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/mercury/accounts/mx-sav/mapping`,
          body: { create: { name: "Mercury Savings", kind: "savings" } },
        },
      ]),
    );
    // While that write waits, the other choice waits too.
    expect(within(again).getByRole("button", { name: "Don't sync Mercury Savings" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    cleanup();
    const third = renderNeedsYou(items, routes);
    await userEvent.click(
      await within(await needsYouCard()).findByRole("button", { name: "Don't sync Mercury Savings" }),
    );
    await waitFor(() =>
      expect(writes(third.calls)).toEqual([
        { method: "PUT", path: `${co}/mercury/accounts/mx-sav/mapping`, body: { ignore: true } },
      ]),
    );
  });

  test("Add waits for the account lists, and is one click only when it can't duplicate an account (I5)", async () => {
    const item: NeedsYouItem[] = [{ kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" }];
    const listed = (proposal: unknown) => ({
      mercuryAccountId: "mx-sav",
      source: "accounts",
      name: "Mercury Savings",
      kind: null,
      last4: "1234",
      status: "active",
      sourceAccountId: null,
      mapping: null,
      ignored: false,
      proposal,
      cardSign: null,
      cardSignEvidence: null,
      syncState: "unmapped",
      statusText: "Not mapped yet",
    });
    const ops = {
      id: "sa-ops",
      name: "Ops Checking",
      kind: "checking",
      accountClass: "bank",
      origin: "manual",
      institution: null,
      last4: null,
      ledgerId: "l-ops",
      ledgerCode: "10100",
      balanceCents: "0",
      lastImport: null,
      startingBalance: null,
      archived: false,
    };
    const mapping = `PUT ${co}/mercury/accounts/mx-sav/mapping`;
    const setUp = `/settings#mercury-account-mx-sav`;

    // Still loading the Mercury list: Add waits.
    const loading = renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: () => new Promise(() => {}),
      [`GET ${co}/source-accounts`]: [],
    });
    const add = await within(await needsYouCard()).findByRole("button", { name: "Add Mercury Savings" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(add);
    expect(writes(loading.calls)).toEqual([]);
    cleanup();

    // A live bank account exists: a new one could be the same account, so the owner picks in Settings.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: "savings" } })],
      [`GET ${co}/source-accounts`]: [ops],
    });
    let region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    expect(within(region).queryByRole("button", { name: "Add Mercury Savings" })).toBeNull();
    cleanup();

    // The books' account list failed to load: it can't be ruled out, so the owner picks in Settings.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: "savings" } })],
      [`GET ${co}/source-accounts`]: apiError(500, "INTERNAL_ERROR", "Internal server error"),
    });
    region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    cleanup();

    // Mercury doesn't say checking or savings: the owner is asked, never a silent checking.
    renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ create: { name: "Mercury Savings", kind: null } })],
      [`GET ${co}/source-accounts`]: [],
    });
    region = await needsYouCard();
    expect(await within(region).findByRole("link", { name: "Set up Mercury Savings" })).toHaveAttribute("href", setUp);
    cleanup();

    // The listing names an existing account: Add maps to it in one click.
    const named = renderNeedsYou(item, {
      [`GET ${co}/mercury/accounts`]: [listed({ sourceAccountId: "sa-ops" })],
      [`GET ${co}/source-accounts`]: [ops],
      [mapping]: listed(null),
      [`GET ${co}/tax/money`]: () => new Promise(() => {}),
    });
    region = await needsYouCard();
    const one = await within(region).findByRole("button", { name: "Add Mercury Savings" });
    await waitFor(() => expect(one).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(one);
    await waitFor(() =>
      expect(writes(named.calls)).toEqual([
        { method: "PUT", path: mapping.slice(4), body: { sourceAccountId: "sa-ops" } },
      ]),
    );
  });

  test("Match opens the invoice match for that deposit and invoice", async () => {
    const deposit = {
      bankTransactionId: "bt-9",
      entryId: "e-9",
      date: "2026-11-20",
      accountName: "Mercury Checking",
      description: "EXAMPLE CUSTOMER PAYMENT",
      counterparty: "Example Customer",
      amountCents: "125000",
      score: 0.6,
      reasons: ["amountWithinRemaining"],
      bestInvoice: { invoiceId: "inv-2", number: "INV-0002", score: 0.6 },
    };
    const { calls } = renderNeedsYou(EVERY_KIND, { [`GET ${co}/invoices/unmatched-deposits`]: [deposit] });
    const region = await needsYouCard();
    await within(region).findByText(/^Match a payment to an invoice/);
    // Home asks for the deposits only once Match is pressed.
    expect(calls.some((c) => c.path.endsWith("/unmatched-deposits"))).toBe(false);
    await userEvent.click(
      within(itemWith(region, /^Match a payment to an invoice/)).getByRole("button", {
        name: "Match $1,250.00 for INV-0002",
      }),
    );
    expect(await screen.findByRole("dialog", { name: "Match deposit to an invoice" })).toBeInTheDocument();
    expect(calls.some((c) => c.path === `${co}/invoices/inv-2`)).toBe(true);
  });

  test("an empty list says All caught up", async () => {
    renderQuestions();
    const region = await needsYouCard();
    expect(await within(region).findByText(/All caught up\. Synced/)).toBeInTheDocument();
    expect(screen.getByText(/All caught up\. Synced/)).toHaveTextContent(/today at|Nov 26 at|yesterday at/);
  });
});

const rows = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));

describe("Questions page", () => {
  test("Questions lists Needs you, then To fix, Receipts and Wrap up", async () => {
    renderNeedsYou(EVERY_KIND, {
      [`GET ${co}/tasks`]: rows(2, "t"),
      [`GET ${co}/receipts`]: rows(3, "r"),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Questions" })).toBeInTheDocument();
    expect(
      screen.getByText("Things only you can answer. Each answer teaches the app, so you see fewer next time."),
    ).toBeInTheDocument();
    // The sidebar's own badges say "2 open" and "3 to match" too: look only in the page.
    const main = screen.getByRole("main");
    expect(await within(main).findByRole("link", { name: /2 open/ })).toHaveAttribute("href", "/cleanup-tasks");
    expect(await within(main).findByRole("link", { name: /3 to match/ })).toHaveAttribute("href", "/receipts");
    expect(await within(main).findByRole("link", { name: /^Wrap up November/ })).toHaveAttribute(
      "href",
      "/month-end/lock",
    );
    const headings = within(main)
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Needs you", "To fix", "Receipts to match", "Wrap up a month"]);
    expect(screen.queryByText(/Nothing is waiting for you/)).toBeNull();
  });

  test("checkAndApprove keeps Approve all and the inline change", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    expect(await within(region).findByRole("button", { name: "Approve all 4" })).toBeInTheDocument();
    await userEvent.click(within(itemWith(region, "ZOOM")).getByRole("button", { name: "Change ZOOM" }));
    expect(within(region).getByRole("combobox", { name: "Category for ZOOM" })).toBeInTheDocument();
  });

  test("on the read-only mirror no write action is offered", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = `/api/companies/${MIRROR.id}`;
    const { calls } = renderQuestions({ [`GET ${mirror}/needs-you`]: needsYou(EVERY_KIND) });
    expect(await screen.findByRole("heading", { level: 1, name: "Questions" })).toBeInTheDocument();
    expect(await screen.findByText(/read-only copy/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).queryAllByRole("button")).toEqual([]);
    expect(calls.some((c) => c.path.endsWith("/needs-you"))).toBe(false);
    expect(writes(calls)).toEqual([]);
  });

  test("nothing waiting shows the mint panel, and keeps To fix and Receipts to match", async () => {
    renderQuestions();
    const panel = await screen.findByText(
      /^All caught up\. Synced .*\. New questions appear here after the next sync\.$/,
    );
    expect(panel.closest(".mb-panel--mint")).not.toBeNull();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: /None open/ })).toHaveAttribute("href", "/cleanup-tasks");
    expect(within(main).getByRole("link", { name: /None to match/ })).toHaveAttribute("href", "/receipts");
  });

  test("nothing waiting says so once: one empty message on the page (R24)", async () => {
    renderQuestions();
    await screen.findByText(/New questions appear here after the next sync/);
    const main = screen.getByRole("main");
    expect(within(main).getAllByText(/All caught up|Nothing is waiting for you/)).toHaveLength(1);
    expect(within(main).getAllByText(/New questions appear/)).toHaveLength(1);
  });

  test("an open task with no Needs you item doesn't count: nothing waits, as the badge says", async () => {
    renderQuestions({ [`GET ${co}/tasks`]: rows(2, "t") });
    const panel = await screen.findByText(/New questions appear here after the next sync/);
    expect(panel.closest(".mb-panel--mint")).not.toBeNull();
    expect(within(screen.getByRole("main")).getByRole("link", { name: /2 open/ })).toHaveAttribute(
      "href",
      "/cleanup-tasks",
    );
  });

  test("with receipts waiting the empty list is plain, never the all-clear panel", async () => {
    renderQuestions({ [`GET ${co}/receipts`]: rows(2, "r") });
    const region = await needsYouCard();
    expect(await within(region).findByText(/^All caught up\. Synced/)).toBeInTheDocument();
    await within(screen.getByRole("main")).findByRole("link", { name: /2 to match/ });
    expect(screen.queryByText(/New questions appear here after the next sync/)).toBeNull();
    expect(region.querySelector(".mb-panel--mint")).toBeNull();
  });

  test("a ready month is the Wrap up card only, never a Needs you line", async () => {
    renderNeedsYou(EVERY_KIND);
    const region = await needsYouCard();
    await within(region).findByText("Ready for your accountant: 3 steps left");
    expect(within(region).queryByText("November is ready to lock")).toBeNull();
    expect(within(region).queryByRole("button", { name: "Lock November" })).toBeNull();
    expect(await screen.findByRole("link", { name: /^Wrap up November/ })).toHaveAttribute("href", "/month-end/lock");
  });

  test("with a ready month as the only item, Needs you says nothing else needs you", async () => {
    renderNeedsYou([{ kind: "readyToLock", month: "2026-11", through: "2026-11-30" }]);
    const region = await needsYouCard();
    expect(await within(region).findByText("Nothing else needs you.")).toBeInTheDocument();
    expect(within(region).queryByText(/All caught up/)).toBeNull();
    expect(screen.queryByText(/Nothing is waiting for you/)).toBeNull();
    expect(await screen.findByRole("link", { name: /^Wrap up November/ })).toBeInTheDocument();
  });

  test.each([
    ["2026-11-30", "November is locked."],
    ["2026-02-28", "February is locked."],
    ["2026-01-31", "January is locked."],
    ["2026-03-30", "Locked through Mar 30, 2026."],
    ["2026-01-28", "Locked through Jan 28, 2026."],
  ])("Wrap up with the books locked through %s says %s", async (closeDate, text) => {
    renderQuestions({ "GET /api/companies": [{ ...WORKING, closeDate }, MIRROR] });
    const wrap = await screen.findByRole("region", { name: "Wrap up a month" });
    expect(await within(wrap).findByText(text)).toBeInTheDocument();
  });

  test("with no month ready, Wrap up names the last locked month and still links to it", async () => {
    renderQuestions({ [`GET ${co}/receipts`]: rows(1, "r") });
    const wrap = await screen.findByRole("region", { name: "Wrap up a month" });
    expect(within(wrap).getByText(/December 2025 is locked/)).toBeInTheDocument();
    expect(within(wrap).getByRole("link", { name: "Open Wrap up" })).toHaveAttribute("href", "/month-end/lock");
  });

  test("the Questions tab, with its count, lands on the Needs you items on /questions", async () => {
    renderQuestions({ [`GET ${co}/needs-you`]: needsYou(EVERY_KIND) }, "/");
    expect(await screen.findByText("Home screen")).toBeInTheDocument();
    const nav = within(screen.getByRole("banner")).getByRole("navigation", { name: "Main" });
    await userEvent.click(await within(nav).findByRole("link", { name: /^Questions, \d+ waiting$/ }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/questions$/));
    const region = await needsYouCard();
    expect(await within(region).findByText("Debt with no recorded borrowing")).toBeInTheDocument();
  });
});
