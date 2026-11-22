import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, test } from "vitest";
import { Dialog, SidePanel, useSidePanelParam } from "../src/index";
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
