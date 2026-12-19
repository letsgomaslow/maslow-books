import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import {
  AccountsScreen,
  type BatchReview,
  COMPANY_STORAGE_KEY,
  ImportChooser,
  type ImportReviewRow,
  MIRROR_BANNER,
  queryKeys,
  ReviewScreen,
  type SourceAccount,
  type StartingBalanceFix,
} from "../src/index";
import {
  apiError,
  type Call,
  defaultRoutes,
  ledgerNode,
  MIRROR,
  NO_AI_ROUTES,
  renderInShell,
  requestedUrls,
  sourceAccount,
  stubLayout,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const B = `${co}/imports/b-1`;

const UPLOAD_LABEL = "Choose statement files (QuickBooks file, CSV or PDF)";
const UPLOAD_HINT =
  "Your bank's QuickBooks or Quicken download (.qbo, .qfx, .ofx) works best: it carries the bank's own id for each transaction, so a second download is matched against the first. A CSV works too. PDF statements can be read, but check them more carefully.";

/** A bare "OFX" in owner text: the word may appear only in brackets after the plain words (Task 11 Step 3b). */
const bareOfx = (text: string): boolean => /\bOFX\b/i.test(text.replace(/\([^)]*\)/g, ""));

const account = (over: Partial<SourceAccount>): SourceAccount => sourceAccount({ ledgerCode: "10100", ...over });
const ACCOUNTS = [
  account({}),
  account({ id: "sa-card", name: "Summit card", kind: "creditCard", accountClass: "card", ledgerCode: "20100" }),
  account({ id: "sa-sav", name: "Savings", kind: "savings" }),
];

const LEDGERS = [
  ledgerNode("l-chk", "10100", "Checking", "asset"),
  ledgerNode("l-soft", "60100", "Software", "expense"),
  ledgerNode("l-meals", "60300", "Meals", "expense"),
];

const row = (over: Partial<ImportReviewRow>): ImportReviewRow => ({
  id: "r-1",
  index: 0,
  date: "2026-02-03",
  description: "GITHUB INC",
  amountCents: "-400",
  runningBalanceCents: null,
  excluded: false,
  edited: false,
  added: false,
  status: "new",
  decision: "post",
  duplicateOf: null,
  transfer: null,
  category: { ledgerId: null, ledgerName: null, source: null, ruleId: null },
  correctionEntryId: null,
  alreadyInBooks: false,
  ...over,
});

function review(over: Partial<BatchReview> = {}): BatchReview {
  return {
    batch: {
      id: "b-1",
      sourceAccountId: "sa-chk",
      sourceAccountName: "Checking",
      statementKind: "bank",
      format: "csv",
      extractor: "csv",
      fileName: "february.csv",
      status: "staged",
      createdAt: "2026-03-01T10:00:00.000Z",
      postedAt: null,
      sameFileBatch: null,
    },
    parse: { ok: true },
    aiAttempt: null,
    aiOffer: null,
    csv: null,
    balances: {
      periodStart: "2026-02-01",
      periodEnd: "2026-02-28",
      beginningCents: "100000",
      endingCents: "120975",
      source: "file",
    },
    tieOut: { status: "tiesOut", expectedEndingCents: "120975", differenceCents: "0", firstBreak: null },
    continuity: { status: "connected", ledgerBalanceCents: "100000" },
    startingBalanceFix: null,
    rows: [row({}), row({ id: "r-2", index: 1, description: "CLIENT PAYMENT", amountCents: "21375" })],
    groups: [],
    counts: { total: 2, toPost: 2, duplicates: 0, probable: 0, held: 0, transfers: 0, undecided: 0 },
    canPost: true,
    blockers: [],
    warnings: [],
    acknowledge: { items: [], acknowledgedAt: null },
    ...over,
  };
}

const IMPORT_SCREENS = [
  { path: "import", element: <ImportChooser /> },
  { path: "import/:batchId", element: <ReviewScreen /> },
];

function renderReview(answer: BatchReview | ((c: Call) => unknown), routes: Record<string, unknown> = {}) {
  return renderInShell(
    "/import/b-1",
    {
      ...defaultRoutes(),
      ...NO_AI_ROUTES,
      "GET /api/ai/settings": { enabled: [], defaultProvider: null, overrides: {}, models: {} },
      [`GET ${co}/ledgers`]: LEDGERS,
      [`GET ${B}`]: answer,
      ...routes,
    },
    IMPORT_SCREENS,
  );
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

let restoreLayout: () => void;
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 6 });
});
afterAll(() => restoreLayout());

describe("Import chooser", () => {
  const renderChooser = (routes: Record<string, unknown> = {}) =>
    renderInShell(
      "/import",
      { ...defaultRoutes(), [`GET ${co}/source-accounts`]: ACCOUNTS, ...routes },
      IMPORT_SCREENS,
    );

  test("shows the three choices; a credit card statement lists only card accounts", async () => {
    renderChooser();
    expect(await screen.findByRole("heading", { level: 1, name: "Import" })).toBeInTheDocument();
    expect(screen.getByText("What are you bringing in?")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Bank account statement — checking, savings or cash (your bank's QuickBooks file, CSV or PDF)",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Receipts \(photos or PDFs\)/ })).toHaveAttribute(
      "href",
      "/receipts/upload",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Credit card statement (your card's QuickBooks file, CSV or PDF)" }),
    );
    const accounts = await screen.findByRole("radiogroup", { name: "Which card?" });
    expect(
      within(accounts)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["Summit card"]);
    expect(screen.getByRole("button", { name: "Add an account" })).toBeInTheDocument();
  });

  test("uploads each file as its own batch, in turn, and opens the review of a single one", async () => {
    const { calls, fetch } = renderChooser({
      [`POST ${co}/imports`]: { batchId: "b-9" },
      ...NO_AI_ROUTES,
      [`GET ${co}/imports/b-9`]: review(),
      [`GET ${co}/ledgers`]: LEDGERS,
      "GET /api/ai/settings": { enabled: [], defaultProvider: null, overrides: {}, models: {} },
    });
    await userEvent.click(await screen.findByRole("button", { name: /Bank account statement/ }));
    await userEvent.click(await screen.findByRole("radio", { name: "Savings" }));
    const input = screen.getByLabelText(UPLOAD_LABEL);
    expect(input).toHaveAttribute("accept", ".qbo,.qfx,.ofx,.csv,.pdf");
    expect(screen.getByText(UPLOAD_HINT)).toBeInTheDocument();
    await userEvent.upload(input, new File(["Date,Amount\n"], "feb.csv", { type: "text/csv" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/import/b-9"));
    expect(writes(calls)).toHaveLength(1);
    expect(requestedUrls(fetch).find((u) => u.includes("/imports?"))).toContain(
      "/imports?sourceAccountId=sa-sav&kind=bank",
    );
  });

  test("a bank's QuickBooks file is sent; a file of another kind is refused without being sent", async () => {
    const { calls } = renderChooser({ [`POST ${co}/imports`]: { batchId: "b-9" } });
    await userEvent.click(await screen.findByRole("button", { name: /Bank account statement/ }));
    await userEvent.click(await screen.findByRole("radio", { name: "Savings" }));
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText(UPLOAD_LABEL), [
      new File(["OFXHEADER:100\n"], "jan.qbo", { type: "" }),
      new File(["notes"], "notes.txt", { type: "text/plain" }),
    ]);
    const uploads = await screen.findByRole("list", { name: "Uploads" });
    await waitFor(() => expect(within(uploads).getByRole("link", { name: "Review jan.qbo" })).toBeInTheDocument());
    expect(
      within(uploads).getByText(
        "Only your bank's QuickBooks file (.qbo, .qfx, .ofx), CSV or PDF statements can be brought in here",
        { exact: false },
      ),
    ).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(1);
  });

  test("the upload step speaks plainly, and its ? explains the bank's QuickBooks file", async () => {
    renderChooser();
    await userEvent.click(await screen.findByRole("button", { name: /Bank account statement/ }));
    await userEvent.click(await screen.findByRole("radio", { name: "Savings" }));
    await screen.findByLabelText(UPLOAD_LABEL);
    const text = document.body.textContent ?? "";
    expect(findRetiredWords(text)).toEqual([]);
    expect(bareOfx(text)).toBe(false);
    const hint = screen.getByText(UPLOAD_HINT);
    const spot = within(hint).getByRole("button", { name: "What does Bank's QuickBooks file mean?" });
    await userEvent.click(spot);
    expect(spot).toHaveAttribute("aria-expanded", "true");
    const note = within(hint).getByRole("note", { name: "Bank's QuickBooks file" });
    expect(note).toHaveTextContent("Bank's QuickBooks file");
    expect(within(note).getByRole("link", { name: "More in Help" })).toHaveAttribute("href", "/help#words-bank-file");
  });

  test('"Continue where you left off" lists the imports waiting on a decision, from Needs you', async () => {
    renderChooser({
      [`GET ${co}/needs-you`]: {
        items: [
          { kind: "continueImport", batchId: "b-3", name: "feb.csv", rows: 12 },
          { kind: "continueImport", batchId: "b-4", name: "Mercury: Checking", rows: 1 },
          { kind: "readyToLock", month: "2026-10", through: "2026-10-31" },
        ],
        count: 3,
        syncedAt: null,
      },
    });
    const list = await screen.findByRole("list", { name: "Continue where you left off" });
    const links = within(list).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Continue where you left off: feb.csv, 12 rows", "/import/b-3"],
      ["Continue where you left off: Mercury: Checking, 1 row", "/import/b-4"],
    ]);
  });

  test("with nothing waiting, the chooser shows no continue list", async () => {
    renderChooser({ [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: null } });
    expect(await screen.findByText("What are you bringing in?")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Continue where you left off" })).not.toBeInTheDocument();
  });
});

describe("Column mapping", () => {
  const preview = {
    headers: ["Date", "Details", "Value", "Ref"],
    sample: [
      ["03/04/2026", "GITHUB INC", "-4.00", "A1"],
      ["03/05/2026", "CLIENT", "213.75", "A2"],
    ],
    mapping: {
      headerRow: 0,
      date: 0,
      description: [1],
      amount: { mode: "signed" as const, column: 2 },
      balance: null,
      reference: null,
      dateFormat: "MM/DD/YYYY" as const,
      signConvention: "moneyInPositive" as const,
      decimal: "." as const,
    },
    confidence: "low" as const,
    reasons: ["dates could be month/day or day/month"],
    dateAmbiguous: true,
    profileId: null,
  };
  const needsMapping = review({
    parse: { ok: false, reason: "needsMapping", message: "Choose which columns hold the date, description and amount" },
    csv: preview,
    rows: [],
    canPost: false,
    blockers: ["PARSE_FAILED", "NEEDS_BALANCES"],
    tieOut: { status: "needsBalances", expectedEndingCents: null, differenceCents: null, firstBreak: null },
  });

  test("asks which reading of an ambiguous date is right and posts the chosen mapping", async () => {
    const { calls } = renderReview(needsMapping, {
      [`PUT ${B}/mapping`]: { batchId: "b-1", rows: 2, profileId: null },
    });
    expect(await screen.findByText("Is 03/04/2026 March 4 or April 3?")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "March 4" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "April 3" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Column 4 (Ref) holds" }), "Reference");
    expect(screen.getByRole("checkbox", { name: "Remember for this account" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Read the file with these columns" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "PUT",
      path: `${B}/mapping`,
      body: {
        mapping: { ...preview.mapping, dateFormat: "DD/MM/YYYY", reference: 3 },
        saveProfile: true,
      },
    });
  });

  test('the first column-mapping step offers "Discard this file" with the help line; confirming discards and returns to Import', async () => {
    const bad = review({
      ...needsMapping,
      batch: { ...needsMapping.batch, fileName: "bad.csv" },
    });
    const { calls } = renderReview(bad, {
      [`POST ${B}/discard`]: undefined,
      [`GET ${co}/source-accounts`]: ACCOUNTS,
    });
    expect(
      await screen.findByText(
        "If this file isn't a bank or card statement, discard it and download the CSV from your bank's statements page.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Discard this file" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard bad.csv?" });
    expect(writes(calls)).toEqual([]);
    await userEvent.click(within(confirm).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/import$/));
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/discard`]);
    expect(await screen.findByText("Discarded bad.csv.")).toBeInTheDocument();
  });

  test("Change columns shows no Discard", async () => {
    renderReview(review({ csv: preview }), { [`GET ${B}/csv-preview`]: preview });
    await userEvent.click(await screen.findByRole("button", { name: "Change columns" }));
    expect(await screen.findByRole("form", { name: "Columns" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard this file" })).toBeNull();
    expect(screen.queryByText(/If this file isn't a bank or card statement/)).toBeNull();
  });

  test("a remap refused after the owner's work offers to discard and upload again", async () => {
    const { calls } = renderReview(needsMapping, {
      [`PUT ${B}/mapping`]: apiError(409, "REMAP_WOULD_DROP_WORK", "1 row has your changes"),
      [`POST ${B}/discard`]: undefined,
      [`GET ${co}/source-accounts`]: ACCOUNTS,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Read the file with these columns" }));
    expect(await screen.findByText(/1 row has your changes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Discard this import and upload again" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/import$/));
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/mapping`, `${B}/discard`]);
  });
});

describe("Statement review", () => {
  test("a statement that ties out says so in text; a difference disables Post and says by how much", async () => {
    renderReview(review());
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).getByText("✓ Matches your statement")).toBeInTheDocument();
    expect(within(tie).getByText(/Beginning 1,000\.00 \+ transactions 209\.75 = 1,209\.75/)).toBeInTheDocument();
    expect(within(tie).getByText("Starts where your books leave off")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 2 transactions" })).toBeEnabled();
  });

  test("says a re-uploaded file has nothing new", async () => {
    // Midday UTC: the same calendar day in any US time zone.
    const added = review({ batch: { ...review().batch, status: "posted", postedAt: "2026-02-03T12:05:00.000Z" } });
    renderInShell(
      "/import/b-1?reupload=1",
      { ...defaultRoutes(), ...NO_AI_ROUTES, [`GET ${co}/ledgers`]: LEDGERS, [`GET ${B}`]: added },
      IMPORT_SCREENS,
    );
    const note = await screen.findByText(/^Already added on Feb 3, 2026\. Nothing new in this file\./);
    expect(within(note).getByRole("link", { name: "Open that import" })).toHaveAttribute("href", "/import/b-1");
    // No review starts: no status line or ?, no statement check, no rows, no Add button.
    expect(screen.queryByText(/Waiting for your OK/)).toBeNull();
    expect(screen.queryByRole("button", { name: "What does Waiting for your OK mean?" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Matches your statement" })).toBeNull();
    expect(screen.queryByRole("grid", { name: "Statement rows" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull();
  });

  test("uploading a file that was already added opens the Already added page and stages nothing", async () => {
    const added = review({ batch: { ...review().batch, status: "posted", postedAt: "2026-02-03T12:05:00.000Z" } });
    const { calls } = renderInShell(
      "/import",
      {
        ...defaultRoutes(),
        ...NO_AI_ROUTES,
        [`GET ${co}/source-accounts`]: ACCOUNTS,
        [`POST ${co}/imports`]: { batchId: "b-1", sameFile: "posted" },
        [`GET ${B}`]: added,
        [`GET ${co}/ledgers`]: LEDGERS,
      },
      IMPORT_SCREENS,
    );
    await userEvent.click(await screen.findByRole("button", { name: /Bank account statement/ }));
    await userEvent.click(await screen.findByRole("radio", { name: "Savings" }));
    await userEvent.upload(
      screen.getByLabelText(UPLOAD_LABEL),
      new File(["Date,Amount\n"], "feb.csv", { type: "text/csv" }),
    );
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/import/b-1?reupload=1"));
    expect(await screen.findByText(/^Already added on Feb 3, 2026/)).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(1);
  });

  test("a file still waiting opens its waiting review as it is", async () => {
    renderReview(review());
    await screen.findByRole("region", { name: "Matches your statement" });
    expect(screen.queryByText(/Already added/)).toBeNull();
  });

  test("a new file shows no earlier-upload note", async () => {
    renderReview(review());
    await screen.findByRole("region", { name: "Matches your statement" });
    expect(screen.queryByText(/Already added/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open that import" })).toBeNull();
  });

  test("says Add, Added and Matches your statement where it used to say Post and Tie-out", async () => {
    renderReview(
      review({
        rows: [row({}), row({ id: "r-2", index: 1, description: "CLIENT PAYMENT", decision: "skip" })],
        counts: { total: 2, toPost: 1, duplicates: 0, probable: 0, held: 0, transfers: 0, undecided: 0 },
        blockers: ["NOT_TIED_OUT"],
        canPost: false,
      }),
    );
    expect(await screen.findByRole("region", { name: "Matches your statement" })).toBeInTheDocument();
    expect(
      screen.getByText("1 row to add · 0 duplicates · 0 possible duplicates · 0 too old to add"),
    ).toBeInTheDocument();
    expect(screen.getByText("Can't add yet: The file doesn't match your statement yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add: CLIENT PAYMENT" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 1 transaction" })).toBeDisabled();
  });

  test("Waiting for your OK has a ? that explains it", async () => {
    renderReview(review());
    expect(await screen.findByText("Checking · Waiting for your OK")).toBeInTheDocument();
    const spot = screen.getByRole("button", { name: "What does Waiting for your OK mean?" });
    await userEvent.click(spot);
    expect(spot).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "More in Help" })).toHaveAttribute(
      "href",
      "/help#words-waiting-for-your-ok",
    );
  });

  test("a difference disables Post and shows Off by 5.00 at the first break", async () => {
    renderReview(
      review({
        tieOut: {
          status: "difference",
          expectedEndingCents: "120475",
          differenceCents: "500",
          firstBreak: { index: 1, computedCents: "120475", statedCents: "120975" },
        },
        continuity: { status: "gap", ledgerBalanceCents: "95000" },
        canPost: false,
        blockers: ["NOT_TIED_OUT"],
      }),
    );
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).getByText(/Off by 5\.00 — first difference at row 2 \(02\/03\/2026\)/)).toBeInTheDocument();
    expect(within(tie).getByText("Your books show 950.00 on Jan 31; this statement starts at 1,000.00")).toBeVisible();
    expect(within(tie).getByRole("textbox", { name: "Statement ending balance" })).toHaveValue("1,209.75");
    expect(screen.getByRole("button", { name: "Add 2 transactions" })).toBeDisabled();
    expect(screen.getByText(/doesn't match your statement/)).toBeInTheDocument();
  });

  test("a probable duplicate needs a choice before Post enables", async () => {
    let decided = false;
    const dup = row({
      id: "r-2",
      index: 1,
      description: "CLIENT PAYMENT",
      amountCents: "21375",
      status: "probableDuplicate",
      decision: null,
      duplicateOf: {
        bankTransactionId: "bt-1",
        importRowId: null,
        date: "2026-02-02",
        description: "Client payment",
        amountCents: "21375",
        batchId: null,
        correctionEntryId: null,
      },
    });
    const { calls } = renderReview(
      () =>
        decided
          ? review({ rows: [row({}), { ...dup, decision: "post" }] })
          : review({
              rows: [row({}), dup],
              canPost: false,
              blockers: ["UNDECIDED_ROWS"],
              counts: { total: 2, toPost: 1, duplicates: 0, probable: 1, held: 0, transfers: 0, undecided: 1 },
            }),
      {
        [`PATCH ${B}/rows/r-2`]: () => {
          decided = true;
          return undefined;
        },
      },
    );
    const decisions = await screen.findByRole("region", { name: "Needs your decision" });
    expect(within(decisions).getByText(/Client payment/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 1 transaction" })).toBeDisabled();
    await userEvent.click(within(decisions).getByRole("button", { name: "Add anyway: CLIENT PAYMENT" }));
    expect(await screen.findByRole("button", { name: "Add 2 transactions" })).toBeEnabled();
    expect(writes(calls)).toEqual([{ method: "PATCH", path: `${B}/rows/r-2`, body: { decision: "post" } }]);
  });

  test("a transfer row reads Transfer ↔ <account>, and the repoint is spelled out", async () => {
    const note =
      "Also move the 02/04/2026 payment of 500.00 from Credit Cards Payable to Credit Card Payments in Transit";
    renderReview(
      review({
        rows: [
          row({
            description: "PAYMENT TO SUMMIT",
            amountCents: "-50000",
            transfer: {
              kind: "cardPayment",
              counterpart: {
                type: "existingCardPayable",
                id: "e-9",
                accountName: "Summit card",
                date: "2026-02-04",
                amountCents: "50000",
                description: "Payment",
                locked: false,
              },
              score: 0.9,
              existingEntryAction: "repointToClearing",
              confirmed: false,
              note,
              correctionLink: null,
            },
          }),
        ],
      }),
    );
    const grid = await screen.findByRole("grid", { name: "Statement rows" });
    expect(within(grid).getByText("Transfer ↔ Summit card")).toBeInTheDocument();
    const decisions = screen.getByRole("region", { name: "Needs your decision" });
    expect(within(decisions).getByText(note)).toBeInTheDocument();
    expect(within(decisions).getByRole("button", { name: "Confirm transfer: PAYMENT TO SUMMIT" })).toBeEnabled();
  });

  test("the category pickers never offer the statement's own account (final review A I3)", async () => {
    renderReview(
      review({
        groups: [{ payeeKey: "GITHUB INC", label: "Github Inc", count: 3, totalCents: "-1200", ledgerId: null }],
      }),
      { [`GET ${co}/source-accounts`]: ACCOUNTS },
    );
    const groups = await screen.findByRole("region", { name: "Categorize" });
    await waitFor(async () => {
      await userEvent.click(within(groups).getByRole("combobox", { name: "Category for Github Inc" }));
      // The statement's own account (Checking) is not offered; no option shows a code.
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Software", "Meals"]);
    });
  });

  test("categorizing a payee group with Save as a rule sends payeeKey, ledgerId and saveRule", async () => {
    const { calls } = renderReview(
      review({
        groups: [{ payeeKey: "GITHUB INC", label: "Github Inc", count: 3, totalCents: "-1200", ledgerId: null }],
      }),
      { [`POST ${B}/groups`]: { updated: 3, rule: null } },
    );
    const groups = await screen.findByRole("region", { name: "Categorize" });
    expect(within(groups).getByText("Github Inc")).toBeInTheDocument();
    await userEvent.type(within(groups).getByRole("combobox", { name: "Category for Github Inc" }), "Software");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(groups).getByRole("checkbox", { name: "Save as a rule" }));
    await userEvent.click(within(groups).getByRole("button", { name: "Apply to Github Inc" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ payeeKey: "GITHUB INC", ledgerId: "l-soft", saveRule: true });
  });

  test("Suggest categories prefills the pickers; applying the suggestion as offered sends source ai", async () => {
    const { calls } = renderReview(
      review({
        groups: [{ payeeKey: "GITHUB INC", label: "Github Inc", count: 3, totalCents: "-1200", ledgerId: null }],
      }),
      {
        "GET /api/ai/settings": { enabled: ["fake"], defaultProvider: "fake", overrides: {}, models: {} },
        [`POST ${B}/suggest-categories`]: {
          providerId: "fake",
          providerLabel: "Test provider",
          suggestions: [{ payeeKey: "GITHUB INC", ledgerId: "l-soft", ledgerName: "Software", why: "Code hosting" }],
        },
        [`POST ${B}/groups`]: { updated: 3, rule: null },
      },
    );
    const groups = await screen.findByRole("region", { name: "Categorize" });
    expect(writes(calls)).toEqual([]);
    await userEvent.click(await within(groups).findByRole("button", { name: "Suggest categories" }));
    expect(await within(groups).findByText("Suggested by Test provider")).toBeInTheDocument();
    expect(within(groups).getByRole("combobox", { name: "Category for Github Inc" })).toHaveValue("Software");
    await userEvent.click(within(groups).getByRole("button", { name: "Apply to Github Inc" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1]?.body).toEqual({
      payeeKey: "GITHUB INC",
      ledgerId: "l-soft",
      saveRule: false,
      source: "ai",
    });
  });

  test("rows too old to add say so, with the lock date, and offer no Add action", async () => {
    renderReview(
      review({
        rows: [
          row({}),
          row({ id: "r-h", index: 1, date: "2025-12-30", description: "LATE FEE", status: "held", decision: null }),
        ],
        counts: { total: 2, toPost: 1, duplicates: 0, probable: 0, held: 1, transfers: 0, undecided: 0 },
      }),
    );
    const grid = await screen.findByRole("grid", { name: "Statement rows" });
    const heldRow = within(grid).getByRole("row", { name: /LATE FEE/ });
    expect(within(heldRow).getByText("Too old to add (books locked through Dec 31, 2025)")).toBeInTheDocument();
    expect(within(heldRow).queryByRole("button", { name: /^Add/ })).not.toBeInTheDocument();
    const held = screen.getByRole("region", { name: "Too old to add (books locked through Dec 31, 2025)" });
    expect(within(held).getByRole("button", { name: "Dismiss: LATE FEE" })).toBeInTheDocument();
    expect(within(held).getByRole("button", { name: "Fix in a later month: LATE FEE" })).toBeInTheDocument();
  });

  test("a scan explains itself and offers Read with <provider>; without one, the Settings hint", async () => {
    const scan = {
      batch: { ...review().batch, format: "pdf" as const, extractor: "pdfLocal" as const, fileName: "scan.pdf" },
      parse: { ok: false as const, reason: "imageOnly" as const, message: "This PDF is a scanned image" },
      rows: [],
      canPost: false,
      blockers: ["PARSE_FAILED" as const, "NEEDS_BALANCES" as const],
    };
    const { calls } = renderReview(review({ ...scan, aiOffer: { providerId: "fake", label: "Test provider" } }), {
      [`POST ${B}/read-with-ai`]: review(),
    });
    const problem = await screen.findByRole("region", { name: "Can't read it" });
    expect(within(problem).getByText(/looks like a scan/)).toBeInTheDocument();
    await userEvent.click(within(problem).getByRole("button", { name: "Read with Test provider" }));
    await waitFor(() => expect(writes(calls).map((c) => c.path)).toEqual([`${B}/read-with-ai`]));
  });

  test("Read with <provider> marks Settings' AI usage out of date (the run is counted)", async () => {
    const scan = {
      parse: { ok: false as const, reason: "imageOnly" as const, message: "This PDF is a scanned image" },
      aiOffer: { providerId: "fake" as const, label: "Test provider" },
      rows: [],
      canPost: false,
      blockers: ["PARSE_FAILED" as const],
    };
    const { queryClient } = renderReview(review(scan), { [`POST ${B}/read-with-ai`]: review() });
    const usageKey = queryKeys.ai("usage", { since: "2026-02-01" });
    queryClient.setQueryData(usageKey, []);
    const problem = await screen.findByRole("region", { name: "Can't read it" });
    await userEvent.click(within(problem).getByRole("button", { name: "Read with Test provider" }));
    await waitFor(() => expect(queryClient.getQueryState(usageKey)?.isInvalidated).toBe(true));
  });

  test("with no AI provider on, a scan shows the hint with a link to Settings", async () => {
    renderReview(
      review({
        batch: { ...review().batch, format: "pdf", extractor: "pdfLocal" },
        parse: { ok: false, reason: "imageOnly", message: "This PDF is a scanned image" },
        aiOffer: { reason: "Turn on an AI provider in Settings → AI providers to read this file." },
        aiAttempt: { ok: false, message: "The AI couldn't read this file (it took too long)", providerId: "fake" },
        rows: [],
        canPost: false,
        blockers: ["PARSE_FAILED"],
      }),
    );
    const problem = await screen.findByRole("region", { name: "Can't read it" });
    expect(within(problem).getByText(/Turn on an AI provider/)).toBeInTheDocument();
    expect(within(problem).getByRole("link", { name: "Settings → AI providers" })).toHaveAttribute("href", "/settings");
    expect(screen.getByText(/it took too long/)).toBeInTheDocument();
  });

  test("skipped lines are listed and one click acknowledges them", async () => {
    const { calls } = renderReview(
      review({
        acknowledge: { items: ['Line 17 skipped: unreadable date "End of statement"'], acknowledgedAt: null },
        canPost: false,
        blockers: ["UNACKNOWLEDGED_SKIPS"],
      }),
      { [`POST ${B}/acknowledge`]: undefined },
    );
    const skipped = await screen.findByRole("region", { name: "Skipped lines" });
    expect(within(skipped).getByText(/End of statement/)).toBeInTheDocument();
    expect(screen.getByText("Can't add yet: Acknowledge the skipped lines.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Check this file" })).toBeNull();
    await userEvent.click(within(skipped).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(writes(calls).map((c) => c.path)).toEqual([`${B}/acknowledge`]));
  });

  describe("a bank's QuickBooks file", () => {
    const ofxBatch = { ...review().batch, format: "ofx" as const, extractor: "ofx" as const, fileName: "jan.qbo" };
    const CHECK_LINE = "This file is for the account ending 5678. Check it is Checking before adding.";

    test("its points to check get their own panel, not Skipped lines", async () => {
      const { calls } = renderReview(
        review({
          batch: ofxBatch,
          acknowledge: { items: [CHECK_LINE], acknowledgedAt: null },
          canPost: false,
          blockers: ["UNACKNOWLEDGED_SKIPS"],
        }),
        { [`POST ${B}/acknowledge`]: undefined },
      );
      const panel = await screen.findByRole("region", { name: "Check this file" });
      expect(
        within(panel).getByText("Your bank's file needs a look before it is added. Check each point below."),
      ).toBeInTheDocument();
      expect(within(panel).getByText(CHECK_LINE)).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Skipped lines" })).toBeNull();
      expect(screen.queryByText(/weren't read as transactions/)).toBeNull();
      expect(
        screen.getByText("Can't add yet: Check the points about this file, then acknowledge them."),
      ).toBeInTheDocument();
      expect(bareOfx(document.body.textContent ?? "")).toBe(false);
      await userEvent.click(within(panel).getByRole("button", { name: "Acknowledge" }));
      await waitFor(() => expect(writes(calls).map((c) => c.path)).toEqual([`${B}/acknowledge`]));
    });

    test("the same point or warning twice (two rows on one day) is listed twice, with no key clash", async () => {
      const held = "Your bank's file has a transaction on January 12, 2026 in another currency (EUR). Add it by hand.";
      const warning = "Your bank's file has a transaction on January 11, 2026 with no amount. It was left out.";
      const errors: unknown[] = [];
      const original = console.error;
      console.error = (...args: unknown[]) => errors.push(args);
      try {
        renderReview(
          review({
            batch: ofxBatch,
            warnings: [warning, warning],
            acknowledge: { items: [held, held], acknowledgedAt: null },
            canPost: false,
            blockers: ["UNACKNOWLEDGED_SKIPS"],
          }),
        );
        const panel = await screen.findByRole("region", { name: "Check this file" });
        expect(within(panel).getAllByText(held)).toHaveLength(2);
        expect(screen.getAllByText(warning)).toHaveLength(2);
        expect(errors.filter((e) => String(e).includes("same key"))).toEqual([]);
      } finally {
        console.error = original;
      }
    });

    test("a file it can't use shows the reader's own words, never 'PDF'", async () => {
      const message = "This is a credit card file. Choose Credit card statement and the card.";
      renderReview(
        review({
          batch: ofxBatch,
          parse: { ok: false, reason: "unrecognized", message },
          rows: [],
          canPost: false,
          blockers: ["PARSE_FAILED", "NEEDS_BALANCES"],
        }),
      );
      const problem = await screen.findByRole("region", { name: "Can't read it" });
      expect(within(problem).getByText(message)).toBeInTheDocument();
      expect(problem).not.toHaveTextContent(/PDF/);
    });

    test("an unreadable file shows the reader's own words", async () => {
      const message = "Your bank's file says: Account not found";
      renderReview(
        review({
          batch: ofxBatch,
          parse: { ok: false, reason: "unreadable", message },
          rows: [],
          canPost: false,
          blockers: ["PARSE_FAILED"],
        }),
      );
      const problem = await screen.findByRole("region", { name: "Can't read it" });
      expect(within(problem).getByText(message)).toBeInTheDocument();
    });

    test("offers no Change columns", async () => {
      renderReview(review({ batch: ofxBatch }));
      await screen.findByRole("region", { name: "Matches your statement" });
      expect(screen.queryByRole("button", { name: "Change columns" })).toBeNull();
    });
  });

  test("posting shows the summary with a link to the batch's transactions", async () => {
    let posted = false;
    renderReview(
      () => (posted ? review({ batch: { ...review().batch, status: "posted" }, canPost: false }) : review()),
      {
        [`POST ${B}/post`]: () => {
          posted = true;
          return {
            posted: 2,
            skipped: 3,
            held: 0,
            transfersMatched: 2,
            entriesRepointed: 1,
            needsCorrection: [{ entryId: "e-1", link: "/journal-entries?entry=e-1&correct=1" }],
            warnings: [],
          };
        },
      },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add 2 transactions" }));
    expect(
      await screen.findByText(
        "Added 2 · skipped 3 duplicates · 2 transfers matched · 1 earlier payment moved to Credit Card Payments in Transit",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View these transactions" })).toHaveAttribute(
      "href",
      "/transactions?batch=b-1",
    );
    expect(screen.getByText("Fix in a later month (1)")).toBeInTheDocument();
  });
});

describe("Tie-out: continuity on every import and the starting-balance offer (A1)", () => {
  afterEach(() => localStorage.clear());

  const FIX: StartingBalanceFix = {
    sourceAccountId: "sa-chk",
    accountName: "Checking",
    accountClass: "bank",
    date: "2026-02-28",
    amountCents: "100000",
    currentCents: null,
    differenceCents: "-100000",
    lockedThrough: null,
  };
  const MARCH = { ...review().balances, periodStart: "2026-03-01", periodEnd: "2026-03-31" };
  /** A first import into Checking with no starting balance: the books are at 0.00 the day before. */
  const firstImportGap = (over: Partial<BatchReview> = {}): BatchReview =>
    review({
      balances: MARCH,
      continuity: { status: "gap", ledgerBalanceCents: "0" },
      startingBalanceFix: FIX,
      ...over,
    });
  const GAP_LINE = "Your books show 0.00 on Feb 28; this statement starts at 1,000.00";
  const BUTTON = "Start Checking at 1,000.00 on Feb 28, 2026";

  test('a first-import gap shows "Your books show 0.00 on Feb 28; this statement starts at 1,000.00" and "Start Checking at 1,000.00 on Feb 28, 2026"', async () => {
    renderReview(firstImportGap());
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).getByText(GAP_LINE)).toHaveClass("mb-report__warning");
    expect(within(tie).getByRole("button", { name: BUTTON })).toBeInTheDocument();
    expect(within(tie).getByText("You can change it later under Accounts → Edit.")).toBeInTheDocument();
    expect(within(tie).queryByText("Starts where your books leave off")).toBeNull();
    // A gap never blocks posting.
    expect(screen.getByRole("button", { name: "Add 2 transactions" })).toBeEnabled();
  });

  test("pressing it PUTs the starting balance and refetches the review", async () => {
    let applied = false;
    const connected = review({ balances: MARCH, continuity: { status: "connected", ledgerBalanceCents: "100000" } });
    const { calls } = renderReview(() => (applied ? connected : firstImportGap()), {
      [`PUT ${co}/source-accounts/sa-chk`]: () => {
        applied = true;
        return sourceAccount();
      },
    });
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    await userEvent.click(within(tie).getByRole("button", { name: BUTTON }));
    expect(await within(tie).findByText("Starts where your books leave off")).toBeInTheDocument();
    expect(within(tie).queryByText(GAP_LINE)).toBeNull();
    expect(within(tie).queryByRole("button", { name: BUTTON })).toBeNull();
    expect(screen.getByText("Checking now starts at 1,000.00 on Feb 28, 2026.")).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      {
        method: "PUT",
        path: `${co}/source-accounts/sa-chk`,
        body: { openingBalance: { date: "2026-02-28", amountCents: "100000" } },
      },
    ]);
    expect(calls.filter((c) => c.method === "GET" && c.path === B).length).toBeGreaterThanOrEqual(2);
  });

  test('a tied-out file reads "✓ Matches your statement"', async () => {
    renderReview(review());
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).getByText("✓ Matches your statement")).toBeInTheDocument();
    expect(within(tie).queryByText(/Ties out/)).toBeNull();
  });

  test("nothing to compare shows no continuity line", async () => {
    renderReview(review({ continuity: { status: "unknown", ledgerBalanceCents: "0" } }));
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).queryByText(/Starts where your books leave off|Your books show/)).toBeNull();
  });

  test("no offer on a posted batch or the mirror", async () => {
    const posted = firstImportGap({
      batch: { ...review().batch, status: "posted", postedAt: "2026-03-02T10:00:00.000Z" },
      canPost: false,
    });
    renderReview(posted);
    const tie = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(tie).getByText(GAP_LINE)).toBeInTheDocument();
    expect(within(tie).queryByRole("button", { name: BUTTON })).toBeNull();
    expect(within(tie).queryByText(/You can change it later/)).toBeNull();
    cleanup();

    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = `/api/companies/${MIRROR.id}`;
    renderInShell(
      "/import/b-1",
      {
        ...defaultRoutes(),
        ...NO_AI_ROUTES,
        "GET /api/ai/settings": { enabled: [], defaultProvider: null, overrides: {}, models: {} },
        [`GET ${mirror}/ledgers`]: LEDGERS,
        [`GET ${mirror}/imports/b-1`]: firstImportGap(),
      },
      IMPORT_SCREENS,
    );
    expect(await screen.findByText(MIRROR_BANNER)).toBeInTheDocument();
    const mirrored = await screen.findByRole("region", { name: "Matches your statement" });
    expect(within(mirrored).getByText(GAP_LINE)).toBeInTheDocument();
    expect(within(mirrored).queryByRole("button", { name: BUTTON })).toBeNull();
    expect(within(mirrored).queryByText(/You can change it later/)).toBeNull();
  });
});

function HashProbe() {
  return <output data-testid="hash">{useLocation().hash}</output>;
}

describe("A Mercury sync batch's review", () => {
  const mercury = () =>
    review({
      batch: { ...review().batch, format: "mercuryApi", extractor: "mercuryApi", fileName: null },
    });
  const SCREENS = [
    ...IMPORT_SCREENS,
    {
      path: "settings",
      element: <HashProbe />,
    },
  ];
  const renderMercury = (answer: BatchReview | ((c: Call) => unknown), routes: Record<string, unknown> = {}) =>
    renderInShell(
      "/import/b-1",
      {
        ...defaultRoutes(),
        ...NO_AI_ROUTES,
        "GET /api/ai/settings": { enabled: [], defaultProvider: null, overrides: {}, models: {} },
        [`GET ${co}/ledgers`]: LEDGERS,
        [`GET ${B}`]: answer,
        ...routes,
      },
      SCREENS,
    );

  test("says it came from the Mercury sync, never like a file import", async () => {
    renderMercury(mercury());
    expect(
      await screen.findByRole("heading", { level: 1, name: "Mercury sync for Checking: check and add" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Review import")).toBeNull();
    expect(await screen.findByText("Checking · Waiting for your OK")).toBeInTheDocument();
  });

  test("posting a Mercury batch returns to Settings", async () => {
    let posted = false;
    const { calls } = renderMercury(
      () => (posted ? { ...mercury(), batch: { ...mercury().batch, status: "posted" }, canPost: false } : mercury()),
      {
        [`POST ${B}/post`]: () => {
          posted = true;
          return {
            posted: 2,
            skipped: 0,
            held: 0,
            transfersMatched: 0,
            entriesRepointed: 0,
            needsCorrection: [],
            warnings: [],
          };
        },
      },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add 2 transactions" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/settings$/));
    expect(screen.getByTestId("hash")).toHaveTextContent("#mercury-review");
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/post`]);
  });

  test("posting a Mercury batch refetches the sync status, so Settings no longer lists it", async () => {
    const statusCalls = (calls: Call[]) =>
      calls.filter((c) => c.method === "GET" && c.path.endsWith("/mercury/sync/status"));
    const { calls } = renderMercury(mercury(), {
      [`GET ${co}/mercury/connection`]: {
        connected: true,
        tokenLast4: "3456",
        org: null,
        syncStart: "2026-11-22",
        status: "connected",
        statusMessage: null,
        envFileExists: false,
        hasComparison: false,
      },
      [`GET ${co}/mercury/sync/status`]: {
        lastRun: null,
        lastOkAt: null,
        nextRunAfter: null,
        accounts: [],
        pendingReviewBatches: 0,
        reviewBatches: [],
        lastInvoiceSync: null,
      },
      [`POST ${B}/post`]: {
        posted: 2,
        skipped: 0,
        held: 0,
        transfersMatched: 0,
        entriesRepointed: 0,
        needsCorrection: [],
        warnings: [],
      },
    });
    await waitFor(() => expect(statusCalls(calls)).toHaveLength(1));
    await userEvent.click(await screen.findByRole("button", { name: "Add 2 transactions" }));
    await waitFor(() => expect(statusCalls(calls).length).toBeGreaterThan(1));
  });

  test("Mercury post with a held row stays on the page and shows the warning", async () => {
    let posted = false;
    renderMercury(
      () => (posted ? { ...mercury(), batch: { ...mercury().batch, status: "posted" }, canPost: false } : mercury()),
      {
        [`POST ${B}/post`]: () => {
          posted = true;
          return {
            posted: 1,
            skipped: 0,
            held: 1,
            transfersMatched: 0,
            entriesRepointed: 0,
            needsCorrection: [],
            warnings: ["1 transaction is in a closed period and was held."],
          };
        },
      },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add 2 transactions" }));
    expect(await screen.findByText("1 transaction is in a closed period and was held.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View these transactions" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/import\/b-1$/);
  });

  test("a file import's page and Post are unchanged", async () => {
    renderReview(review());
    expect(await screen.findByRole("heading", { level: 1, name: "Review import" })).toBeInTheDocument();
    expect(await screen.findByText("Checking · Waiting for your OK")).toBeInTheDocument();
  });
});

describe("Discard", () => {
  test("asks first, then returns to the chooser once the import is discarded", async () => {
    let discarded = false;
    const { calls } = renderReview(
      () => (discarded ? review({ batch: { ...review().batch, status: "discarded" }, canPost: false }) : review()),
      {
        [`POST ${B}/discard`]: () => {
          discarded = true;
          return undefined;
        },
        [`GET ${co}/source-accounts`]: ACCOUNTS,
      },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard february.csv?" });
    expect(writes(calls)).toEqual([]);
    await userEvent.click(within(confirm).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/import$/));
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/discard`]);
    expect(await screen.findByText("Discarded february.csv.")).toBeInTheDocument();
  });

  test("while discarding, Discard is aria-disabled and a second press sends nothing", async () => {
    let settle: (answer: unknown) => void = () => {};
    const held = new Promise<unknown>((resolve) => {
      settle = resolve;
    });
    const { calls } = renderReview(review(), {
      [`POST ${B}/discard`]: () => held,
      [`GET ${co}/source-accounts`]: ACCOUNTS,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard february.csv?" });
    const discard = within(confirm).getByRole("button", { name: "Discard" });
    expect(discard).not.toHaveAttribute("aria-disabled");
    await userEvent.click(discard);
    await waitFor(() => expect(discard).toHaveAttribute("aria-disabled", "true"));
    expect(discard).not.toBeDisabled();
    discard.focus();
    expect(discard).toHaveFocus();
    await userEvent.click(discard);
    await userEvent.keyboard("{Enter}");
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/discard`]);
    settle(undefined);
    expect(await screen.findByText("Discarded february.csv.")).toBeInTheDocument();
  });

  test("Cancel keeps the import and sends nothing", async () => {
    const { calls } = renderReview(review(), { [`GET ${co}/source-accounts`]: ACCOUNTS });
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard february.csv?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Discard february.csv?" })).toBeNull();
    expect(writes(calls)).toEqual([]);
  });
});

describe("Discard and Undo say what happens (final review C I2)", () => {
  const discardCopy = async (over: Partial<BatchReview>) => {
    renderReview(review(over), { [`GET ${co}/source-accounts`]: ACCOUNTS });
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    return screen.findByRole("dialog", { name: /^Discard .*\?$/ });
  };

  test("a file: nothing reaches the books, upload it again later", async () => {
    const dialog = await discardCopy({});
    expect(dialog).toHaveAccessibleDescription(
      "Nothing from this file is in your books. You can upload it again later.",
    );
  });

  test("a Mercury sync batch: its transactions come back on the next sync", async () => {
    const dialog = await discardCopy({ batch: { ...review().batch, format: "mercuryApi", fileName: null } });
    expect(dialog).toHaveAccessibleDescription(
      "Nothing from it reaches the books. These Mercury transactions come back on the next sync.",
    );
  });

  test("a batch with a posted held-row correction: the correction stays in the books", async () => {
    const held = row({ id: "r-h", status: "held", correctionEntryId: "e-fix" });
    const dialog = await discardCopy({ rows: [row({}), held] });
    expect(dialog).toHaveAccessibleDescription(
      "The rest of it never reaches the books, but the fix you added for a row that was too old to add stays in the books. You can upload the file again later.",
    );
  });

  test("a Mercury sync batch with a posted held-row correction: that one stays, the others come back (N1)", async () => {
    const held = row({ id: "r-h", status: "held", correctionEntryId: "e-fix" });
    const dialog = await discardCopy({
      batch: { ...review().batch, format: "mercuryApi", fileName: null },
      rows: [row({}), held],
    });
    expect(dialog).toHaveAccessibleDescription(
      "The rest of it never reaches the books, but the fix you added for a row that was too old to add stays in the books. The other Mercury transactions come back on the next sync.",
    );
  });

  test("Undo of a Mercury sync batch says its transactions come back on the next sync", async () => {
    renderInShell(
      "/accounts",
      {
        ...defaultRoutes(),
        [`GET ${co}/source-accounts`]: [ACCOUNTS[0]],
        [`GET ${co}/imports`]: [
          {
            id: "b-1",
            fileName: null,
            sourceAccountId: "sa-chk",
            sourceAccountName: "Checking",
            statementKind: "bank",
            format: "mercuryApi",
            status: "posted",
            periodStart: "2026-02-01",
            periodEnd: "2026-02-28",
            posted: 3,
            createdAt: "2026-03-01T10:00:00.000Z",
            postedAt: "2026-03-01T10:05:00.000Z",
          },
        ],
      },
      [{ path: "accounts", element: <AccountsScreen /> }],
    );
    await userEvent.click(await screen.findByRole("button", { name: "Import history for Checking" }));
    const panel = await screen.findByRole("dialog", { name: "Import history" });
    await userEvent.click(await within(panel).findByRole("button", { name: "Undo Mercury sync" }));
    const confirm = await screen.findByRole("dialog", { name: "Undo this import?" });
    expect(confirm).toHaveAccessibleDescription(
      "The 3 transactions this Mercury sync added leave the books. They come back on the next sync.",
    );
  });
});

describe("Import history on Accounts", () => {
  test("Undo asks for confirmation and shows the locked month in plain words on 409", async () => {
    const { calls } = renderInShell(
      "/accounts",
      {
        ...defaultRoutes(),
        [`GET ${co}/source-accounts`]: [ACCOUNTS[0]],
        [`GET ${co}/imports`]: [
          {
            id: "b-1",
            fileName: "february.csv",
            sourceAccountId: "sa-chk",
            sourceAccountName: "Checking",
            statementKind: "bank",
            format: "csv",
            status: "posted",
            periodStart: "2026-02-01",
            periodEnd: "2026-02-28",
            posted: 42,
            createdAt: "2026-03-01T10:00:00.000Z",
            postedAt: "2026-03-01T10:05:00.000Z",
          },
        ],
        [`POST ${B}/undo`]: apiError(409, "UNDO_LOCKED", "Part of this import is in a closed period"),
      },
      [{ path: "accounts", element: <AccountsScreen /> }],
    );
    await userEvent.click(await screen.findByRole("button", { name: "Import history for Checking" }));
    const panel = await screen.findByRole("dialog", { name: "Import history" });
    const history = await within(panel).findByRole("table", { name: "Imports" });
    const line = within(history).getByRole("row", { name: /february\.csv/ });
    expect(within(line).getByText("Added")).toBeInTheDocument();
    expect(within(line).getByText("42")).toBeInTheDocument();
    await userEvent.click(within(line).getByRole("button", { name: "Undo february.csv" }));
    const confirm = await screen.findByRole("dialog", { name: "Undo this import?" });
    expect(writes(calls)).toEqual([]);
    await userEvent.click(within(confirm).getByRole("button", { name: "Undo import" }));
    // UNDO_LOCKED in plain words (spec §5.8), never the server's "closed period", with the way to unlock.
    const alert = await within(confirm).findByRole("alert");
    expect(alert).toHaveTextContent("Part of this import is in a locked month, so it can't be undone.");
    expect(alert).not.toHaveTextContent(/closed/);
    expect(within(alert).getByRole("link", { name: "Unlock a month" })).toHaveAttribute("href", "/month-end/lock");
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/undo`]);
  });
});

describe("Import history: waiting imports", () => {
  const history = (over: Record<string, unknown>) => ({
    id: "b-1",
    fileName: null,
    sourceAccountId: "sa-chk",
    sourceAccountName: "Checking",
    statementKind: "bank",
    format: "mercuryApi",
    status: "staged",
    periodStart: "2026-02-01",
    periodEnd: "2026-02-28",
    posted: 0,
    createdAt: "2026-03-01T10:00:00.000Z",
    postedAt: null,
    ...over,
  });
  let calls: Call[] = [];
  const open = async (rows: unknown[], routes: Record<string, unknown> = {}) => {
    ({ calls } = renderInShell(
      "/accounts",
      { ...defaultRoutes(), [`GET ${co}/source-accounts`]: [ACCOUNTS[0]], [`GET ${co}/imports`]: rows, ...routes },
      [{ path: "accounts", element: <AccountsScreen /> }],
    ));
    await userEvent.click(await screen.findByRole("button", { name: "Import history for Checking" }));
    const panel = await screen.findByRole("dialog", { name: "Import history" });
    return within(await within(panel).findByRole("table", { name: "Imports" }));
  };

  test('a Mercury sync batch in Import history reads "Waiting for your OK"', async () => {
    const table = await open([history({})]);
    const line = table.getByRole("row", { name: /Mercury sync/ });
    expect(within(line).getByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(line).queryByText("In review")).toBeNull();
    expect(within(line).getByRole("link", { name: "Review and add" })).toHaveAttribute("href", "/import/b-1");
  });

  test('a waiting file import reads "Waiting for your OK" with Continue and Discard', async () => {
    const table = await open([history({ format: "csv", fileName: "february.csv" })]);
    const line = table.getByRole("row", { name: /february\.csv/ });
    expect(within(line).getByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(line).queryByText("In review")).toBeNull();
    expect(within(line).getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/import/b-1");
    expect(within(line).getByRole("button", { name: "Discard february.csv" })).toBeInTheDocument();
  });

  test("Discard asks first; Cancel discards nothing", async () => {
    const table = await open([history({ format: "csv", fileName: "february.csv" })]);
    await userEvent.click(table.getByRole("button", { name: "Discard february.csv" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard february.csv?" });
    expect(confirm).toHaveAccessibleDescription(
      "Nothing from this file is in your books. You can upload it again later.",
    );
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Discard february.csv?" })).toBeNull();
    expect(writes(calls)).toEqual([]);
  });

  test("confirming Discard sends one POST and says so", async () => {
    const table = await open([history({ format: "pdf", fileName: "feb.pdf" })], {
      [`POST ${B}/discard`]: undefined,
    });
    await userEvent.click(table.getByRole("button", { name: "Discard feb.pdf" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard feb.pdf?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discarded feb.pdf.")).toBeInTheDocument();
    expect(writes(calls).map((c) => c.path)).toEqual([`${B}/discard`]);
  });

  test("a waiting Mercury batch has no Discard", async () => {
    const table = await open([history({})]);
    const line = table.getByRole("row", { name: /Mercury sync/ });
    expect(within(line).queryByRole("button", { name: /Discard/ })).toBeNull();
  });
});

describe("Save as a rule skips a group named only by bank prefixes (A4)", () => {
  const SKIPPED = 'Not saved as a rule: "WIRE IN" would match too many different payments.';
  const wires = () =>
    review({ groups: [{ payeeKey: "WIRE IN", label: "Wire In", count: 2, totalCents: "300", ledgerId: null }] });

  async function applyWithRule(answer: unknown) {
    const { calls } = renderReview(wires(), { [`POST ${B}/groups`]: answer });
    const groups = await screen.findByRole("region", { name: "Categorize" });
    await userEvent.type(within(groups).getByRole("combobox", { name: "Category for Wire In" }), "Software");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(groups).getByRole("checkbox", { name: "Save as a rule" }));
    await userEvent.click(within(groups).getByRole("button", { name: "Apply to Wire In" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
  }

  test("a skipped rule says why, as text in a status message", async () => {
    await applyWithRule({ updated: 2, rule: null, ruleSkipped: "tooGeneral" });
    const message = await screen.findByText(SKIPPED);
    expect(message.closest('[role="status"]')).not.toBeNull();
  });

  test("a rule that was not skipped shows no such message", async () => {
    await applyWithRule({ updated: 2, rule: null, ruleSkipped: null });
    await waitFor(() => expect(screen.queryByText(/Not saved as a rule/)).toBeNull());
  });
});
