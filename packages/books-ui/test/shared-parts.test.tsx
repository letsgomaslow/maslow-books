import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test, vi } from "vitest";
import { ClosedPeriodNote } from "../src/components/ClosedPeriodNote";
import { Dialog } from "../src/components/Dialog";
import { ErrorAlert } from "../src/components/ErrorAlert";
import { HelpTerm } from "../src/components/HelpTerm";
import { PageHeader } from "../src/components/shell/PageHeader";
import { isCorrection } from "../src/screens/journal/correction";
import { defaultRoutes, mockFetch, TestProviders } from "./helpers";

/** The pieces several screens used to copy: one implementation each. */
describe("shared UI parts", () => {
  test("isCorrection reads a journal row and an entry detail alike", () => {
    const row = { priorPeriodCorrection: false, creationSource: "manual" };
    expect(isCorrection(row)).toBe(false);
    expect(isCorrection({ ...row, priorPeriodCorrection: true })).toBe(true);
    expect(isCorrection({ ...row, creationSource: "correction" })).toBe(true);
    expect(isCorrection({ ...row, correctsEntryId: "e4" })).toBe(true);
    expect(isCorrection({ ...row, correctsEntryId: null })).toBe(false);
  });

  test("ErrorAlert announces a message and renders nothing without one", () => {
    const { container } = render(<ErrorAlert message={null} />);
    expect(container).toBeEmptyDOMElement();
    render(<ErrorAlert message="Could not load tasks: boom" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load tasks: boom");
  });

  test("ClosedPeriodNote names the company's close date", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch}>
        <ClosedPeriodNote />
      </TestProviders>,
    );
    expect(
      await screen.findByText("Locked through Dec 31, 2025. Transactions on or before this date can't change."),
    ).toBeInTheDocument();
  });

  it("PageHeader shows a subtitle", () => {
    render(<PageHeader title="Receipts" subtitle="Attach receipts to transactions so your CPA has the proof." />);
    const subtitle = screen.getByText("Attach receipts to transactions so your CPA has the proof.");
    expect(subtitle.tagName).toBe("P");
    expect(subtitle).toHaveClass("mb-page-header__subtitle");
    expect(screen.getByRole("heading", { level: 1, name: "Receipts" })).toBeInTheDocument();
  });

  it("PageHeader shows no subtitle line without one", () => {
    const { container } = render(<PageHeader title="Receipts" />);
    expect(container.querySelector(".mb-page-header__subtitle")).toBeNull();
  });
});

describe("HelpTerm", () => {
  const renderTerm = (id = "category") => {
    const { fetch } = mockFetch(defaultRoutes());
    return render(
      <TestProviders fetch={fetch}>
        <button type="button">Elsewhere</button>
        <HelpTerm id={id} />
      </TestProviders>,
    );
  };
  const button = () => screen.getByRole("button", { name: "What does Category mean?" });

  it("HelpTerm opens with Enter and Space, closes with Esc and returns focus", async () => {
    const user = userEvent.setup();
    renderTerm();
    expect(button()).toHaveAttribute("aria-expanded", "false");
    await user.tab(); // "Elsewhere"
    await user.tab();
    expect(button()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button()).toHaveAttribute("aria-expanded", "true");
    const popover = document.getElementById(button().getAttribute("aria-controls") ?? "");
    expect(popover).toHaveTextContent("The bucket a transaction is sorted into");
    expect(popover).toBeVisible();
    await user.keyboard("{Escape}");
    expect(button()).toHaveAttribute("aria-expanded", "false");
    expect(popover).not.toBeVisible();
    expect(button()).toHaveFocus();
    await user.keyboard(" ");
    expect(button()).toHaveAttribute("aria-expanded", "true");
  });

  it("HelpTerm gives Esc to the popover alone, even from its link", async () => {
    const user = userEvent.setup();
    renderTerm();
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    await user.click(button());
    screen.getByRole("link", { name: "More in Help" }).focus();
    await user.keyboard("{Escape}");
    document.body.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
    expect(button()).toHaveAttribute("aria-expanded", "false");
    expect(button()).toHaveFocus();
  });

  it("HelpTerm inside a dialog: Esc closes the popover first and the dialog on the next Esc", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch}>
        <Dialog open onClose={onClose} title="Fix in a later month">
          <HelpTerm id="category" />
        </Dialog>
      </TestProviders>,
    );
    await user.click(button());
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(button()).toHaveAttribute("aria-expanded", "false");
    expect(button()).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("HelpTerm's popover names the word, its meaning, and the accountant's word when there is one (spec §8.15)", async () => {
    const user = userEvent.setup();
    const view = renderTerm();
    await user.click(button());
    const note = screen.getByRole("note", { name: "Category" });
    expect(within(note).getByText("Category", { selector: "strong" })).toHaveClass("mb-help-term__term");
    expect(within(note).getByText("Your accountant may say: ledger account")).toHaveClass("mb-help-term__cpa");
    view.unmount();

    renderTerm("categories");
    await user.click(screen.getByRole("button", { name: "What does Categories mean?" }));
    const plain = screen.getByRole("note", { name: "Categories" });
    expect(plain).toHaveTextContent("Your full list of categories");
    expect(within(plain).queryByText(/Your accountant may say/)).toBeNull();
  });

  it("HelpTerm closes on a click outside", async () => {
    const user = userEvent.setup();
    renderTerm();
    await user.click(button());
    expect(button()).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(button()).toHaveAttribute("aria-expanded", "false");
  });

  it("HelpTerm links to its Help entry", async () => {
    const user = userEvent.setup();
    renderTerm();
    await user.click(button());
    const link = screen.getByRole("link", { name: "More in Help" });
    expect(link).toHaveAttribute("href", "/help#words-category");
    await user.click(link);
    expect(screen.getByTestId("location")).toHaveTextContent("/help");
    expect(button()).toHaveAttribute("aria-expanded", "false");
  });

  it("HelpTerm throws on an id that is not in the glossary", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderTerm("nope")).toThrow(/nope/);
  });
});
