import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type InvoiceRow, InvoicesScreen } from "../src/index";
import { MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";

function invoice(id: string, over: Partial<InvoiceRow>): InvoiceRow {
  return {
    id,
    number: id.toUpperCase(),
    customerId: "acme",
    customerName: "Acme Corp",
    issueDate: "2026-10-01",
    dueDate: "2026-10-31",
    status: "open",
    amountCents: "100000",
    balanceCents: "100000",
    paidCents: "0",
    ...over,
  };
}
const INVOICES: InvoiceRow[] = [
  invoice("inv-4", { issueDate: "2026-11-15", dueDate: "2026-11-22", balanceCents: "25000", paidCents: "75000" }),
  invoice("inv-3", { customerId: "globex", customerName: "Globex", dueDate: "2026-11-21" }),
  invoice("inv-2", { dueDate: "2026-12-31", issueDate: "2026-09-01" }),
  invoice("inv-1", {
    customerId: "globex",
    customerName: "Globex",
    issueDate: "2025-06-01",
    dueDate: "2025-06-30",
    status: "paid",
    amountCents: "50000",
    balanceCents: "0",
    paidCents: "50000",
  }),
];

const renderInvoices = () =>
  renderInShell(
    "/invoices",
    {
      "GET /api/companies": [WORKING, MIRROR],
      [`GET ${co}/tasks`]: [],
      [`GET ${co}/invoices`]: INVOICES,
    },
    [{ path: "invoices", element: <InvoicesScreen today={TODAY} /> }],
  );

const table = () => screen.getByRole("table", { name: "Invoices" });
const numbers = () =>
  within(table())
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("th, td")?.textContent);

describe("Invoices", () => {
  test("lists every invoice with amounts, dates and a text status", async () => {
    renderInvoices();
    expect(await screen.findByRole("heading", { level: 1, name: "Invoices" })).toBeInTheDocument();
    await screen.findByRole("table", { name: "Invoices" });
    expect(numbers()).toEqual(["INV-4", "INV-3", "INV-2", "INV-1"]);
    const partly = within(table()).getByText("INV-4").closest("tr") as HTMLElement;
    for (const text of ["Acme Corp", "11/15/2026", "11/22/2026", "1,000.00", "750.00", "250.00", "Open"]) {
      expect(within(partly).getByText(text)).toBeInTheDocument();
    }
    const paid = within(table()).getByText("INV-1").closest("tr") as HTMLElement;
    expect(within(paid).getByText("Paid")).toBeInTheDocument();
    const late = within(table()).getByText("INV-3").closest("tr") as HTMLElement;
    expect(within(late).getByText("Overdue")).toBeInTheDocument();
  });

  test("Overdue shows only unpaid invoices due before today; Open and Paid split by balance", async () => {
    renderInvoices();
    await screen.findByRole("table", { name: "Invoices" });
    await userEvent.click(screen.getByRole("tab", { name: /^Overdue/ }));
    expect(numbers()).toEqual(["INV-3"]);
    await userEvent.click(screen.getByRole("tab", { name: /^Open/ }));
    expect(numbers()).toEqual(["INV-4", "INV-3", "INV-2"]);
    await userEvent.click(screen.getByRole("tab", { name: /^Paid/ }));
    expect(numbers()).toEqual(["INV-1"]);
  });

  test("the Customers summary counts invoices and open balance per customer", async () => {
    renderInvoices();
    const summary = await screen.findByRole("table", { name: "Customers" });
    const acme = within(summary).getByText("Acme Corp").closest("tr") as HTMLElement;
    expect(within(acme).getByText("2")).toBeInTheDocument();
    expect(within(acme).getByText("1,250.00")).toBeInTheDocument();
    const globex = within(summary).getByText("Globex").closest("tr") as HTMLElement;
    expect(within(globex).getByText("2")).toBeInTheDocument();
    expect(within(globex).getByText("1,000.00")).toBeInTheDocument();
  });
});
