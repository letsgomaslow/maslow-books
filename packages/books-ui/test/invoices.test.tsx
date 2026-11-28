import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test } from "vitest";
import {
  type DepositCandidate,
  type EntryDetail,
  type InvoiceDetail,
  type InvoiceMatchPreview,
  type InvoiceRow,
  InvoicesScreen,
  type UnmatchedDeposit,
} from "../src/index";
import { EntryPanel } from "../src/screens/transactions/EntryPanel";
import { apiError, type Call, ledgerNode, MIRROR, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";

function invoice(id: string, over: Partial<InvoiceRow>): InvoiceRow {
  return {
    id,
    number: id.toUpperCase(),
    customerId: "acme",
    customerName: "Acme Corp",
    issueDate: "2026-10-01",
    dueDate: "2026-10-31",
    status: "open",
    mercuryStatus: null,
    amountCents: "100000",
    balanceCents: "100000",
    paidCents: "0",
    ...over,
  };
}
const INVOICES: InvoiceRow[] = [
  invoice("inv-4", { issueDate: "2026-11-15", dueDate: "2026-11-22", balanceCents: "25000", paidCents: "75000" }),
  invoice("inv-3", { customerId: "globex", customerName: "Globex", dueDate: "2026-11-21" }),
  invoice("inv-2", { dueDate: "2026-12-31", issueDate: "2026-09-01" }),
  invoice("inv-1", {
    customerId: "globex",
    customerName: "Globex",
    issueDate: "2025-06-01",
    dueDate: "2025-06-30",
    status: "paid",
    amountCents: "50000",
    balanceCents: "0",
    paidCents: "50000",
  }),
  // Not live receivables: listed under All only, with their own status, and never in an open balance.
  invoice("inv-5", { customerId: "initech", customerName: "Initech", status: "draft", dueDate: "2026-10-01" }),
  invoice("inv-6", { customerId: "initech", customerName: "Initech", status: "cancelled", balanceCents: "0" }),
  // A Mercury status outside the plain set keeps its label but stays a receivable.
  invoice("inv-7", {
    customerId: "initech",
    customerName: "Initech",
    status: "processing",
    balanceCents: "10000",
    dueDate: "2026-12-31",
  }),
];

const renderInvoices = () =>
  renderInShell(
    "/invoices",
    {
      "GET /api/companies": [WORKING, MIRROR],
      [`GET ${co}/tasks`]: [],
      [`GET ${co}/invoices`]: INVOICES,
      [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    },
    [{ path: "invoices", element: <InvoicesScreen today={TODAY} /> }],
  );

const table = () => screen.getByRole("table", { name: "Invoices" });
const numbers = () =>
  within(table())
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("th, td")?.textContent);

describe("Invoices", () => {
  test("lists every invoice with amounts, dates and a text status", async () => {
    renderInvoices();
    expect(await screen.findByRole("heading", { level: 1, name: "Invoices" })).toBeInTheDocument();
    await screen.findByRole("table", { name: "Invoices" });
    expect(numbers()).toEqual(["INV-4", "INV-3", "INV-2", "INV-1", "INV-5", "INV-6", "INV-7"]);
    const partly = within(table()).getByText("INV-4").closest("tr") as HTMLElement;
    for (const text of ["Acme Corp", "11/15/2026", "11/22/2026", "1,000.00", "750.00", "250.00", "Open"]) {
      expect(within(partly).getByText(text)).toBeInTheDocument();
    }
    const paid = within(table()).getByText("INV-1").closest("tr") as HTMLElement;
    expect(within(paid).getByText("Paid")).toBeInTheDocument();
    const late = within(table()).getByText("INV-3").closest("tr") as HTMLElement;
    expect(within(late).getByText("Overdue")).toBeInTheDocument();
  });

  test("Overdue shows only unpaid invoices due before today; Open and Paid split by balance", async () => {
    renderInvoices();
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Overdue/ }));
    expect(numbers()).toEqual(["INV-3"]);
    await userEvent.click(screen.getByRole("tab", { name: /^Open/ }));
    expect(numbers()).toEqual(["INV-4", "INV-3", "INV-2", "INV-7"]);
    await userEvent.click(screen.getByRole("tab", { name: /^Paid/ }));
    expect(numbers()).toEqual(["INV-1"]);
  });

  test("draft and cancelled invoices show their stored status under All only; processing keeps its label", async () => {
    renderInvoices();
    await screen.findByRole("table", { name: "Invoices" });
    const row = (n: string) => within(table()).getByText(n).closest("tr") as HTMLElement;
    expect(within(row("INV-5")).getByText("Draft")).toBeInTheDocument();
    expect(within(row("INV-6")).getByText("Cancelled")).toBeInTheDocument();
    expect(within(row("INV-7")).getByText("Processing")).toBeInTheDocument();
    for (const tab of [/^Open/, /^Paid/, /^Overdue/]) {
      await userEvent.click(screen.getByRole("tab", { name: tab }));
      expect(numbers()).not.toContain("INV-5");
      expect(numbers()).not.toContain("INV-6");
    }
  });

  test("the Customers summary counts invoices and open balance per customer", async () => {
    renderInvoices();
    const summary = await screen.findByRole("table", { name: "Customers" });
    const acme = within(summary).getByText("Acme Corp").closest("tr") as HTMLElement;
    expect(within(acme).getByText("2")).toBeInTheDocument();
    expect(within(acme).getByText("1,250.00")).toBeInTheDocument();
    const globex = within(summary).getByText("Globex").closest("tr") as HTMLElement;
    expect(within(globex).getByText("2")).toBeInTheDocument();
    expect(within(globex).getByText("1,000.00")).toBeInTheDocument();
    // The draft's 1,000.00 is not owed: only the processing invoice counts.
    const initech = within(summary).getByText("Initech").closest("tr") as HTMLElement;
    expect(within(initech).getByText("3")).toBeInTheDocument();
    expect(within(initech).getByText("100.00")).toBeInTheDocument();
  });
});

// ---------- Plan 5 Task 11: sync, suggestions, match and unmatch ----------

const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" };
const SALES = ledgerNode("sales", "41000", "Sales", "revenue");
const SERVICES = ledgerNode("services", "42000", "Services Revenue", "revenue");
const LEDGERS = [ledgerNode("checking", "10100", "Checking", "asset"), SALES, SERVICES];

/** INV-2 (1,000.00 owed, two lines: 600.00 on Sales, 400.00 with no ledger yet), as `GET /invoices/:id` answers. */
function detailOf(over: Partial<InvoiceDetail> = {}, row: Partial<InvoiceRow> = {}): InvoiceDetail {
  return {
    invoice: invoice("inv-2", { dueDate: "2026-12-31", issueDate: "2026-09-01", ...row }),
    lines: [
      { description: "Design", ledgerId: "sales", ledgerName: "Sales", amountCents: "60000" },
      { description: "Sales tax", ledgerId: null, ledgerName: null, amountCents: "40000" },
    ],
    payments: [],
    mercury: null,
    ...over,
  };
}

const CANDIDATE: DepositCandidate = {
  bankTransactionId: "bt-1",
  entryId: "e-1",
  date: "2026-11-02",
  accountName: "Mercury Checking",
  description: "ACME CORP PAYMENT",
  counterparty: "Acme Corp",
  amountCents: "50000",
  score: 0.7,
  reasons: ["amountWithinRemaining", "nameMatches", "nearDueDate"],
};

const USER_PAYMENT: InvoiceDetail["payments"][number] = {
  applicationId: "app-1",
  method: "user",
  date: "2026-11-02",
  entryId: "e-1",
  amountCents: "50000",
  locked: false,
  unmatchable: null,
};

type PreviewLine = InvoiceMatchPreview["lines"][number];
const line = (description: string, cents: string, ledger: "sales" | null = "sales"): PreviewLine => ({
  description,
  ledgerId: ledger,
  ledgerName: ledger ? "Sales" : null,
  amountCents: cents,
});
/** What `GET /invoices/:id/match-preview` answers: the lines the server would book. */
const previewOf = (lines: PreviewLine[], depositCents: string, remainingCents = "100000"): InvoiceMatchPreview => ({
  lines,
  needsLedger: lines.some((l) => l.ledgerId === null),
  depositCents,
  remainingCents,
});
const PREVIEW_ROUTE = `GET ${co}/invoices/inv-2/match-preview`;

function matchRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/invoices`]: INVOICES,
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${co}/invoices/inv-2`]: detailOf(),
    [`GET ${co}/invoices/inv-2/suggestions`]: [CANDIDATE],
    [PREVIEW_ROUTE]: previewOf([line("Design", "30000"), line("Sales tax", "20000", null)], "50000"),
    ...extra,
  };
}

const renderAt = (path: string, routes: Record<string, unknown>) =>
  renderInShell(path, routes, [
    { path: "invoices", element: <InvoicesScreen today={TODAY} /> },
    {
      path: "entry",
      element: <EntryPanel entryId="e-1" onClose={() => {}} onPostCorrection={() => {}} />,
    },
  ]);

const panel = () => screen.findByRole("dialog", { name: "Invoice INV-2" });
/** The value of the panel's Details fact `term`. */
async function fact(p: HTMLElement, term: string): Promise<string | null | undefined> {
  const dt = await within(p).findByText(term, { selector: "dt" });
  return dt.nextElementSibling?.textContent;
}
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

describe("Invoices: sync from Mercury", () => {
  test("Sync invoices shows the counts, and the unavailable message when Mercury refuses", async () => {
    let run = 0;
    const answers = [
      {
        status: "ok",
        customers: { created: 1, updated: 0 },
        invoices: {
          created: 2,
          updated: 1,
          adopted: 3,
          unchanged: 4,
          skipped: [
            { invoiceNumber: "INV-0200", reason: "numberConflict" },
            { invoiceNumber: "INV-0201", reason: "malformed" },
            { invoiceNumber: "INV-0202", reason: "notFound" },
            { invoiceNumber: "INV-0203", reason: "currency" },
          ],
        },
      },
      {
        status: "unavailable",
        reason: "forbidden",
        message: "Mercury didn't share invoices with this token. Invoices added Nov 21 still work.",
      },
    ];
    const { calls } = renderAt("/invoices", {
      ...matchRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`POST ${co}/invoices/sync`]: () => answers[run++],
    });
    const button = await screen.findByRole("button", { name: "Sync invoices from Mercury" });
    await userEvent.click(button);
    const result = await screen.findByRole("status", { name: "What the invoice sync did" });
    expect(result).toHaveTextContent(
      "Invoices: 2 new, 1 updated, 3 linked to invoices added Nov 21, 4 unchanged. Customers: 1 new, 0 updated.",
    );
    expect(within(result).getByRole("alert")).toHaveTextContent("4 invoices couldn't be added.");
    expect(within(result).getByRole("link", { name: "Open invoices" })).toHaveAttribute("href", "/invoices");
    const skipped = within(result).getByRole("list", { name: "Not added (nothing changed for these)" });
    const items = within(skipped)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(items).toEqual([
      "INV-0200: An invoice added Nov 21 already has this number, with a different amount.",
      "INV-0201: Mercury's copy has no invoice date, no due date or no line items.",
      "INV-0202: Mercury listed it but didn't return its details.",
      "INV-0203: It isn't in US dollars.",
    ]);
    await userEvent.click(button);
    expect(
      await screen.findByText("Mercury didn't share invoices with this token. Invoices added Nov 21 still work."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2 new/)).not.toBeInTheDocument();
    expect(writes(calls).map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST ${co}/invoices/sync`,
      `POST ${co}/invoices/sync`,
    ]);
  });

  const syncStatus = (lastInvoiceSync: unknown) => ({
    lastRun: null,
    lastOkAt: null,
    nextRunAfter: null,
    accounts: [],
    pendingReviewBatches: 0,
    reviewBatches: [],
    lastInvoiceSync,
  });

  test("without a button press, the latest daily run's invoice outcome shows, with what it left out", async () => {
    const outcome = {
      status: "ok",
      customers: { created: 0, updated: 0 },
      invoices: {
        created: 1,
        updated: 0,
        adopted: 0,
        unchanged: 30,
        skipped: [{ invoiceNumber: "INV-0300", reason: "numberConflict" }],
      },
    };
    renderAt("/invoices", {
      ...matchRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: syncStatus({ at: "2026-11-21T14:00:00.000Z", outcome }),
    });
    const daily = await screen.findByRole("region", { name: /^Last daily sync, Nov 21 at/ });
    expect(daily).toHaveTextContent("Invoices: 1 new, 0 updated, 0 linked to invoices added Nov 21, 30 unchanged.");
    // One reason for the one invoice: the sentence carries it, and the list just names the invoice.
    expect(within(daily).getByRole("alert")).toHaveTextContent(
      "1 invoice couldn't be added. An invoice added Nov 21 already has this number, with a different amount.",
    );
    expect(within(daily).getByRole("listitem")).toHaveTextContent("INV-0300");
  });

  test("a daily run whose invoice sync failed says so in one sentence", async () => {
    renderAt("/invoices", {
      ...matchRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: syncStatus({ at: "2026-11-21T14:00:00.000Z", outcome: { status: "error" } }),
    });
    expect(
      await screen.findByText("The invoice sync didn't finish in that run, and it changed nothing."),
    ).toBeInTheDocument();
  });

  test("a failed connection check is shown with Try again, not a silently missing button", async () => {
    renderAt("/invoices", {
      ...matchRoutes(),
      [`GET ${co}/mercury/connection`]: apiError(500, "INTERNAL_ERROR", "Internal server error"),
    });
    expect(
      await screen.findByText("Could not check the Mercury connection: Internal server error"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });

  test("no Sync button without a Mercury connection, nor on the mirror", async () => {
    renderAt("/invoices", matchRoutes());
    await screen.findByRole("table", { name: "Invoices" });
    expect(screen.queryByRole("button", { name: "Sync invoices from Mercury" })).not.toBeInTheDocument();
  });

  test("Mercury's status shows beside the books'; Mercury-cancelled is cancelled and owes nothing here", async () => {
    renderAt("/invoices", {
      ...matchRoutes(),
      [`GET ${co}/invoices`]: [
        invoice("inv-8", { mercuryStatus: "Paid", dueDate: "2026-12-31" }),
        invoice("inv-9", { mercuryStatus: "Cancelled", dueDate: "2026-12-31" }),
      ],
    });
    const row = async (n: string) =>
      (await within(await screen.findByRole("table", { name: "Invoices" })).findByText(n)).closest("tr") as HTMLElement;
    const paid = await row("INV-8");
    expect(within(paid).getByText("Open")).toBeInTheDocument();
    expect(within(paid).getByText("Mercury: Paid")).toBeInTheDocument();
    expect(within(await row("INV-9")).getByText("Cancelled")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /^Open/ }));
    expect(numbers()).toEqual(["INV-8"]);
  });
});

describe("Invoices: the invoice panel", () => {
  test("a synced invoice shows where it came from, Mercury's payments, and Mercury Paid while the books still owe", async () => {
    const mercury = {
      status: "Paid",
      payments: [{ amountCents: "100000", appliedDate: "2026-11-22", type: "transaction", transactionId: "m-1" }],
    };
    renderAt("/invoices?invoice=inv-2", matchRoutes({ [`GET ${co}/invoices/inv-2`]: detailOf({ mercury }) }));
    const p = await panel();
    expect(await within(p).findByText("From Mercury Invoicing")).toBeInTheDocument();
    expect(within(p).getByText("Mercury: paid by transfer on Nov 22, 2026 (1,000.00)")).toBeInTheDocument();
    expect(
      within(p).getByText(
        "Mercury says this invoice is paid. The books still show it owed until a deposit is matched to it.",
      ),
    ).toBeInTheDocument();
    const lines = within(p).getByRole("table", { name: "Line items" });
    expect(
      within(lines)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.textContent),
    ).toEqual(["DesignSales600.00", "Sales taxNo category yet400.00"]);
  });

  test("an invoice that wasn't synced says From Mercury, and the lines column says Category", async () => {
    renderAt("/invoices?invoice=inv-2", matchRoutes({ [`GET ${co}/invoices/inv-2`]: detailOf() }));
    const p = await panel();
    expect(await within(p).findByText("From Mercury")).toBeInTheDocument();
    expect(p).not.toHaveTextContent("Mercury Books export");
    const lines = within(p).getByRole("table", { name: "Line items" });
    expect(within(lines).getByRole("columnheader", { name: "Category" })).toBeInTheDocument();
  });

  test("Suggested deposits lists the candidate with its reasons as text", async () => {
    renderAt("/invoices", matchRoutes());
    await userEvent.click(await screen.findByRole("button", { name: "INV-2" }));
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    const table = await within(p).findByRole("table", { name: "Deposits that could pay this invoice" });
    const [row] = within(table).getAllByRole("row").slice(1);
    expect(row).toHaveTextContent("Nov 2, 2026");
    expect(row).toHaveTextContent("Mercury Checking");
    expect(row).toHaveTextContent("Acme Corp");
    expect(row).toHaveTextContent("500.00");
    expect(row).toHaveTextContent(
      "Amount is less than what's outstanding; Name matches the customer; Within 14 days of the due date",
    );
  });

  test("Match shows the split, posts and the invoice reads Paid", async () => {
    let matched = false;
    const full = { ...CANDIDATE, amountCents: "100000", reasons: ["amountEqualsRemaining" as const] };
    const paidRow = { status: "paid", balanceCents: "0", paidCents: "100000" };
    const { calls } = renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices`]: () =>
          matched ? INVOICES.map((i) => (i.id === "inv-2" ? { ...i, ...paidRow } : i)) : INVOICES,
        [`GET ${co}/invoices/inv-2`]: () =>
          matched ? detailOf({ payments: [{ ...USER_PAYMENT, amountCents: "100000" }] }, paidRow) : detailOf(),
        [`GET ${co}/invoices/inv-2/suggestions`]: () => (matched ? [] : [full]),
        // As the server answers: once matched, the deposit already pays an invoice.
        [PREVIEW_ROUTE]: () =>
          matched
            ? apiError(409, "ALREADY_MATCHED", "This deposit already pays an invoice")
            : previewOf([line("Design", "60000"), line("Sales tax", "40000", null)], "100000"),
        [`POST ${co}/invoices/inv-2/payments`]: () => {
          matched = true;
          return { applicationId: "app-1" };
        },
      }),
    );
    // A refusal shown (or announced) at any moment, even briefly while the match settles, is a failure (U-I1).
    let refusalShown = false;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes("already pays an invoice")) refusalShown = true;
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    const trigger = await within(p).findByRole("button", { name: /^Match/ });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    const split = await within(dialog).findByRole("table", { name: "How the deposit is booked" });
    expect(
      within(split)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.textContent),
    ).toEqual(["DesignSales600.00", "Sales taxPick a revenue ledger below400.00"]);
    expect(calls.filter((c) => c.path === `${co}/invoices/inv-2/match-preview`)).toHaveLength(1);
    const matchButton = within(dialog).getByRole("button", { name: "Match payment" });
    expect(matchButton).toBeDisabled();
    const picker = within(dialog).getByRole("combobox", { name: "Income category for lines without one" });
    await userEvent.type(picker, "Services");
    await userEvent.keyboard("{Enter}");
    expect(within(split).getAllByRole("row")[2]).toHaveTextContent("Sales taxServices Revenue400.00");
    await userEvent.click(matchButton);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Match deposit to INV-2" })).not.toBeInTheDocument(),
    );
    watch.disconnect();
    // The preview is asked once per open: the match's own refresh never asks it again.
    expect(calls.filter((c) => c.path === `${co}/invoices/inv-2/match-preview`)).toHaveLength(1);
    expect(refusalShown).toBe(false);
    expect(writes(calls)).toEqual([
      {
        method: "POST",
        path: `${co}/invoices/inv-2/payments`,
        body: { bankTransactionId: "bt-1", ledgerForUnmapped: "services" },
      },
    ]);
    // The Match button is gone (no suggestions left): focus lands on the Payments tab's content, inside the panel.
    expect(within(p).getByRole("tab", { name: "Payments" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(p).toContainElement(document.activeElement as HTMLElement));
    expect(document.activeElement).not.toBe(document.body);
    expect(within(p).getByRole("table", { name: "Payments booked to this invoice" })).toBeInTheDocument();
    await userEvent.click(within(p).getByRole("tab", { name: "Details" }));
    expect(await within(p).findByText("Paid", { selector: ".mb-badge" })).toBeInTheDocument();
    const row = within(table()).getByText("INV-2").closest("tr") as HTMLElement;
    expect(await within(row).findByText("Paid")).toBeInTheDocument();
  });

  test("the server's split is shown as it comes: a partial payment spread over the lines", async () => {
    const lines = ["A", "B", "C"].map((d) => ({
      description: d,
      ledgerId: "sales",
      ledgerName: "Sales",
      amountCents: "100000",
    }));
    renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: detailOf({ lines }, { amountCents: "300000", balanceCents: "300000" }),
        [`GET ${co}/invoices/inv-2/suggestions`]: [{ ...CANDIDATE, amountCents: "100000" }],
        [PREVIEW_ROUTE]: previewOf([line("A", "33334"), line("B", "33333"), line("C", "33333")], "100000", "300000"),
      }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    await userEvent.click(await within(p).findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    const split = await within(dialog).findByRole("table", { name: "How the deposit is booked" });
    expect(
      within(split)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.textContent),
    ).toEqual(["ASales333.34", "BSales333.33", "CSales333.33"]);
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Match payment" })).toBeEnabled();
  });

  test("an invoice with a credit line takes only a payment of its full amount", async () => {
    const lines = [
      { description: "Design", ledgerId: "sales", ledgerName: "Sales", amountCents: "110000" },
      { description: "Discount", ledgerId: "sales", ledgerName: "Sales", amountCents: "-10000" },
    ];
    const refusal = "An invoice with a zero or credit line can only be matched in full";
    renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: detailOf({ lines }),
        [PREVIEW_ROUTE]: apiError(409, "PARTIAL_NEEDS_POSITIVE_LINES", refusal),
      }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    await userEvent.click(await within(p).findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    expect(await within(dialog).findByText(`This deposit can't be matched here: ${refusal}`)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Match payment" })).toBeDisabled();
  });

  test("a $0 line with no ledger asks for no ledger on a full payment (the server books nothing to it)", async () => {
    const lines = [
      { description: "Work", ledgerId: "sales", ledgerName: "Sales", amountCents: "100000" },
      { description: "Note", ledgerId: null, ledgerName: null, amountCents: "0" },
    ];
    const { calls } = renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: detailOf({ lines }),
        [`GET ${co}/invoices/inv-2/suggestions`]: [{ ...CANDIDATE, amountCents: "100000" }],
        [PREVIEW_ROUTE]: previewOf([line("Work", "100000")], "100000"),
        [`POST ${co}/invoices/inv-2/payments`]: { applicationId: "app-1" },
      }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    await userEvent.click(await within(p).findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    await within(dialog).findByRole("table", { name: "How the deposit is booked" });
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Match payment" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ bankTransactionId: "bt-1" });
  });

  test("a tiny sales-tax line with a zero share of a small partial payment asks for no ledger", async () => {
    const lines = [
      { description: "Work", ledgerId: "sales", ledgerName: "Sales", amountCents: "100000" },
      { description: "Sales tax", ledgerId: null, ledgerName: null, amountCents: "1" },
    ];
    renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: detailOf({ lines }, { amountCents: "100001", balanceCents: "100001" }),
        [`GET ${co}/invoices/inv-2/suggestions`]: [{ ...CANDIDATE, amountCents: "100" }],
        [PREVIEW_ROUTE]: previewOf([line("Work", "100")], "100", "100001"),
      }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    await userEvent.click(await within(p).findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    const split = await within(dialog).findByRole("table", { name: "How the deposit is booked" });
    expect(
      within(split)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.textContent),
    ).toEqual(["WorkSales1.00"]);
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Match payment" })).toBeEnabled();
  });

  test("the Match dialog says when the categories can't be loaded", async () => {
    renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({ [`GET ${co}/ledgers`]: apiError(500, "INTERNAL_ERROR", "Internal server error") }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Suggested deposits" }));
    await userEvent.click(await within(p).findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: "Match deposit to INV-2" });
    expect(await within(dialog).findByText("Could not load the categories: Internal server error")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Match payment" })).toBeDisabled();
  });

  test("the Match dialog says when the chosen invoice can't be loaded", async () => {
    renderAt(
      "/invoices",
      matchRoutes({
        [`GET ${co}/invoices/unmatched-deposits`]: [
          { ...CANDIDATE, bestInvoice: { invoiceId: "inv-3", number: "INV-3", score: 0.7 } },
        ],
        [`GET ${co}/invoices?open=true`]: INVOICES.filter((i) => i.id === "inv-3"),
        [`GET ${co}/invoices/inv-3`]: apiError(500, "INTERNAL_ERROR", "Internal server error"),
      }),
    );
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Unmatched deposits/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Match deposit/ });
    expect(await within(dialog).findByText("Could not load the invoice: Internal server error")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Match payment" })).toBeDisabled();
  });

  test("Unmatch asks first and restores Outstanding", async () => {
    let unmatched = false;
    const { calls } = renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: () =>
          unmatched
            ? detailOf()
            : detailOf({ payments: [USER_PAYMENT] }, { balanceCents: "50000", paidCents: "50000" }),
        [`DELETE ${co}/invoices/inv-2/payments/app-1`]: () => {
          unmatched = true;
          return undefined;
        },
      }),
    );
    const p = await panel();
    expect(await fact(p, "Outstanding")).toBe("500.00");
    await userEvent.click(within(p).getByRole("tab", { name: "Payments" }));
    const trigger = await within(p).findByRole("button", { name: /^Unmatch/ });
    await userEvent.click(trigger);
    const confirm = await screen.findByRole("dialog", { name: "Unmatch this payment?" });
    expect(writes(calls)).toEqual([]);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Unmatch this payment?" })).not.toBeInTheDocument();
    expect(await panel()).toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(confirm).not.toBeInTheDocument();
    await userEvent.click(trigger);
    const again = await screen.findByRole("dialog", { name: "Unmatch this payment?" });
    await userEvent.click(within(again).getByRole("button", { name: "Unmatch payment" }));
    expect(await within(p).findByText("No payments are booked to this invoice.")).toBeInTheDocument();
    // Its row is gone: focus stays inside the panel, on the Payments content.
    await waitFor(() => expect(p).toContainElement(document.activeElement as HTMLElement));
    expect(writes(calls)).toEqual([{ method: "DELETE", path: `${co}/invoices/inv-2/payments/app-1`, body: undefined }]);
    await userEvent.click(within(p).getByRole("tab", { name: "Details" }));
    await waitFor(async () => expect(await fact(p, "Outstanding")).toBe("1,000.00"));
  });

  test("a payment Sync matched says so, and unmatches back to its earlier category (M7)", async () => {
    const auto = { ...USER_PAYMENT, method: "auto" as const };
    renderAt(
      "/invoices?invoice=inv-2",
      matchRoutes({
        [`GET ${co}/invoices/inv-2`]: detailOf({ payments: [auto] }, { balanceCents: "50000", paidCents: "50000" }),
      }),
    );
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Payments" }));
    expect(await within(p).findByText("Matched by Sync")).toBeInTheDocument();
    await userEvent.click(await within(p).findByRole("button", { name: /^Unmatch/ }));
    const confirm = await screen.findByRole("dialog", { name: "Unmatch this payment?" });
    expect(confirm).toHaveTextContent("the category it had before the match");
  });

  test("a closed-period payment has no Unmatch; a shared deposit says why", async () => {
    const payments = [
      {
        ...USER_PAYMENT,
        applicationId: "app-old",
        method: "import" as const,
        date: "2025-06-10",
        locked: true,
        unmatchable: { reason: "closedPeriod" as const },
      },
      {
        ...USER_PAYMENT,
        applicationId: "app-shared",
        method: "import" as const,
        unmatchable: { reason: "sharedDeposit" as const },
      },
    ];
    renderAt("/invoices?invoice=inv-2", matchRoutes({ [`GET ${co}/invoices/inv-2`]: detailOf({ payments }) }));
    const p = await panel();
    await userEvent.click(within(p).getByRole("tab", { name: "Payments" }));
    const rows = within(await within(p).findByRole("table", { name: "Payments booked to this invoice" }))
      .getAllByRole("row")
      .slice(1);
    expect(rows[0]).toHaveTextContent("Locked month");
    expect(rows[0]).toHaveTextContent("This payment is in a locked month.");
    expect(rows[1]).toHaveTextContent(
      "This deposit pays more than one invoice, so it can't be unmatched here. Use Fix in a later month to change it.",
    );
    expect(rows[1]).not.toHaveTextContent("correcting entry");
    expect(within(p).queryByRole("button", { name: /^Unmatch/ })).not.toBeInTheDocument();
  });

  test("the mirror shows the invoice with no Match, Unmatch or suggestions", async () => {
    const mco = `/api/companies/${MIRROR.id}`;
    localStorage.setItem("maslow-books.companyId", MIRROR.id);
    renderAt("/invoices?invoice=inv-2", {
      ...matchRoutes(),
      [`GET ${mco}/tasks`]: [],
      [`GET ${mco}/invoices`]: INVOICES,
      [`GET ${mco}/invoices/inv-2`]: detailOf({ payments: [USER_PAYMENT] }),
    });
    const p = await panel();
    expect(within(p).queryByRole("tab", { name: "Suggested deposits" })).not.toBeInTheDocument();
    await userEvent.click(within(p).getByRole("tab", { name: "Payments" }));
    await within(p).findByRole("table", { name: "Payments booked to this invoice" });
    expect(within(p).queryByRole("button", { name: /^Unmatch/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /^Unmatched deposits/ })).not.toBeInTheDocument();
    localStorage.removeItem("maslow-books.companyId");
  });
});

describe("Invoices: unmatched deposits", () => {
  const UNMATCHED: UnmatchedDeposit[] = [
    { ...CANDIDATE, bestInvoice: { invoiceId: "inv-2", number: "INV-2", score: 0.7 } },
    {
      ...CANDIDATE,
      bankTransactionId: "bt-2",
      entryId: "e-2",
      description: "INTEREST",
      counterparty: null,
      reasons: [],
      score: 0,
      bestInvoice: null,
    },
  ];

  test("after choosing another invoice, the previous invoice's refusal is not shown", async () => {
    const refusal = "An invoice with a zero or credit line can only be matched in full";
    renderAt(
      "/invoices",
      matchRoutes({
        [`GET ${co}/invoices/unmatched-deposits`]: UNMATCHED,
        [`GET ${co}/invoices?open=true`]: INVOICES.filter((i) => ["inv-3", "inv-2"].includes(i.id)),
        [`GET ${co}/invoices/inv-3`]: detailOf({}, { id: "inv-3", number: "INV-3" }),
        [PREVIEW_ROUTE]: apiError(409, "PARTIAL_NEEDS_POSITIVE_LINES", refusal),
        [`GET ${co}/invoices/inv-3/match-preview`]: previewOf([line("Design", "50000")], "50000"),
      }),
    );
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Unmatched deposits/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Match deposit/ });
    const message = `This deposit can't be matched here: ${refusal}`;
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Invoice" }), "inv-3");
    // At once (inside the debounce): no refusal from INV-2 beside INV-3, only the wait.
    expect(within(dialog).queryByText(message)).not.toBeInTheDocument();
    expect(within(dialog).getByText("Working out how the deposit is booked…")).toBeInTheDocument();
    expect(await within(dialog).findByRole("table", { name: "How the deposit is booked" })).toBeInTheDocument();
    expect(within(dialog).queryByText(message)).not.toBeInTheDocument();
  });

  test("Unmatched deposits shows each deposit's best invoice", async () => {
    const { calls } = renderAt(
      "/invoices",
      matchRoutes({
        [`GET ${co}/invoices/unmatched-deposits`]: UNMATCHED,
        [`GET ${co}/invoices?open=true`]: INVOICES.filter((i) => ["inv-4", "inv-3", "inv-2"].includes(i.id)),
        [`POST ${co}/invoices/inv-2/payments`]: { applicationId: "app-1" },
      }),
    );
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Unmatched deposits/ }));
    const list = await screen.findByRole("table", { name: "Unmatched deposits" });
    const rows = within(list).getAllByRole("row").slice(1);
    // A deposit no open invoice fits is not listed.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Acme Corp");
    expect(rows[0]).toHaveTextContent("INV-2");
    await userEvent.click(within(rows[0] as HTMLElement).getByRole("button", { name: /^Match/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Match deposit/ });
    const pick = within(dialog).getByRole("combobox", { name: "Invoice" }) as HTMLSelectElement;
    expect(pick.value).toBe("inv-2");
    // Only open invoices that still owe at least the deposit (500.00) are offered: INV-4 owes 250.00.
    expect(
      within(pick)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["INV-3 · Globex · 1,000.00 outstanding", "INV-2 · Acme Corp · 1,000.00 outstanding"]);
    // The preview is asked for once per settled choice: a quick switch away and back asks nothing more.
    const previews = (id: string) => calls.filter((c) => c.path === `${co}/invoices/${id}/match-preview`).length;
    await within(dialog).findByRole("table", { name: "How the deposit is booked" });
    await userEvent.selectOptions(pick, "inv-3");
    await userEvent.selectOptions(pick, "inv-2");
    await new Promise((r) => setTimeout(r, 400));
    expect([previews("inv-2"), previews("inv-3")]).toEqual([1, 0]);
    await userEvent.click(
      await within(dialog).findByRole("combobox", { name: "Income category for lines without one" }),
    );
    await userEvent.keyboard("Sales{Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Match payment" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: `${co}/invoices/inv-2/payments`,
      body: { bankTransactionId: "bt-1", ledgerForUnmapped: "sales" },
    });
    // The matched row leaves the list (its Match button with it): focus lands on the tab, never on the page body.
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Match deposit/ })).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Unmatched deposits/ })));
  });

  test("with no open invoice to fit, the list is empty", async () => {
    renderAt("/invoices", matchRoutes({ [`GET ${co}/invoices/unmatched-deposits`]: [UNMATCHED[1]] }));
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Unmatched deposits/ }));
    expect(await screen.findByText("No deposit in an unlocked month fits an open invoice.")).toBeInTheDocument();
  });
});

describe("Entry panel: the paid invoice", () => {
  const ENTRY: EntryDetail = {
    entry: {
      id: "e-1",
      date: "2026-11-02",
      at: null,
      description: "ACME CORP PAYMENT",
      creationSource: "transaction",
      reviewStatus: "unreviewed",
      badge: "matched",
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: false,
    },
    lines: [
      {
        id: "l-1",
        ledgerId: "checking",
        ledgerName: "Checking",
        ledgerCode: "10100",
        amountCents: "50000",
        memo: null,
        bankTransactionId: "bt-1",
        tags: [],
      },
      {
        id: "l-2",
        ledgerId: "sales",
        ledgerName: "Sales",
        ledgerCode: "41000",
        amountCents: "-50000",
        memo: "Design",
        bankTransactionId: null,
        tags: [],
      },
    ],
    bankTransactions: [],
    autocat: null,
    history: [],
    attachments: [],
    invoicePayments: [{ invoiceId: "inv-2", number: "INV-2" }],
    tags: [],
  };

  test("the entry panel links to the paid invoice", async () => {
    renderAt("/entry", matchRoutes({ [`GET ${co}/entries/e-1`]: ENTRY }));
    const link = await screen.findByRole("link", { name: "Paid invoice INV-2" });
    // The deposit can't be recategorized while it pays an invoice: no split editor.
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    expect(screen.getByText("To change its category, unmatch it from the invoice first.")).toBeInTheDocument();
    await userEvent.click(link);
    expect(await panel()).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/invoices?invoice=inv-2");
  });
});

describe("Invoices: empty states", () => {
  const render = (invoices: InvoiceRow[]) =>
    renderInShell(
      "/invoices",
      {
        "GET /api/companies": [WORKING, MIRROR],
        [`GET ${co}/tasks`]: [],
        [`GET ${co}/invoices`]: invoices,
        [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
      },
      [{ path: "invoices", element: <InvoicesScreen today={TODAY} /> }],
    );

  it("says why it's empty and offers the next step", async () => {
    render([]);
    const message = await screen.findByText(
      "No invoices yet. Invoices you send from Mercury appear here after a sync.",
    );
    // No button on this page.
    expect(within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).queryByRole("button")).toBeNull();
  });

  it("says filters hide everything and offers Clear filters", async () => {
    render([INVOICES[3] as InvoiceRow]);
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Overdue/ }));
    const message = await screen.findByText("No invoices match these filters.");
    await userEvent.click(
      within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).getByRole("button", { name: "Clear filters" }),
    );
    expect(await screen.findByRole("table", { name: "Invoices" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  });
});
