import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, test } from "vitest";
import {
  type EntryDetail,
  type Receipt,
  ReceiptsScreen,
  ReceiptUpload,
  type ReceiptUploadResult,
  TransactionsScreen,
} from "../src/index";
import { apiError, type Call, defaultRoutes, renderInShell, stubLayout, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const NO_AI = { enabled: [], defaultProvider: null, overrides: {}, models: {} };

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    id: "r-1",
    fileId: "f-1",
    fileName: "bistro.png",
    mediaType: "image/png",
    status: "needsReview",
    merchant: "Corner Bistro",
    date: "2026-03-03",
    totalCents: "4218",
    taxCents: "368",
    lineItems: [],
    suggestedLedger: null,
    matchedEntry: null,
    candidates: [],
    extractedBy: "ai",
    providerLabel: "Test provider",
    extractionMessage: null,
    ...over,
  };
}

const MATCHED: ReceiptUploadResult = {
  ...receipt({
    status: "matched",
    matchedEntry: { id: "e-1", date: "2026-03-04", description: "CORNER BISTRO", amountCents: "-4218" },
  }),
  duplicate: false,
};
const WAITING: ReceiptUploadResult = {
  ...receipt({ id: "r-2", fileId: "f-2", fileName: "taxi.pdf", mediaType: "application/pdf", merchant: null }),
  date: null,
  totalCents: null,
  extractedBy: null,
  providerLabel: null,
  extractionMessage: "No AI provider is on for receipts. Enter the total and date yourself.",
  duplicate: false,
};

const SCREENS = [
  { path: "receipts", element: <ReceiptsScreen /> },
  { path: "receipts/upload", element: <ReceiptUpload /> },
];

let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 4 });
});
afterAll(() => restoreLayout());

describe("Receipts", () => {
  test("uploading two files lists both with text statuses, and says when no receipt provider is on", async () => {
    let n = 0;
    const { calls } = renderInShell(
      "/receipts/upload",
      {
        ...defaultRoutes(),
        "GET /api/ai/settings": NO_AI,
        [`POST ${co}/receipts`]: () => (n++ === 0 ? MATCHED : WAITING),
      },
      SCREENS,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Upload receipts" })).toBeInTheDocument();
    expect(
      await screen.findByText(
        "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers).",
      ),
    ).toBeInTheDocument();
    const input = screen.getByLabelText(/Choose receipts/);
    await userEvent.upload(input, [
      new File(["png"], "bistro.png", { type: "image/png" }),
      new File(["pdf"], "taxi.pdf", { type: "application/pdf" }),
    ]);
    const list = await screen.findByRole("list", { name: "Uploads" });
    await waitFor(() => expect(within(list).getByText("Needs a match")).toBeInTheDocument());
    expect(within(list).getByText("Matched to Corner Bistro · Mar 3 · 42.18")).toBeInTheDocument();
    expect(within(list).getByText("bistro.png")).toBeInTheDocument();
    expect(within(list).getByText("taxi.pdf")).toBeInTheDocument();
    const uploads = calls.filter((c) => c.method === "POST");
    expect(uploads.map((c) => c.path)).toEqual([`${co}/receipts`, `${co}/receipts`]);
  });

  test("the inbox Attach sends { entryId }", async () => {
    const candidate = {
      entryId: "e-7",
      date: "2026-03-04",
      description: "CORNER BISTRO",
      amountCents: "-4218",
      accountName: "Summit card",
      score: 0.65,
    };
    const { calls } = renderInShell(
      "/receipts",
      {
        ...defaultRoutes(),
        [`GET ${co}/receipts`]: [receipt({ candidates: [candidate] })],
        [`POST ${co}/receipts/r-1/attach`]: (c: Call) => receipt({ status: "matched", ...(c.body as object) }),
      },
      SCREENS,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Receipts" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Needs a match/, selected: true })).toBeInTheDocument();
    const card = await screen.findByRole("article", { name: /Corner Bistro/ });
    expect(within(card).getByRole("img", { name: "Receipt bistro.png" })).toHaveAttribute("src", `${co}/files/f-1`);
    await userEvent.click(within(card).getByRole("button", { name: "Attach to CORNER BISTRO · Mar 4 · 42.18" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")).toEqual({
        method: "POST",
        path: `${co}/receipts/r-1/attach`,
        body: { entryId: "e-7" },
      }),
    );
  });

  test("a matched receipt on a locked transaction offers no 'Use suggested category'; Detach stays", async () => {
    // WORKING is locked through Dec 31, 2025: the Nov 10, 2025 transaction can't change category.
    const locked = receipt({
      id: "r-3",
      fileId: "f-3",
      merchant: "Old Diner",
      status: "matched",
      suggestedLedger: { id: "l-meals", name: "Meals" },
      matchedEntry: { id: "e-3", date: "2025-11-10", description: "OLD DINER", amountCents: "-1500" },
    });
    const open = { ...MATCHED, suggestedLedger: { id: "l-meals", name: "Meals" } };
    renderInShell("/receipts?status=matched", { ...defaultRoutes(), [`GET ${co}/receipts`]: [locked, open] }, SCREENS);
    const lockedCard = await screen.findByRole("article", { name: /Old Diner/ });
    expect(within(lockedCard).queryByRole("button", { name: /Use suggested category/ })).not.toBeInTheDocument();
    expect(within(lockedCard).getByRole("button", { name: "Detach" })).toBeInTheDocument();
    const openCard = screen.getByRole("article", { name: /Corner Bistro/ });
    expect(within(openCard).getByRole("button", { name: "Use suggested category: Meals" })).toBeInTheDocument();
  });

  test("a category change refused for a locked month says so in plain words, with Fix in a later month", async () => {
    const open = { ...MATCHED, suggestedLedger: { id: "l-meals", name: "Meals" } };
    const raw = "Entry 3f2b8c1a-1111-4222-8333-444455556666 is in a closed period";
    const { router } = renderInShell(
      "/receipts?status=matched",
      {
        ...defaultRoutes(),
        [`GET ${co}/receipts`]: [open],
        [`POST ${co}/receipts/r-1/apply-category`]: apiError(409, "CLOSED_PERIOD", raw),
      },
      SCREENS,
    );
    const card = await screen.findByRole("article", { name: /Corner Bistro/ });
    await userEvent.click(within(card).getByRole("button", { name: "Use suggested category: Meals" }));
    const toast = await screen.findByRole("alert");
    expect(toast).toHaveTextContent(
      /Could not change the category: March( 2026)? is locked, so this can't change it\./,
    );
    expect(toast).not.toHaveTextContent(/closed|3f2b8c1a/);
    await userEvent.click(within(toast).getByRole("button", { name: "Fix in a later month" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/cleanup-tasks"));
    expect(router.state.location.search).toBe("?correct=e-1");
  });

  test("the entry panel lists the attachment, with Detach and the suggested category", async () => {
    const detail: EntryDetail = {
      entry: {
        id: "e-1",
        date: "2026-03-04",
        at: null,
        description: "CORNER BISTRO",
        creationSource: "import",
        reviewStatus: "unreviewed",
        badge: "uncategorized",
        isOpeningBalance: false,
        priorPeriodCorrection: false,
        correctsEntryId: null,
        locked: false,
      },
      lines: [],
      bankTransactions: [],
      autocat: null,
      history: [],
      attachments: [{ fileId: "f-1", fileName: "bistro.png", mediaType: "image/png", receiptId: "r-1" }],
      invoicePayments: [],
      tags: [],
    };
    const suggested = { ...MATCHED, suggestedLedger: { id: "l-meals", name: "Meals" } };
    const { calls } = renderInShell(
      "/transactions?entry=e-1",
      {
        ...defaultRoutes(),
        [`GET ${co}/transactions`]: { rows: [], total: 0 },
        [`GET ${co}/ledgers`]: [],
        [`GET ${co}/entries/e-1`]: detail,
        [`GET ${co}/receipts/r-1`]: suggested,
        [`POST ${co}/receipts/r-1/apply-category`]: suggested,
      },
      [{ path: "transactions", element: <TransactionsScreen /> }],
    );
    const panel = await screen.findByRole("dialog", { name: "CORNER BISTRO" });
    const section = await within(panel).findByRole("region", { name: "Receipts" });
    expect(within(section).getByRole("link", { name: /bistro\.png/ })).toHaveAttribute("href", `${co}/files/f-1`);
    expect(within(section).getByRole("button", { name: "Detach bistro.png" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Attach from inbox" })).toBeInTheDocument();
    await userEvent.click(await within(section).findByRole("button", { name: "Use suggested category: Meals" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === `${co}/receipts/r-1/apply-category`)).toBe(true),
    );
  });
});

describe("Receipts: empty state", () => {
  it("says why it's empty and offers the next step", async () => {
    renderInShell("/receipts", defaultRoutes(), SCREENS);
    const message = await screen.findByText(
      "No receipts yet. Upload a photo or PDF and the app matches it to a transaction.",
    );
    // The tabs are separate inboxes (not filters), so there is no "filters hide everything" state.
    const empty = message.closest<HTMLElement>(".mb-empty") as HTMLElement;
    const link = within(empty).getByRole("link", { name: "Upload receipts" });
    expect(link).toHaveAttribute("href", "/receipts/upload");
  });
});
