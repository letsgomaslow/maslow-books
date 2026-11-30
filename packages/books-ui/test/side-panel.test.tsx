import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Dialog, SidePanel, useFocusHeadingOnClose, useSidePanelParam } from "../src/index";
import { LocationProbe } from "./helpers";

function PanelHarness() {
  const panel = useSidePanelParam("entry");
  return (
    <>
      <button type="button" onClick={() => panel.open("e1")}>
        Open entry
      </button>
      <SidePanel open={panel.value !== null} onClose={panel.close} title={`Entry ${panel.value ?? ""}`}>
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </SidePanel>
      <LocationProbe />
    </>
  );
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <PanelHarness />
    </MemoryRouter>,
  );

describe("SidePanel", () => {
  test("Esc closes it and returns focus to the trigger", async () => {
    renderAt("/transactions");
    const trigger = screen.getByRole("button", { name: "Open entry" });
    await userEvent.click(trigger);
    const panel = screen.getByRole("dialog", { name: "Entry e1" });
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByTestId("location")).toHaveTextContent("/transactions?entry=e1");

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/transactions$/);
  });

  test("is deep-linkable through the URL param and traps Tab inside", async () => {
    renderAt("/transactions?entry=e9");
    const panel = screen.getByRole("dialog", { name: "Entry e9" });
    const close = screen.getByRole("button", { name: "Close panel" });
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    for (let i = 0; i < 5; i++) {
      await userEvent.tab();
      expect(panel).toContainElement(document.activeElement as HTMLElement);
    }
    await userEvent.click(close);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

function DialogHarness() {
  return (
    <Dialog open title="Delete entry" onClose={() => {}}>
      <p>Body</p>
    </Dialog>
  );
}

describe("Dialog", () => {
  test("is a labelled modal dialog", () => {
    render(<DialogHarness />);
    const dialog = screen.getByRole("dialog", { name: "Delete entry" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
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

function ToggleHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open details
      </button>
      <SidePanel open={open} onClose={() => setOpen(false)} title="Details">
        <button type="button">Inside</button>
      </SidePanel>
    </>
  );
}

/** A panel whose content follows a selection that clears on close. */
function Selected() {
  const [id, setId] = useState<string | null>("e7");
  return (
    <SidePanel open={id !== null} onClose={() => setId(null)} title={id ? `Entry ${id}` : "Nothing selected"}>
      {id ? <p>Details of {id}</p> : <p>Not found</p>}
    </SidePanel>
  );
}

/** A panel deep-linked open (no trigger had focus), on a screen that sends focus to its heading on close. */
function DeepLinked() {
  const [id, setId] = useState<string | null>("e1");
  useFocusHeadingOnClose(id);
  return (
    <>
      <h1 tabIndex={-1}>Entries</h1>
      <SidePanel open={id !== null} onClose={() => setId(null)} title="Entry e1">
        <p>Details</p>
      </SidePanel>
    </>
  );
}

/** A panel that can be closed and reopened on other content, as a list's detail panel is. */
function Reopenable() {
  const [id, setId] = useState<string | null>("e7");
  return (
    <>
      <button type="button" onClick={() => setId("e9")}>
        Open e9
      </button>
      <SidePanel open={id !== null} onClose={() => setId(null)} title={`Entry ${id ?? "none"}`}>
        <p>Details of {id ?? "none"}</p>
      </SidePanel>
    </>
  );
}

const panelEl = () => document.querySelector<HTMLElement>(".mb-panel");

describe("SidePanel motion (spec §6 #1, §10a.8)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("a side panel slides out before it unmounts, and focus returns when it starts closing", () => {
    stubMotionAllowed();
    vi.useFakeTimers();
    render(<ToggleHarness />);
    const trigger = screen.getByRole("button", { name: "Open details" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(panelEl()).toHaveAttribute("data-state", "open");
    expect(panelEl()).toContainElement(document.activeElement as HTMLElement);

    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(panelEl()).toBeInTheDocument();
    expect(panelEl()).toHaveAttribute("data-state", "closing");
    expect(trigger).toHaveFocus();
    act(() => vi.advanceTimersByTime(369));
    expect(panelEl()).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(panelEl()).not.toBeInTheDocument();
  });

  test("under reduced motion the side panel unmounts at once", () => {
    render(<ToggleHarness />);
    const trigger = screen.getByRole("button", { name: "Open details" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(panelEl()).toHaveAttribute("data-state", "open");
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(panelEl()).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test("while it leaves it keeps showing what it showed open", () => {
    stubMotionAllowed();
    vi.useFakeTimers();
    render(<Selected />);
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(panelEl()).toHaveAttribute("data-state", "closing");
    expect(panelEl()).toHaveTextContent("Entry e7");
    expect(panelEl()).toHaveTextContent("Details of e7");
    expect(panelEl()?.parentElement).toHaveAttribute("inert");
  });

  test("reopening it with other content while it is closing shows the new content", () => {
    stubMotionAllowed();
    vi.useFakeTimers();
    render(<Reopenable />);
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(panelEl()).toHaveAttribute("data-state", "closing");
    expect(panelEl()).toHaveTextContent("Details of e7");
    fireEvent.click(screen.getByRole("button", { name: "Open e9" }));
    expect(panelEl()).toHaveAttribute("data-state", "open");
    expect(panelEl()).toHaveTextContent("Entry e9");
    expect(panelEl()).toHaveTextContent("Details of e9");
    expect(panelEl()).not.toHaveTextContent("e7");
    // The closing timer of the first close does not take the reopened panel away.
    act(() => vi.advanceTimersByTime(1000));
    expect(panelEl()).toHaveTextContent("Details of e9");
  });

  test("a deep-linked panel that slides out still hands focus to the screen's heading", () => {
    stubMotionAllowed();
    vi.useFakeTimers();
    render(<DeepLinked />);
    expect(panelEl()).toContainElement(document.activeElement as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(panelEl()).toHaveAttribute("data-state", "closing");
    expect(screen.getByRole("heading", { name: "Entries" })).toHaveFocus();
  });
});
