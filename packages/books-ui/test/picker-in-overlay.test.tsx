import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { Dialog, type LedgerNode, LedgerPicker, SidePanel } from "../src/index";

const LEDGERS: LedgerNode[] = [
  {
    id: "rent",
    companyId: "c",
    sortCode: "60200",
    name: "Rent",
    type: "expense",
    subType: null,
    normalSide: "debit",
    parentId: null,
    requiredPurpose: null,
    financialAccountType: null,
    isRequired: false,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: "0",
    balanceCents: "0",
    children: [],
  },
];

function Overlay({ kind, onClose }: { kind: "panel" | "dialog"; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const close = () => {
    onClose();
    setOpen(false);
  };
  const picker = <LedgerPicker label="Ledger account" ledgers={LEDGERS} value={value} onChange={setValue} />;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open overlay
      </button>
      {kind === "panel" ? (
        <SidePanel open={open} onClose={close} title="Entry">
          {picker}
        </SidePanel>
      ) : (
        <Dialog open={open} onClose={close} title="Entry">
          {picker}
        </Dialog>
      )}
    </>
  );
}

describe.each(["panel", "dialog"] as const)("LedgerPicker inside a %s", (kind) => {
  test("Esc closes the picker popup first, then the overlay, returning focus to the trigger", async () => {
    const onClose = vi.fn();
    render(<Overlay kind={kind} onClose={onClose} />);
    const trigger = screen.getByRole("button", { name: "Open overlay" });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("combobox", { name: "Ledger account" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Entry" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveFocus();
  });
});
