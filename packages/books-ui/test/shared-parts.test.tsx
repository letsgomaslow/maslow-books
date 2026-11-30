import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

describe("overlays move in and out (spec §6 #1, #4, #5)", () => {
  // jsdom runs no animations: these pin the motion in the stylesheet text.
  const app = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.\\[\]="():>-]/g, "\\$&");
    return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(app)?.[1] ?? "";
  };
  const keyframes = (name: string): string =>
    new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`).exec(app)?.[1] ?? "";
  /** The keyframes named by the `animation` of `selector`, checked to run over `duration` on the Coach curve. */
  const animation = (selector: string, duration: string): string => {
    const hit = /animation: ([\w-]+) (var\(--[\w-]+\)) var\(--coach-curve\)/.exec(rule(selector));
    expect(hit?.[2], selector).toBe(duration);
    return keyframes(hit?.[1] ?? "");
  };
  const fromTo = (frames: string) => ({
    from: /from \{([^}]*)\}/.exec(frames)?.[1] ?? "",
    to: /to \{([^}]*)\}/.exec(frames)?.[1] ?? "",
  });

  test("the side panel enters from the right and leaves the same way, its scrim fading", () => {
    const enter = fromTo(animation(".mb-overlay--panel > .mb-panel", "var(--coach-dur-sheet)"));
    expect(enter.from).toContain("transform: translateX(100%)");
    expect(enter.to).toContain("transform: none");
    // The Coach Panel part shares the class: only the side panel in its overlay slides.
    expect(rule(".mb-panel")).not.toContain("animation");
    const exit = fromTo(animation('.mb-overlay--panel > .mb-panel[data-state="closing"]', "var(--coach-dur-sheet)"));
    expect(exit.from).toContain("transform: none");
    expect(exit.to).toContain("transform: translateX(100%)");
    expect(fromTo(animation(".mb-overlay--panel .mb-scrim", "var(--coach-dur-sheet)")).from).toContain("opacity: 0");
    expect(rule('.mb-overlay[data-state="closing"]')).toContain("pointer-events: none");
  });

  test("dialogs and the help popover fade and scale up from .96", () => {
    for (const [selector, duration] of [
      [".mb-dialog", "var(--coach-dur-dialog)"],
      [".mb-help-term__popover", "var(--coach-dur-fast)"],
    ] as const) {
      const { from, to } = fromTo(animation(selector, duration));
      expect(from).toContain("opacity: 0");
      expect(from).toContain("scale(0.96)");
      expect(to).toContain("transform: none");
    }
    expect(rule(".mb-help-term__popover")).toContain("transform-origin: top left");
  });

  test("an entry animation fills backwards only, so a finished one leaves no transform behind", () => {
    for (const selector of [".mb-dialog", ".mb-help-term__popover", ".mb-overlay--panel > .mb-panel", ".mb-toast"]) {
      expect(rule(selector), selector).toMatch(/var\(--coach-curve\) backwards;/);
    }
    for (const selector of [".mb-overlay--panel > .mb-panel", ".mb-toast"]) {
      expect(rule(`${selector}[data-state="closing"]`), selector).toMatch(/var\(--coach-curve\) both;/);
    }
  });

  test("toasts slide up from below and back down on dismiss", () => {
    const enter = fromTo(animation(".mb-toast", "var(--coach-dur-sheet)"));
    expect(enter.from).toMatch(/transform: translateY\(\d+%\)/);
    expect(enter.to).toContain("transform: none");
    const exit = fromTo(animation('.mb-toast[data-state="closing"]', "var(--coach-dur-sheet)"));
    expect(exit.to).toMatch(/transform: translateY\(\d+%\)/);
  });

  test("a dialog and an open help popover say they are open", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch}>
        <Dialog open onClose={() => {}} title="Fix in a later month">
          <HelpTerm id="category" />
        </Dialog>
      </TestProviders>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open");
    await userEvent.setup().click(screen.getByRole("button", { name: "What does Category mean?" }));
    expect(screen.getByRole("note", { name: "Category" })).toHaveAttribute("data-state", "open");
  });
});
