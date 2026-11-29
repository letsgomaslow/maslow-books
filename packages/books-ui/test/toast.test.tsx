import { act, fireEvent, render, screen } from "@testing-library/react";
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
