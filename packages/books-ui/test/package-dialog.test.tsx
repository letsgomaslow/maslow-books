import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { MASKED_TAX_IDS_NOTE, type YearEndChecklist, YearEndScreen } from "../src/index";
import { apiError, defaultRoutes, renderInShell, requestedUrls, WORKING } from "./helpers";
import { NOT_READY } from "./year-end-fixtures";

const co = `/api/companies/${WORKING.id}`;
const READY: YearEndChecklist = { ...NOT_READY, ready: true, items: NOT_READY.items.map((i) => ({ ...i, ok: true })) };

const zipReply = () =>
  new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
    status: 200,
    headers: {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="acme-2026-cpa-package.zip"',
    },
  });

function renderAt(checklist: YearEndChecklist, cpaPackage: unknown = zipReply) {
  return renderInShell(
    "/taxes/year-end?year=2026",
    { ...defaultRoutes(), [`GET ${co}/tax/year-end`]: checklist, [`GET ${co}/cpa-package`]: cpaPackage },
    [{ path: "taxes/year-end", element: <YearEndScreen today="2026-11-23" /> }],
  );
}

let saved: string[] = [];
beforeEach(() => {
  saved = [];
  URL.createObjectURL = vi.fn(() => "blob:package");
  URL.revokeObjectURL = vi.fn();
  // jsdom can't navigate: record the file the browser would save instead.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Package for your accountant dialog", () => {
  test("not ready: the package is still offered, labelled so", async () => {
    renderAt(NOT_READY);
    expect(await screen.findByRole("button", { name: "Download anyway (not ready)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download package for your accountant" })).not.toBeInTheDocument();
  });

  test("ready: Download package for your accountant is the primary action", async () => {
    renderAt(READY);
    const button = await screen.findByRole("button", { name: "Download package for your accountant" });
    expect(button).toHaveClass("mb-button--primary");
  });

  test("says what is masked (not receipts) and offers no tax-ID option; Download asks for the year and receipts", async () => {
    const user = userEvent.setup();
    const { fetch } = renderAt(NOT_READY);
    const trigger = await screen.findByRole("button", { name: "Download anyway (not ready)" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Package for your accountant, 2026" });
    expect(within(dialog).getByText(MASKED_TAX_IDS_NOTE)).toBeInTheDocument();
    expect(MASKED_TAX_IDS_NOTE).toBe(
      "Tax ID numbers in the files Maslow Books writes show only the last 4 digits. Receipts are copied exactly as " +
        "you uploaded them: check them for full card, account or tax ID numbers before you send this file.",
    );
    const group = within(dialog).getByRole("group", { name: "Include receipts?" });
    expect(within(group).getAllByRole("radio")).toHaveLength(2);
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/full numbers in the package|include tax id/i)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Include receipts" }));
    await user.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(await screen.findByRole("status", { name: "Package for your accountant download" })).toHaveTextContent(
      "Downloaded acme-2026-cpa-package.zip.",
    );
    expect(saved).toEqual(["acme-2026-cpa-package.zip"]);
    expect(requestedUrls(fetch).filter((u) => u.includes("/cpa-package"))).toEqual([
      `${co}/cpa-package?year=2026&includeReceipts=true`,
    ]);
    // The dialog closes and focus goes back to the button that opened it.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test("Download can't be pressed until a receipts choice is made", async () => {
    const user = userEvent.setup();
    const { fetch } = renderAt(READY);
    await user.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    const dialog = screen.getByRole("dialog");
    for (const radio of within(dialog).getAllByRole("radio")) expect(radio).not.toBeChecked();
    const download = within(dialog).getByRole("button", { name: "Download" });
    expect(download).toHaveAttribute("aria-disabled", "true");
    expect(download).not.toBeDisabled();
    await user.click(download);
    expect(requestedUrls(fetch).some((u) => u.includes("/cpa-package"))).toBe(false);
    await user.click(within(dialog).getByRole("radio", { name: "Leave receipts out" }));
    expect(download).not.toHaveAttribute("aria-disabled");
  });

  test('"Leave receipts out" asks for includeReceipts=false', async () => {
    const user = userEvent.setup();
    const { fetch } = renderAt(READY);
    await user.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    await user.click(screen.getByRole("radio", { name: "Leave receipts out" }));
    await user.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(requestedUrls(fetch)).toContain(`${co}/cpa-package?year=2026&includeReceipts=false`));
  });

  test('the dialog says "Not ready: 2 checks still to do. The README inside says so too."', async () => {
    const user = userEvent.setup();
    const twoLeft: YearEndChecklist = {
      ...NOT_READY,
      items: NOT_READY.items.map((i) => (i.key === "closed" ? { ...i, ok: true } : i)),
    };
    renderAt(twoLeft);
    await user.click(await screen.findByRole("button", { name: "Download anyway (not ready)" }));
    expect(screen.getByText("Not ready: 2 checks still to do. The README inside says so too.")).toBeInTheDocument();
  });

  test('a ready year says "Ready for your accountant"', async () => {
    const user = userEvent.setup();
    renderAt(READY);
    await user.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    expect(screen.getByText("Ready for your accountant")).toBeInTheDocument();
  });

  it("lists what's inside", async () => {
    const user = userEvent.setup();
    renderAt(READY);
    await user.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    const dialog = screen.getByRole("dialog");
    const list = within(dialog).getByRole("list", { name: "What's inside" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "Profit & loss and balance sheet for 2026",
      "Your year's totals by tax category",
      "Every transaction for the year, for your accountant's detail",
      "Contractors you paid, for 1099 forms (tax IDs masked)",
      "Receipts, if you include them",
      "A note to your accountant saying what's done and what isn't",
    ]);
    // The list comes before the Download button, and the email line after it.
    const download = within(dialog).getByRole("button", { name: "Download" });
    const email = within(dialog).getByText("Email this file to your accountant.");
    expect(list.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(download.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("Esc closes the dialog without a request and returns focus", async () => {
    const user = userEvent.setup();
    const { fetch } = renderAt(READY);
    const trigger = await screen.findByRole("button", { name: "Download package for your accountant" });
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(requestedUrls(fetch).some((u) => u.includes("/cpa-package"))).toBe(false);
  });

  test("a failed download says so in the dialog and the status, and saves nothing", async () => {
    const user = userEvent.setup();
    renderAt(READY, apiError(400, "TAX_IDS_NOT_ALLOWED", "Tax IDs are never included"));
    await user.click(await screen.findByRole("button", { name: "Download package for your accountant" }));
    await user.click(screen.getByRole("radio", { name: "Include receipts" }));
    await user.click(screen.getByRole("button", { name: "Download" }));
    const dialog = screen.getByRole("dialog");
    expect(
      await within(dialog).findByText("Could not download the package: Tax IDs are never included"),
    ).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Package for your accountant download" })).toHaveTextContent(
      "The package for your accountant could not be downloaded.",
    );
    expect(saved).toEqual([]);
  });
});
