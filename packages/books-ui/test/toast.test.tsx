import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useSavedUndoToast } from "../src/components/Toast";
import { ToastProvider, useToast } from "../src/index";

function Shower(props: { action?: boolean; tone?: "info" | "error" }) {
  const toast = useToast();
  const action = props.action ? { label: "Create a rule", onClick: () => {} } : undefined;
  return (
    <button type="button" onClick={() => toast.show("Saved the category", { action, tone: props.tone })}>
      Show
    </button>
  );
}

function UndoShower() {
  const saved = useSavedUndoToast();
  return (
    <button type="button" onClick={() => saved(() => Promise.resolve())}>
      Show
    </button>
  );
}

const renderWith = (resetKey: string, shower = <Shower action />) =>
  render(<ToastProvider resetKey={resetKey}>{shower}</ToastProvider>);
const toastText = () => screen.queryByText("Saved the category");
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("toasts (final review C I5)", () => {
  test("a toast with an action goes away by itself after 10 seconds", () => {
    renderWith("co-a");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Create a rule" })).toBeInTheDocument();
    advance(9_000);
    expect(toastText()).toBeInTheDocument();
    advance(1_100);
    expect(toastText()).not.toBeInTheDocument();
  });

  test("it waits while the pointer is over it or focus is in it", () => {
    renderWith("co-a");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    const toast = screen.getByRole("status");
    fireEvent.mouseEnter(toast);
    advance(30_000);
    expect(toastText()).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    fireEvent.focusIn(screen.getByRole("button", { name: "Create a rule" }));
    advance(30_000);
    expect(toastText()).toBeInTheDocument();
    fireEvent.focusOut(screen.getByRole("button", { name: "Create a rule" }));
    advance(10_100);
    expect(toastText()).not.toBeInTheDocument();
  });

  test("switching business clears every toast, errors included", () => {
    const view = renderWith("co-a", <Shower tone="error" />);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    view.rerender(
      <ToastProvider resetKey="co-b">
        <Shower tone="error" />
      </ToastProvider>,
    );
    expect(toastText()).not.toBeInTheDocument();
  });

  test("only Undo is drawn as the teal undo action (spec §8.14); other actions stay plain", () => {
    const view = renderWith("co-a", <UndoShower />);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Undo" })).toHaveClass("mb-toast__action--undo");
    view.unmount();
    renderWith("co-a");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Create a rule" })).not.toHaveClass("mb-toast__action--undo");
  });
});

/** A `matchMedia` that allows motion (the reduced-motion query does not match). */
function stubMotionAllowed(): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

const onAgain = vi.fn();

/** One toast with an action, and plain notes numbered 1, 2, 3… */
function Many() {
  const toast = useToast();
  const n = useRef(0);
  return (
    <>
      <button type="button" onClick={() => toast.show("With action", { action: { label: "Again", onClick: onAgain } })}>
        Action
      </button>
      <button type="button" onClick={() => toast.show(`Note ${++n.current}`)}>
        Note
      </button>
    </>
  );
}

describe("toast motion (spec §6 #5, §10a.8)", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("a toast slides out on dismiss and is removed after its exit", () => {
    stubMotionAllowed();
    renderWith("co-a");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    const toast = screen.getByRole("status");
    expect(toast).toHaveAttribute("data-state", "open");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(toast).toBeInTheDocument();
    expect(toast).toHaveAttribute("data-state", "closing");
    advance(369);
    expect(toast).toBeInTheDocument();
    advance(1);
    expect(toast).not.toBeInTheDocument();
  });

  test("under reduced motion a dismissed toast is removed at once", () => {
    renderWith("co-a");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(toastText()).not.toBeInTheDocument();
  });

  test("a closing toast's buttons do nothing more, and it no longer counts toward the three shown", () => {
    stubMotionAllowed();
    onAgain.mockClear();
    render(
      <ToastProvider resetKey="co-a">
        <Many />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Action" }));
    const closing = screen.getByText("With action").closest(".mb-toast");
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    expect(onAgain).toHaveBeenCalledTimes(1);
    expect(closing).toHaveAttribute("data-state", "closing");
    expect(closing).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const open = [...document.querySelectorAll('.mb-toast[data-state="open"]')].map((t) => t.textContent);
    expect(open).toEqual([
      expect.stringContaining("Note 1"),
      expect.stringContaining("Note 2"),
      expect.stringContaining("Note 3"),
    ]);
  });
});
