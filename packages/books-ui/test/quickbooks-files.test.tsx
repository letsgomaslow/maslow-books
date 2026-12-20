import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import { QuickBooksFiles } from "../src/screens/accountant/QuickBooksFiles";
import { QuickBooksFilesScreen } from "../src/screens/accountant/QuickBooksFilesScreen";
import { apiError, defaultRoutes, MIRROR, mockFetch, requestedUrls, TestProviders, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const FILE = "working-books-2026-01-01-to-2026-12-31-quickbooks.zip";
const STATUS = "Files for QuickBooks download";

const zipReply = (fileName = FILE) =>
  new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
    status: 200,
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${fileName}"` },
  });

/** The fold on its own, with the working business starting its books on `booksStartDate`. */
function renderFiles(booksStartDate: string, reply: unknown = () => zipReply()) {
  const { fetch } = mockFetch({
    ...defaultRoutes(),
    "GET /api/companies": [{ ...WORKING, booksStartDate }, MIRROR],
    [`GET ${co}/quickbooks-files`]: reply,
  });
  render(
    <TestProviders fetch={fetch} initialPath="/for-your-accountant">
      <QuickBooksFiles today="2026-12-19" />
    </TestProviders>,
  );
  return fetch;
}

const qbRequests = (fetch: typeof globalThis.fetch) =>
  requestedUrls(fetch).filter((u) => u.includes("/quickbooks-files"));

let saved: string[] = [];
beforeEach(() => {
  saved = [];
  URL.createObjectURL = vi.fn(() => "blob:quickbooks");
  URL.revokeObjectURL = vi.fn();
  // jsdom can't navigate: record the file the browser would save instead.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Files for QuickBooks", () => {
  it("downloads the default tax year", async () => {
    const user = userEvent.setup();
    const fetch = renderFiles("2026-09-01");
    await user.click(await screen.findByRole("button", { name: "Download files for QuickBooks" }));
    expect(await screen.findByRole("status", { name: STATUS })).toHaveTextContent(`Downloaded ${FILE}`);
    expect(saved).toEqual([FILE]);
    expect(qbRequests(fetch)).toEqual([`${co}/quickbooks-files?from=2026-01-01&to=2026-12-31`]);
  });

  it("a chosen year changes the range", async () => {
    const user = userEvent.setup();
    const fetch = renderFiles("2025-03-01", () => zipReply("working-books-2025-01-01-to-2025-12-31-quickbooks.zip"));
    const picker = await screen.findByLabelText("Tax year");
    await screen.findByRole("option", { name: "2025" });
    await user.selectOptions(picker, "2025");
    await user.click(screen.getByRole("button", { name: "Download files for QuickBooks" }));
    expect(await screen.findByRole("status", { name: STATUS })).toHaveTextContent(
      "Downloaded working-books-2025-01-01-to-2025-12-31",
    );
    expect(qbRequests(fetch)).toEqual([`${co}/quickbooks-files?from=2025-01-01&to=2025-12-31`]);
  });

  it("shows the error in plain words", async () => {
    const user = userEvent.setup();
    const message =
      "The transaction on Jan 5, 2026 (Big import) has more than 999 lines, too many for one QuickBooks file.";
    renderFiles("2026-01-01", apiError(422, "ENTRY_TOO_LONG", message));
    await user.click(await screen.findByRole("button", { name: "Download files for QuickBooks" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`Could not download the files: ${message}`);
    expect(findRetiredWords(alert.textContent ?? "")).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("says it is preparing while the files are made", async () => {
    const user = userEvent.setup();
    let answer: (r: Response) => void = () => undefined;
    const fetch = renderFiles("2026-01-01", () => new Promise<Response>((resolve) => (answer = resolve)));
    const button = await screen.findByRole("button", { name: "Download files for QuickBooks" });
    await user.click(button);
    expect(await screen.findByRole("status", { name: STATUS })).toHaveTextContent(
      "Preparing the files for QuickBooks, 2026…",
    );
    // A second click while preparing sends nothing: one download, one audit row.
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(qbRequests(fetch)).toHaveLength(1);
    answer(zipReply());
    expect(await screen.findByText(`Downloaded ${FILE}`, { exact: false })).toBeInTheDocument();
    expect(saved).toEqual([FILE]);
  });

  it("speaks plainly", async () => {
    const { container } = render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/for-your-accountant">
        <QuickBooksFiles today="2026-12-19" />
      </TestProviders>,
    );
    await screen.findByRole("button", { name: "Download files for QuickBooks" });
    const text = container.textContent ?? "";
    expect(text).toContain("files your accountant can bring into QuickBooks");
    expect(text).toContain("Send the whole file to your accountant. The note inside says how to bring it in.");
    expect(findRetiredWords(text)).toEqual([]);
    expect(text).not.toMatch(/IIF|journal/i);
  });
});

describe("Files for QuickBooks page (Classic's Reports › Files for QuickBooks)", () => {
  it("has its own heading and the same download button", async () => {
    const { fetch } = mockFetch({
      ...defaultRoutes(),
      "GET /api/companies": [{ ...WORKING, booksStartDate: "2026-01-01" }, MIRROR],
      [`GET ${co}/quickbooks-files`]: () => zipReply(),
    });
    render(
      <TestProviders fetch={fetch} initialPath="/reports/quickbooks-files">
        <QuickBooksFilesScreen />
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: /Files for QuickBooks/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Download files for QuickBooks" })).toBeInTheDocument();
  });
});
