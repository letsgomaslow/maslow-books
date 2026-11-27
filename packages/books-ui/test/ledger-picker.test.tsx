import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test } from "vitest";
import { type LedgerNode, LedgerPicker } from "../src/index";

function ledger(
  id: string,
  sortCode: string,
  name: string,
  type: LedgerNode["type"],
  extra: Partial<LedgerNode> = {},
): LedgerNode {
  return {
    id,
    companyId: "c",
    sortCode,
    name,
    type,
    subType: null,
    normalSide: type === "asset" || type === "expense" ? "debit" : "credit",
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
    ...extra,
  };
}

// Deliberately out of type order, with a nested child and an archived ledger.
const LEDGERS: LedgerNode[] = [
  ledger("exp", "60000", "Operating expenses", "expense", {
    children: [
      ledger("soft", "60100", "Software", "expense", { parentId: "exp" }),
      ledger("rent", "60200", "Rent", "expense", { parentId: "exp" }),
      ledger("meals", "60300", "Meals", "expense", { parentId: "exp" }),
      ledger("old", "60900", "Old subscriptions", "expense", { parentId: "exp", archived: true }),
    ],
  }),
  ledger("rev", "40100", "Sales revenue", "revenue"),
  ledger("chk", "10100", "Mercury Checking", "asset"),
  ledger("eq", "30100", "Owner equity", "equity"),
  ledger("cc", "20100", "Mercury Credit", "liability"),
];

function Harness({
  initial = null,
  ledgers = LEDGERS,
  showCodes,
}: {
  initial?: string | null;
  ledgers?: LedgerNode[];
  showCodes?: boolean;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <LedgerPicker label="Category" ledgers={ledgers} value={value} onChange={setValue} showCodes={showCodes} />
      <output data-testid="value">{value ?? "none"}</output>
    </>
  );
}

const optionNames = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("LedgerPicker", () => {
  test("shows group headings in type order and hides archived ledgers", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("combobox", { name: "Category" }));
    const listbox = screen.getByRole("listbox");
    const groups = within(listbox).getAllByRole("group");
    const order = ["What you own", "Money you owe", "Owner money", "Income", "Expenses"];
    expect(groups).toHaveLength(order.length);
    order.forEach((name, i) => {
      expect(groups[i]).toBe(within(listbox).getByRole("group", { name }));
    });
    expect(within(groups[4] as HTMLElement).getAllByRole("option")).toHaveLength(4);
    expect(screen.queryByRole("option", { name: /Old subscriptions/ })).not.toBeInTheDocument();
  });

  test("filters by typing a name or a code", async () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Category" });
    await userEvent.type(input, "soft");
    expect(optionNames()).toEqual(["Software"]);
    expect(screen.getAllByRole("group")).toHaveLength(1);

    // Codes are not shown, so typing one finds nothing.
    await userEvent.clear(input);
    await userEvent.type(input, "201");
    expect(optionNames()).toEqual([]);

    await userEvent.clear(input);
    await userEvent.type(input, "zzz");
    expect(optionNames()).toEqual([]);
    expect(screen.getByText("No matching categories")).toBeInTheDocument();
  });

  test("Enter selects the active option; arrows move it", async () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Category" });
    await userEvent.type(input, "mercury");
    await userEvent.keyboard("{ArrowDown}");
    const active = input.getAttribute("aria-activedescendant");
    expect(active && document.getElementById(active)?.textContent).toBe("Mercury Credit");
    await userEvent.keyboard("{Enter}");
    expect(screen.getByTestId("value")).toHaveTextContent("cc");
    expect(input).toHaveValue("Mercury Credit");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  test("Escape closes without changing the value", async () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Category" });
    await userEvent.type(input, "rent");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByTestId("value")).toHaveTextContent("none");
  });

  test("a selected archived ledger shows its selectedLabel, not a blank field", async () => {
    const { rerender } = render(<LedgerPicker label="Category" ledgers={LEDGERS} value="old" onChange={() => {}} />);
    // Without a label there is nothing to show (archived ledgers are not offered).
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("");
    rerender(
      <LedgerPicker
        label="Category"
        ledgers={LEDGERS}
        value="old"
        selectedLabel="Old subscriptions"
        onChange={() => {}}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Category" });
    expect(input).toHaveValue("Old subscriptions");
    // Opened, the label is the placeholder and archived ledgers are still not offered.
    await userEvent.click(input);
    expect(input).toHaveAttribute("placeholder", "Old subscriptions");
    expect(optionNames()).not.toContain("Old subscriptions");
  });

  test("typing over a selected ledger, without clicking first, searches for the new text", async () => {
    render(<Harness initial="chk" />);
    const input = screen.getByRole("combobox", { name: "Category" }) as HTMLInputElement;
    expect(input).toHaveValue("Mercury Checking");
    // Programmatic focus (as a focus trap or autofocus does) leaves the caret after the text, unselected.
    act(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    expect(input).toHaveFocus();
    await userEvent.keyboard("Meal");
    expect(optionNames()).toEqual(["Meals"]);
    await userEvent.keyboard("{Enter}");
    expect(screen.getByTestId("value")).toHaveTextContent("meals");
  });

  describe("typing over a selected ledger with the whole label selected (as Tab into a field does)", () => {
    const focusSelected = (showCodes = false) => {
      render(<Harness initial="chk" showCodes={showCodes} />);
      const input = screen.getByRole("combobox", { name: "Category" }) as HTMLInputElement;
      act(() => {
        input.focus();
        input.setSelectionRange(0, input.value.length);
      });
      return input;
    };

    test("a name replaces the label and keeps its first keystroke", async () => {
      const input = focusSelected();
      await userEvent.keyboard("Meal");
      expect(input).toHaveValue("Meal");
      expect(optionNames()).toEqual(["Meals"]);
    });

    test("clearing the field opens the full list", async () => {
      const input = focusSelected();
      await userEvent.keyboard("{Backspace}");
      expect(input).toHaveValue("");
      expect(optionNames()).toHaveLength(8);
    });
  });

  test("tells same-named categories apart without codes", async () => {
    const supplies = [
      ledger("e1", "60100", "Office supplies", "expense"),
      ledger("a1", "15100", "Office supplies", "asset"),
      ledger("d1", "60500", "Dues", "expense"),
      ledger("d2", "60510", "Dues", "expense"),
      ledger("u1", "60600", "Utilities", "expense"),
    ];
    render(<Harness ledgers={supplies} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Category" }));
    // Different types: the type in plain words follows the name. No code anywhere.
    expect(optionNames()).toContain("Office supplies · Expenses");
    expect(optionNames()).toContain("Office supplies · What you own");
    // Same name and type: each shows its code, after the type.
    expect(optionNames()).toContain("Dues · Expenses · 60500");
    expect(optionNames()).toContain("Dues · Expenses · 60510");
    // A name that is alone stays bare.
    expect(optionNames()).toContain("Utilities");
    expect(optionNames().join()).not.toMatch(/60100|15100|60600/);
  });

  test("a label doesn't change while typing narrows the list", async () => {
    const supplies = [
      ledger("e1", "60100", "Office supplies", "expense"),
      ledger("a1", "15100", "Office supplies", "asset"),
    ];
    render(<Harness ledgers={supplies} />);
    await userEvent.type(screen.getByRole("combobox", { name: "Category" }), "supplies");
    expect(optionNames()).toEqual(["Office supplies · What you own", "Office supplies · Expenses"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("Office supplies · Expenses");
  });

  describe("for the accountant (showCodes)", () => {
    test("keeps codes, type headings and search by code", async () => {
      render(<Harness showCodes />);
      const input = screen.getByRole("combobox", { name: "Category" });
      await userEvent.click(input);
      const order = ["Asset", "Liability", "Equity", "Revenue", "Expense"];
      const groups = within(screen.getByRole("listbox")).getAllByRole("group");
      order.forEach((name, i) => {
        expect(groups[i]).toBe(within(screen.getByRole("listbox")).getByRole("group", { name }));
      });
      await userEvent.type(input, "201");
      expect(optionNames()).toEqual(["20100Mercury Credit"]);
      await userEvent.clear(input);
      await userEvent.type(input, "zzz");
      expect(screen.getByText("No matching ledger accounts")).toBeInTheDocument();
    });

    test("a code replaces the selected label and keeps its first keystroke", async () => {
      render(<Harness initial="chk" showCodes />);
      const input = screen.getByRole("combobox", { name: "Category" }) as HTMLInputElement;
      expect(input).toHaveValue("10100 Mercury Checking");
      act(() => {
        input.focus();
        input.setSelectionRange(0, input.value.length);
      });
      await userEvent.keyboard("601");
      expect(input).toHaveValue("601");
      expect(optionNames()).toEqual(["60100Software"]);
    });
  });
});
