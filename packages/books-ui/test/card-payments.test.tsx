import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import {
  type CardAccount,
  type CardPaidPreview,
  type CardPaymentRow,
  CardPaymentsScreen,
  COMPANY_STORAGE_KEY,
  type EntryDetail,
  type SourceAccount,
} from "../src/index";
import { apiError, type Call, ledgerNode, MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

function row(taskId: string, over: Partial<CardPaymentRow>): CardPaymentRow {
  return {
    taskId,
    status: "open",
    entryId: `e-${taskId}`,
    date: "2025-08-01",
    amountCents: "-30000",
    description: "Mercury Credit",
    sourceAccountName: "Mercury Checking",
    counterparty: "Mercury Credit",
    methodKind: "creditCardPayment",
    mercuryCategory: null,
    cardLast4: null,
    liabilityLedgerName: "Credit Cards Payable",
    locked: true,
    payeeGroup: "MERCURY CREDIT",
    paidCard: null,
    movedTo: null,
    counterparts: [],
    ...over,
  };
}

/** Two closed autopays to one issuer (one with the card's own payment row), and one 2026 Amex payment. */
const AUG = row("t-aug", {});
const IN_TRANSIT = { ledgerId: "l-19300", name: "Credit Card Payments in Transit" };
const SEP = row("t-sep", {
  date: "2025-09-01",
  counterparts: [
    {
      sourceAccountId: "card-1",
      bankTransactionId: "bt-c",
      date: "2025-09-03",
      bookedTo: IN_TRANSIT,
      pairing: "clearing",
    },
  ],
});
const AMEX = row("t-amex", {
  date: "2026-02-16",
  amountCents: "-12000",
  description: "AMEX EPAYMENT",
  counterparty: "American Express",
  methodKind: "ach",
  mercuryCategory: "Credit card",
  cardLast4: "1234",
  locked: false,
  payeeGroup: "AMERICAN EXPRESS",
});
const MERCURY_CARD: CardAccount = { sourceAccountId: "card-1", name: "Mercury Credit", last4: "9876", rowsInBooks: 12 };
const AMEX_CARD: CardAccount = { sourceAccountId: "card-3", name: "Amex Gold", last4: null, rowsInBooks: 0 };

function preview(taskId: string, over: Partial<CardPaidPreview> = {}): CardPaidPreview {
  return {
    taskId,
    action: "correct",
    date: "2026-01-01",
    targetLedger: { id: "l-card", name: "Card" },
    liabilityLines: [{ ledgerName: "Credit Cards Payable", amountCents: "30000" }],
    ...over,
  };
}

/** The worksheet's server: rows that `POST /paid` resolves, and cards that a new account joins. */
function world(extra: Record<string, unknown> = {}) {
  const state = { rows: [AUG, SEP, AMEX], cards: [MERCURY_CARD, AMEX_CARD] };
  const sheet = (status: "open" | "all") => () => ({
    rows: state.rows.filter((r) => status === "all" || r.status === "open"),
    cards: state.cards,
  });
  const paid = (c: Call) => {
    const body = c.body as { taskIds: string[]; cardSourceAccountId: string };
    const card = state.cards.find((k) => k.sourceAccountId === body.cardSourceAccountId);
    state.rows = state.rows.map((r) =>
      body.taskIds.includes(r.taskId)
        ? {
            ...r,
            status: "resolved",
            paidCard: { sourceAccountId: body.cardSourceAccountId, name: card?.name ?? "" },
            movedTo: { ledgerId: "l-card", name: "Card" },
          }
        : r,
    );
    return { corrected: body.taskIds.length, recategorized: 0, unchanged: 0 };
  };
  const routes: Record<string, unknown> = {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/card-payments?status=open`]: sheet("open"),
    [`GET ${co}/card-payments?status=all`]: sheet("all"),
    [`POST ${co}/card-payments/preview`]: (c: Call) =>
      (c.body as { taskIds: string[] }).taskIds.map((id) => preview(id)),
    [`POST ${co}/card-payments/paid`]: paid,
    [`POST ${co}/tasks/refresh`]: { created: 0, updated: 0, autoResolved: 0, reopened: 0, open: [] },
    ...extra,
  };
  return { state, routes };
}

function renderWorksheet(routes: Record<string, unknown>, path = "/cleanup-tasks/card-payments") {
  return renderInShell(path, routes, [{ path: "cleanup-tasks/card-payments", element: <CardPaymentsScreen /> }]);
}

const group = (name: string) => screen.findByRole("region", { name: new RegExp(`^${name}`) });
async function rowOf(groupName: string, date: string): Promise<HTMLElement> {
  const g = await group(groupName);
  return (await within(g).findByText(date)).closest("tr") as HTMLElement;
}
const pickerDialog = () => screen.findByRole("dialog", { name: "Which card did this pay?" });
const confirmButton = (d: HTMLElement) => within(d).getByRole("button", { name: /^Confirm/ });

describe("CardPaymentsScreen", () => {
  test("rows show date, amount, description, account and Mercury fields", async () => {
    renderWorksheet(world().routes);
    expect(await screen.findByRole("heading", { level: 1, name: "Card payment worksheet" })).toBeInTheDocument();
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    // What was paid, positive, as the group total and the dialog show it (T13-M3).
    expect(screen.getAllByRole("columnheader", { name: "Paid" }).length).toBeGreaterThan(0);
    expect(within(aug).getByText("300.00")).toBeInTheDocument();
    expect(within(aug).queryByText("-300.00")).toBeNull();
    expect(within(aug).getByText("Mercury Credit")).toBeInTheDocument();
    expect(within(aug).getByText("Mercury Checking")).toBeInTheDocument();
    expect(within(aug).getByText("Credit card payment")).toBeInTheDocument();
    expect(within(aug).getByText("Credit Cards Payable")).toBeInTheDocument();
    expect(within(aug).getByText("Not found")).toBeInTheDocument();
    const sep = await rowOf("Mercury Credit", "09/01/2025");
    expect(within(sep).getByText("Found Sep 3, 2025")).toBeInTheDocument();
    expect(within(sep).getByText("Booked to Credit Card Payments in Transit; the payment moves there")).toBeVisible();
    const amex = await rowOf("American Express", "02/16/2026");
    expect(within(amex).getByText("AMEX EPAYMENT")).toBeInTheDocument();
    expect(within(amex).getByText("American Express")).toBeInTheDocument();
    expect(within(amex).getByText("ACH · Credit card · card ••1234")).toBeInTheDocument();
    // Status as text: a closed row is fixed by a correction, an open one in place.
    expect(within(aug).getByText("Closed period")).toBeInTheDocument();
    expect(within(amex).getByText("Open period")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `${co}/card-payments.csv?status=open`,
    );
  });

  test("each row says what recording to the card's own row does, a refusal included", async () => {
    const counterpart = (pairing: "sameLedger" | "elsewhere", bookedTo: { ledgerId: string; name: string } | null) => ({
      sourceAccountId: "card-1",
      bankTransactionId: `bt-${pairing}`,
      date: "2025-10-03",
      bookedTo,
      pairing,
    });
    const nets = row("t-oct", {
      date: "2025-10-01",
      counterparts: [counterpart("sameLedger", { ledgerId: "l-21000", name: "Credit Cards Payable" })],
    });
    const owner = row("t-nov", {
      date: "2025-11-01",
      counterparts: [counterpart("elsewhere", { ledgerId: "l-32200", name: "Owner Draws" })],
    });
    const split = row("t-dec", { date: "2025-12-01", counterparts: [counterpart("elsewhere", null)] });
    const { state, routes } = world();
    state.rows = [nets, owner, split];
    renderWorksheet(routes);
    const text = async (date: string, expected: string) =>
      expect(within(await rowOf("Mercury Credit", date)).getByText(expected)).toBeVisible();
    await text("10/01/2025", "Booked to Credit Cards Payable; already balances, so it is only marked done");
    await text("11/01/2025", "Booked to Owner Draws; can't be recorded to this card here");
    await text("12/01/2025", "Split or reversed; can't be recorded to this card here");
  });
  test("Paid card… confirms the posting text and the row moves to done", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { routes } = world({
      [`POST ${co}/card-payments/preview`]: async (c: Call) => {
        await held;
        return (c.body as { taskIds: string[] }).taskIds.map((id) => preview(id));
      },
    });
    const { calls } = renderWorksheet(routes);
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    await userEvent.click(within(aug).getByRole("button", { name: "Paid card… Aug 1, 2025, 300.00" }));
    const dialog = await pickerDialog();
    expect(confirmButton(dialog)).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Mercury Credit ••9876/ }));
    // Until the server's preview for this choice settles, nothing is shown and Confirm stays off.
    expect(confirmButton(dialog)).toBeDisabled();
    await act(async () => release());
    expect(
      await within(dialog).findByText(
        "Posts a correction dated Jan 1, 2026: Card 300.00 / Credit Cards Payable 300.00",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(confirmButton(dialog)).toBeEnabled());
    await userEvent.click(confirmButton(dialog));
    expect(calls.find((c) => c.path === `${co}/card-payments/paid`)?.body).toEqual({
      taskIds: ["t-aug"],
      cardSourceAccountId: "card-1",
    });
    expect(
      await screen.findByText(
        "Marked 1 payment paid to Mercury Credit: 1 correction posted, 0 moved, 0 already there.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("08/01/2025")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("tab", { name: /^All/ }));
    const done = await rowOf("Mercury Credit", "08/01/2025");
    expect(within(done).getByText("Paid Mercury Credit → Card")).toBeInTheDocument();
    expect(within(done).queryByRole("button", { name: /^Paid card…/ })).not.toBeInTheDocument();
  });

  test("a new card choice never shows the previous choice's preview or refusal", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { routes } = world({
      [`POST ${co}/card-payments/preview`]: async (c: Call) => {
        const body = c.body as { taskIds: string[]; cardSourceAccountId: string };
        if (body.cardSourceAccountId === "card-1") return apiError(422, "NOT_A_CARD", "Choose a credit card.");
        await held;
        return [preview("t-aug", { targetLedger: { id: "l-19300", name: "Credit Card Payments in Transit" } })];
      },
    });
    renderWorksheet(routes);
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    await userEvent.click(within(aug).getByRole("button", { name: /^Paid card…/ }));
    const dialog = await pickerDialog();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Mercury Credit/ }));
    expect(await within(dialog).findByText("Choose a credit card.")).toBeInTheDocument();
    expect(confirmButton(dialog)).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Amex Gold/ }));
    expect(within(dialog).queryByText("Choose a credit card.")).not.toBeInTheDocument();
    expect(confirmButton(dialog)).toBeDisabled();
    await act(async () => release());
    expect(
      await within(dialog).findByText(/^Posts a correction dated Jan 1, 2026: Credit Card Payments in Transit/),
    ).toBeInTheDocument();
    await waitFor(() => expect(confirmButton(dialog)).toBeEnabled());
  });

  test("a card whose statements already cover the date shows that reason and can't be confirmed", async () => {
    const REASON =
      "This card's Mercury statements already cover that date without this payment, so it was paid to a different card.";
    const { routes } = world({
      [`POST ${co}/card-payments/preview`]: () => apiError(409, "CARD_STATEMENTS_ALREADY_BALANCE", REASON),
    });
    renderWorksheet(routes);
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    await userEvent.click(within(aug).getByRole("button", { name: /^Paid card…/ }));
    const dialog = await pickerDialog();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Mercury Credit/ }));
    expect(await within(dialog).findByText(REASON)).toBeInTheDocument();
    expect(confirmButton(dialog)).toBeDisabled();
  });

  test("after Confirm the preview is not asked again, and its refusal never shows while the record settles", async () => {
    const REFUSAL = "This card payment is already done. Reload the worksheet to see where it stands.";
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { state, routes } = world();
    const recorded = () => state.rows.some((r) => r.status === "resolved");
    // Once recorded, the worksheet's refresh is held (the mutation stays pending), and a preview would be refused.
    routes[`GET ${co}/card-payments?status=open`] = async () => {
      if (recorded()) await held;
      return { rows: state.rows.filter((r) => r.status === "open"), cards: state.cards };
    };
    routes[`POST ${co}/card-payments/preview`] = (c: Call) =>
      recorded()
        ? apiError(409, "TASK_NOT_OPEN", REFUSAL)
        : (c.body as { taskIds: string[] }).taskIds.map((id) => preview(id));
    const { calls } = renderWorksheet(routes);
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    await userEvent.click(within(aug).getByRole("button", { name: /^Paid card…/ }));
    const dialog = await pickerDialog();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Mercury Credit/ }));
    await waitFor(() => expect(confirmButton(dialog)).toBeEnabled());
    const previews = () => calls.filter((c) => c.path === `${co}/card-payments/preview`).length;
    const before = previews();
    await userEvent.click(confirmButton(dialog));
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/card-payments/paid`)).toBe(true));
    // While the record's refresh is in flight the dialog is still open: it must not ask again or show a refusal.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(previews()).toBe(before);
    expect(within(dialog).queryByText(REFUSAL)).not.toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(previews()).toBe(before);
    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
  });

  test("a group action records every row in the group", async () => {
    const { calls } = renderWorksheet(world().routes);
    const g = await group("Mercury Credit");
    await userEvent.click(within(g).getByRole("button", { name: "Mark all 2 as paid to…" }));
    const dialog = await pickerDialog();
    expect(within(dialog).getByText("2 payments, 600.00 in all")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Mercury Credit/ }));
    expect(
      await within(dialog).findByText("2 corrections dated Jan 1, 2026: Card 600.00 / Credit Cards Payable 600.00"),
    ).toBeInTheDocument();
    await waitFor(() => expect(confirmButton(dialog)).toBeEnabled());
    await userEvent.click(confirmButton(dialog));
    expect(calls.find((c) => c.path === `${co}/card-payments/paid`)?.body).toEqual({
      taskIds: ["t-aug", "t-sep"],
      cardSourceAccountId: "card-1",
    });
    await waitFor(() => expect(screen.queryByRole("region", { name: /^Mercury Credit/ })).not.toBeInTheDocument());
    expect(await group("American Express")).toBeInTheDocument();
  });

  test("Add a card… creates the card and selects it", async () => {
    const { state, routes } = world();
    const created: SourceAccount = {
      id: "card-9",
      name: "Chase Ink",
      kind: "creditCard",
      accountClass: "card",
      origin: "manual",
      institution: null,
      last4: "4242",
      ledgerId: "l-chase",
      ledgerCode: "2102",
      balanceCents: "0",
      lastImport: null,
      archived: false,
    };
    routes[`POST ${co}/source-accounts`] = () => {
      state.cards = [...state.cards, { sourceAccountId: "card-9", name: "Chase Ink", last4: "4242", rowsInBooks: 0 }];
      return created;
    };
    const { calls } = renderWorksheet(routes);
    const amex = await rowOf("American Express", "02/16/2026");
    await userEvent.click(within(amex).getByRole("button", { name: /^Paid card…/ }));
    const picker = await pickerDialog();
    const add = within(picker).getByRole("button", { name: "Add a card…" });
    await userEvent.click(add);
    const form = await screen.findByRole("dialog", { name: "Add a card" });
    // The kind is fixed: no choice of account type, only the card's details.
    expect(within(form).queryByRole("radiogroup", { name: "Account type" })).not.toBeInTheDocument();
    expect(within(form).getByText("Credit card")).toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText("Account name"), "Chase Ink");
    await userEvent.type(within(form).getByLabelText(/^Last 4 digits/), "4242");
    await userEvent.click(within(form).getByRole("button", { name: "Save account" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a card" })).not.toBeInTheDocument());
    expect(calls.find((c) => c.path === `${co}/source-accounts`)?.body).toEqual({
      kind: "creditCard",
      name: "Chase Ink",
      last4: "4242",
    });
    expect(await within(picker).findByRole("radio", { name: /^Chase Ink ••4242/ })).toBeChecked();
    await waitFor(() =>
      expect(calls.filter((c) => c.path === `${co}/card-payments/preview`).at(-1)?.body).toEqual({
        taskIds: ["t-amex"],
        cardSourceAccountId: "card-9",
      }),
    );
    expect(add).toHaveFocus();
  });

  test("Something else… opens the correction dialog for a closed row", async () => {
    const entry: EntryDetail = {
      entry: {
        id: "e-t-aug",
        date: "2025-08-01",
        at: null,
        description: "Mercury Credit",
        creationSource: "transaction",
        reviewStatus: "reviewed",
        badge: "auto",
        isOpeningBalance: false,
        priorPeriodCorrection: false,
        correctsEntryId: null,
        locked: true,
      },
      lines: [
        {
          id: "l1",
          ledgerId: "ccp",
          ledgerName: "Credit Cards Payable",
          ledgerCode: "21000",
          amountCents: "30000",
          memo: null,
          bankTransactionId: null,
          tags: [],
        },
      ],
      bankTransactions: [],
      autocat: null,
      history: [],
      attachments: [],
      invoicePayments: [],
      tags: [],
    };
    const { routes } = world({
      [`GET ${co}/entries/e-t-aug`]: entry,
      [`GET ${co}/ledgers`]: [ledgerNode("ccp", "21000", "Credit Cards Payable", "liability")],
    });
    renderWorksheet(routes);
    const aug = await rowOf("Mercury Credit", "08/01/2025");
    await userEvent.click(within(aug).getByRole("button", { name: /^Paid card…/ }));
    const picker = await pickerDialog();
    await userEvent.click(within(picker).getByRole("button", { name: "Something else…" }));
    const correction = await screen.findByRole("dialog", { name: "Post correcting entry" });
    expect(await within(correction).findByText("Corrects “Mercury Credit”, dated Aug 1, 2025.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Which card did this pay?" })).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/cleanup-tasks/card-payments?correct=e-t-aug");
  });

  test("the mirror lists the rows with no write controls", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderWorksheet(
      {
        "GET /api/companies": [WORKING, MIRROR],
        [`GET /api/companies/${MIRROR.id}/tasks`]: [],
        [`GET /api/companies/${MIRROR.id}/card-payments?status=open`]: { rows: [AUG, SEP], cards: [MERCURY_CARD] },
      },
      "/cleanup-tasks/card-payments",
    );
    expect(await rowOf("Mercury Credit", "08/01/2025")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Paid card…|Mark all/ })).not.toBeInTheDocument();
  });
});
